import { Pool, type PoolClient, type QueryResultRow } from "pg";
import { compilePostgresQuery, InputError } from "./query.ts";
import type { DatasetConfig } from "./registry.ts";
import { catalogs, type Catalog, type SearchArgs } from "./search.ts";
import { logFamily, type LogFamily } from "./log-family.ts";
import { aggregateKind, type SearchFacet } from "./search-facets.ts";

const relation = "aftershock_curated.search_events";
const minuteCounts = "aftershock_curated.search_event_counts";
const hourCounts = "aftershock_curated.search_event_counts_hourly";
const statementTimeoutMs = 4500;
// Part of a substring search's page budget spent walking the time index
// before the trigram index gets the rest (see getPage).
const timeWalkMs = 1500;
const connectionTimeoutMillis = 2000;
// A search runs its page and its counts at once on separate connections.
const maxConnections = 4;
const waiting = "awaiting-curated-dataset";
// The deployment has no database URL for this dataset (previews, local builds).
const notConfigured = "not-configured";
// Postgres reports statement_timeout as 57014. The routes answer it with this.
export const slowSearch =
  "This search took too long. Narrow the time range or add a host, process, event type or Event ID filter.";
export type SupabaseSearchState =
  typeof notConfigured | typeof waiting | "ready" | "unavailable";
export class SupabaseSearchUnavailable extends Error {
  readonly state: Exclude<SupabaseSearchState, "ready">;
  readonly code: string;
  constructor(
    state: Exclude<SupabaseSearchState, "ready">,
    code = "SUPABASE_UNAVAILABLE",
  ) {
    super("Curated evidence search is unavailable.");
    this.name = "SupabaseSearchUnavailable";
    this.state = state;
    this.code = code;
  }
}

// Whether this deployment names a database for the dataset. The URL itself
// is a server-only secret and is validated when the pool is created.
export function datasetConfigured(dataset: DatasetConfig) {
  return Boolean(process.env[dataset.database.urlEnv]);
}

// One pool per dataset, keyed by its registry ID.
const pools = new Map<string, Pool>();
function getPool(dataset: DatasetConfig) {
  const { urlEnv, caEnv, supabaseUrl, readerRole } = dataset.database;
  const dsn = process.env[urlEnv];
  if (!dsn) throw new SupabaseSearchUnavailable(notConfigured);

  // Parse the trusted runtime secret into explicit connection fields. Passing the
  // URI through pg would allow query parameters to override TLS and timeouts.
  const url = new URL(dsn);
  if (
    !["postgres:", "postgresql:"].includes(url.protocol) ||
    !url.hostname ||
    !url.username ||
    !url.password ||
    url.hash ||
    !/^\/[^/]+$/.test(url.pathname) ||
    url.port === "0" ||
    Number(url.port) > 65535 ||
    [...url.searchParams].some(
      ([name, value]) =>
        name !== "sslmode" || !["require", "verify-full"].includes(value),
    )
  ) {
    throw new SupabaseSearchUnavailable("unavailable");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  const user = decodeURIComponent(url.username);
  const database = decodeURIComponent(url.pathname.slice(1));
  const local =
    process.env.NODE_ENV !== "production" &&
    process.env.VERCEL !== "1" &&
    ["127.0.0.1", "localhost", "::1"].includes(host);
  const ca = process.env[caEnv]?.replace(/\\n/g, "\n");
  if (!local) {
    const ref = /^https:\/\/([a-z0-9]{20})\.supabase\.co\/?$/.exec(
      supabaseUrl,
    )?.[1];
    if (
      !ref ||
      user !== `${readerRole}.${ref}` ||
      database !== "postgres" ||
      url.port !== "6543" ||
      !/^aws-[0-9]+-[a-z0-9-]+\.pooler\.supabase\.com$/.test(host) ||
      !ca?.startsWith("-----BEGIN CERTIFICATE-----")
    )
      throw new SupabaseSearchUnavailable("unavailable");
  }
  const existing = pools.get(dataset.id);
  if (existing) return existing;
  const allowPlaintext = local && !url.searchParams.has("sslmode");
  const pool = new Pool({
    host,
    port: url.port ? Number(url.port) : 5432,
    user,
    password: decodeURIComponent(url.password),
    database,
    ssl: allowPlaintext
      ? false
      : { rejectUnauthorized: true, ...(ca ? { ca } : {}) },
    max: maxConnections,
    idleTimeoutMillis: 5000,
    connectionTimeoutMillis,
    query_timeout: statementTimeoutMs + 1000,
    allowExitOnIdle: true,
  });
  // Never log native pg errors, which can include infrastructure or event data.
  pool.on("error", () => {});
  pools.set(dataset.id, pool);
  return pool;
}

function safeFailure(error: unknown): SupabaseSearchUnavailable {
  if (error instanceof SupabaseSearchUnavailable) return error;
  const code =
    typeof error === "object" &&
    error &&
    "code" in error &&
    typeof error.code === "string" &&
    /^[A-Z0-9_]{1,40}$/.test(error.code)
      ? error.code
      : "SUPABASE_UNAVAILABLE";
  return new SupabaseSearchUnavailable(
    code === "42P01" || code === "3F000" ? waiting : "unavailable",
    code,
  );
}

// workMemMb raises sort and hash memory for one transaction. The facet query
// groups many rollup rows ten ways and otherwise spills to disk on Micro.
// timeOrdered turns off bitmap scans, which rules out the trigram index.
type SelectOptions = {
  workMemMb?: number;
  timeoutMs?: number;
  timeOrdered?: boolean;
};
async function select<T extends QueryResultRow>(
  dataset: DatasetConfig,
  text: string,
  values: (string | number)[],
  signal?: AbortSignal,
  {
    workMemMb,
    timeoutMs = statementTimeoutMs,
    timeOrdered = false,
  }: SelectOptions = {},
): Promise<T> {
  let client: PoolClient | undefined;
  let released = false;
  const release = (destroy?: true) => {
    if (client && !released) {
      released = true;
      client.release(destroy);
    }
  };
  try {
    signal?.throwIfAborted();
    const db = getPool(dataset);
    if (db.waitingCount >= maxConnections * 2)
      throw new SupabaseSearchUnavailable("unavailable", "SUPABASE_BUSY");
    client = await db.connect();
    signal?.throwIfAborted();

    // Do not depend on pooler startup parameters and do not retain settings on
    // the connection. Every operation uses a bounded read-only transaction.
    const stopped = () => release(true);
    signal?.addEventListener("abort", stopped, { once: true });
    try {
      await client.query(`BEGIN READ ONLY;
        SET LOCAL statement_timeout = ${Math.trunc(timeoutMs)};
        SET LOCAL lock_timeout = ${connectionTimeoutMillis}${
          workMemMb
            ? `;
        SET LOCAL work_mem = '${Math.trunc(workMemMb)}MB'`
            : ""
        }${
          timeOrdered
            ? `;
        SET LOCAL enable_bitmapscan = off`
            : ""
        }`);
      const role = await client.query<{ current_user: string }>(
        "SELECT current_user",
      );
      if (role.rows[0]?.current_user !== dataset.database.readerRole)
        throw new SupabaseSearchUnavailable(
          "unavailable",
          "SUPABASE_WRONG_READER_ROLE",
        );
      const result = await client.query<T>(text, values);
      await client.query("COMMIT");
      return result.rows[0]!;
    } finally {
      signal?.removeEventListener("abort", stopped);
    }
  } catch (error) {
    // Dropping the connection also rolls back on abort, timeout, or error.
    release(true);
    throw safeFailure(error);
  } finally {
    release();
  }
}

// The inspector uses the same TLS pool, bounded read-only transaction and role
// validation as telemetry search. Only its fixed server-side queries call this.
export { select as selectCurated };

export async function supabaseSearchState(
  dataset: DatasetConfig,
  signal?: AbortSignal,
): Promise<SupabaseSearchState> {
  try {
    const result = await select<{ available: boolean }>(
      dataset,
      `SELECT EXISTS (SELECT 1 FROM ${relation}) AND
      coalesce(has_table_privilege(to_regclass('${hourCounts}'), 'SELECT'), false) AND
      coalesce(has_function_privilege(to_regprocedure('aftershock_curated.event_document(smallint,bigint)'), 'EXECUTE'), false)
      AS available`,
      [],
      signal,
    );
    return result.available ? "ready" : waiting;
  } catch (error) {
    return safeFailure(error).state;
  }
}

// Public event IDs name the index row: the source registry ID and the raw
// record ID, so the inspector can open exactly the stored document.
export const eventIdPattern = /^([1-9][0-9]{0,4})-([1-9][0-9]{0,18})$/;
export function parseEventId(id: string) {
  const match = eventIdPattern.exec(id);
  if (
    !match ||
    Number(match[1]) > 32767 ||
    BigInt(match[2]!) > 9223372036854775807n
  )
    return null;
  return { sourceId: Number(match[1]), rawId: match[2]! };
}

type IndexedRow = {
  id: string;
  timestamp: string;
  source: string;
  dataset: string;
  logFamily: string;
  host: string;
  process: string;
  parentProcess: string;
  user: string;
  commandLine: string;
  processId: string;
  parentProcessId: string;
  sourceIp: string;
  destinationIp: string;
  traceId: string;
  eventType: string;
  eventCode: string;
  action: string;
  eventPlatform: string;
  catalogMatches: unknown;
  message: string;
};
type Aggregate = {
  kind: number;
  bucket: string | null;
  value: string;
  hits: number;
  names: Catalog[] | null;
  source: string | null;
  dataset: string | null;
  family_name: string | null;
};
const grouping = aggregateKind;

// textIndex adds the trigram search_text test, which only the events relation has.
function searchSpec(args: SearchArgs, textIndex = true) {
  const {
    where,
    values: terms,
    rollup,
    trigram,
  } = compilePostgresQuery(args.rawQuery, textIndex);
  const values: (string | number)[] = [...terms];
  const bind = (
    value: string | number,
    type: "text" | "timestamptz" | "integer" | "smallint" | "bigint" | "jsonb",
  ) => `$${values.push(value)}::${type}`;
  const filter = [
    `observed_at >= ${bind(args.from, "timestamptz")}`,
    `observed_at < ${bind(args.to, "timestamptz")}`,
    `(${where})`,
  ];
  if (args.processName)
    filter.push(`process = lower(${bind(args.processName, "text")})`);
  if (args.catalog)
    filter.push(
      `catalog_matches @> ${bind(JSON.stringify([{ catalog: args.catalog }]), "jsonb")}`,
    );
  return { bind, values, rollup, trigram, filter: filter.join(" AND ") };
}

const timestampSql = `to_char(p.observed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
function pageSpec(args: SearchArgs) {
  if (!Number.isInteger(args.limit) || args.limit < 1 || args.limit > 5000)
    throw new InputError("Page limit is outside the supported range.");
  const { bind, filter, values, trigram } = searchSpec(args);
  const anchor = args.anchor ? parseEventId(args.anchor.id) : null;
  if (args.anchor && !anchor)
    throw new InputError("Pagination cursor is invalid for this time window.");
  const after = anchor
    ? ` AND (observed_at, source_id, raw_id) < (${bind(args.anchor!.timestamp, "timestamptz")}, ` +
      `${bind(anchor.sourceId, "smallint")}, ${bind(anchor.rawId, "bigint")})`
    : "";
  const take = bind(args.limit + 1, "integer");
  // The results list carries a short message. The inspector reads the record.
  const sql = `SELECT coalesce(jsonb_agg(jsonb_build_object(
      'id', p.source_id::text || '-' || p.raw_id::text, 'timestamp', ${timestampSql}, 'source', p.source,
      'dataset', p.dataset, 'logFamily', p.log_family, 'host', p.host, 'process', p.process,
      'parentProcess', p.parent_process, 'user', p.user_name, 'commandLine', p.command_line, 'processId', p.process_id,
      'parentProcessId', p.parent_process_id, 'sourceIp', p.source_ip, 'destinationIp', p.destination_ip,
      'traceId', p.trace_id, 'eventType', p.event_type, 'eventCode', p.event_code, 'action', p.event_action,
      'eventPlatform', p.platform, 'catalogMatches', p.catalog_matches, 'message', left(p.message, 400)
    ) ORDER BY p.observed_at DESC, p.source_id DESC, p.raw_id DESC), '[]') AS page,
    EXISTS (SELECT 1 FROM ${relation}) AS available
    FROM (SELECT * FROM ${relation} WHERE ${filter}${after}
          ORDER BY observed_at DESC, source_id DESC, raw_id DESC LIMIT ${take}) AS p`;
  return { sql, values, trigram };
}

const minuteMs = 60_000;
const hourMs = 3_600_000;
const aligned = (iso: string, unit: number) => Date.parse(iso) % unit === 0;

// Counts read a rollup when every filter is a rollup column and the window
// lines up with its buckets. Otherwise they count matching events directly.
function aggregateSpec(args: SearchArgs) {
  const { rollup } = compilePostgresQuery(args.rawQuery, false);
  const source =
    rollup &&
    aligned(args.from, hourMs) &&
    aligned(args.to, hourMs) &&
    args.bucketSeconds % 3600 === 0
      ? hourCounts
      : rollup &&
          aligned(args.from, minuteMs) &&
          aligned(args.to, minuteMs) &&
          args.bucketSeconds % 60 === 0
        ? minuteCounts
        : relation;
  const { bind, filter, values } = searchSpec(args, source === relation);
  const weight = source === relation ? "1" : "weight";
  const kind = aggregateKind;
  const buckets = bind(args.bucketSeconds, "integer");
  const names = `array_remove(ARRAY[${catalogs
    .map(
      (catalog) =>
        `CASE WHEN catalog_matches @> '[{"catalog":"${catalog}"}]'::jsonb THEN '${catalog}'::text END`,
    )
    .join(", ")}], NULL)`;
  const sql = `WITH normalized AS (
    SELECT date_bin(make_interval(secs => ${buckets}), observed_at, '1970-01-01T00:00:00Z'::timestamptz) AS bucket,
           host, process, source, ${names} AS names, event_type AS type, dataset, lower(event_code) AS code,
           log_family AS family, ${weight} AS weight
    FROM ${source} WHERE ${filter}
  ), counts AS (
    SELECT grouping(bucket, host, process, source, names, type, dataset, code, family) AS kind,
           bucket, host, process, source, names, type, dataset, code, family, coalesce(sum(weight), 0)::bigint AS hits
    FROM normalized
    GROUP BY GROUPING SETS ((bucket), (host), (process), (source), (names), (type), (source, dataset), (source, dataset, code), (family), ())
  ), facets AS (
    SELECT kind, bucket, hits, names, source, dataset,
      CASE WHEN kind IN (${kind.dataset}, ${kind.code}) THEN (SELECT registry.family FROM aftershock_curated.event_sources AS registry
        WHERE registry.source = counts.source AND registry.dataset = counts.dataset) END AS family_name,
      CASE kind WHEN ${kind.host} THEN host
      WHEN ${kind.process} THEN process WHEN ${kind.source} THEN source WHEN ${kind.type} THEN type
      WHEN ${kind.dataset} THEN dataset WHEN ${kind.code} THEN code WHEN ${kind.family} THEN family ELSE '' END AS value FROM counts
  ), ranked AS (
    SELECT *, row_number() OVER (PARTITION BY kind ORDER BY hits DESC, value, source, dataset) AS rank
    FROM facets WHERE kind IN (${kind.bucket}, ${kind.catalog}, ${kind.total}) OR value <> ''
  )
  SELECT COALESCE((SELECT jsonb_agg(ranked ORDER BY kind, rank) FROM ranked
    WHERE kind IN (${kind.bucket}, ${kind.catalog}, ${kind.total})
      OR rank <= CASE WHEN kind IN (${kind.dataset}, ${kind.code}) THEN 50 WHEN kind = ${kind.type} THEN 40 ELSE 12 END), '[]') AS aggregates`;
  return { sql, values };
}

function catalogMatches(raw: unknown) {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((entry) => {
    if (
      !entry ||
      !catalogs.includes(entry.catalog) ||
      typeof entry.name !== "string" ||
      typeof entry.revision !== "string"
    )
      return [];
    return [
      {
        catalog: entry.catalog as Catalog,
        name: entry.name,
        revision: entry.revision,
        matchedField: "process" as const,
      },
    ];
  });
}

const text = (value: unknown) => (typeof value === "string" ? value : "");

async function getPage(
  dataset: DatasetConfig,
  args: SearchArgs,
  { sql, values, trigram }: ReturnType<typeof pageSpec>,
  signal?: AbortSignal,
) {
  type Page = { page: IndexedRow[]; available: boolean };
  // The planner cannot tell a common substring from a rare one: its sample of
  // 34M+ events skips long values and rarely contains a given word, so it
  // prefers the trigram index even for words in hundreds of thousands of
  // events, which then times out. A common word fills a page fastest by
  // walking the time index, so try that briefly. If the walk runs out of
  // time, the word is rare and the trigram index gets the rest of the budget.
  let result: Page | undefined;
  if (trigram) {
    result = await select<Page>(dataset, sql, values, signal, {
      timeoutMs: timeWalkMs,
      timeOrdered: true,
    }).catch((error: unknown) => {
      if (error instanceof SupabaseSearchUnavailable && error.code === "57014")
        return undefined;
      throw error;
    });
  }
  result ??= await select<Page>(dataset, sql, values, signal, {
    timeoutMs: trigram ? statementTimeoutMs - timeWalkMs : statementTimeoutMs,
  });
  if (!result.available) throw new SupabaseSearchUnavailable(waiting);
  const events = result.page.slice(0, args.limit).map((event) => ({
    id: event.id,
    timestamp: event.timestamp,
    source: text(event.source),
    dataset: text(event.dataset),
    host: text(event.host),
    process: text(event.process),
    action: text(event.action),
    eventType: text(event.eventType),
    eventCode: text(event.eventCode),
    eventPlatform: text(event.eventPlatform),
    catalogMatches: catalogMatches(event.catalogMatches),
    logFamily: text(event.logFamily) || logFamily(event.source, event.dataset),
    user: text(event.user),
    commandLine: text(event.commandLine),
    parentProcess: text(event.parentProcess),
    processId: text(event.processId),
    parentProcessId: text(event.parentProcessId),
    traceId: text(event.traceId),
    sourceIp: text(event.sourceIp),
    destinationIp: text(event.destinationIp),
    message: text(event.message),
    commandEvidence: "",
    evidencePath: "",
    evidenceLine: "",
  }));
  const last = events.at(-1);
  const nextCursor =
    result.page.length > args.limit && last
      ? Buffer.from(
          JSON.stringify({ timestamp: last.timestamp, id: last.id }),
        ).toString("base64url")
      : null;
  return { events, nextCursor };
}

export async function searchSupabasePage(
  dataset: DatasetConfig,
  args: SearchArgs,
  signal?: AbortSignal,
) {
  return getPage(dataset, args, pageSpec(args), signal);
}

export async function searchSupabase(
  dataset: DatasetConfig,
  args: SearchArgs,
  signal?: AbortSignal,
) {
  if (args.limit > 100)
    throw new InputError("Page limit is outside the supported range.");
  const started = performance.now();
  // Build both queries before starting either, so a bad cursor or query is
  // refused before any database work begins.
  const pageQuery = pageSpec(args);
  const { sql, values } = aggregateSpec(args);
  // A broad text search can match too much to count within the time limit.
  // The page is what was asked for, so if counting fails for any reason the
  // page still returns and the counts are reported as unavailable.
  const [page, aggregates] = await Promise.all([
    getPage(dataset, args, pageQuery, signal),
    select<{ aggregates: Aggregate[] }>(dataset, sql, values, signal, {
      workMemMb: 24,
    }).then(
      (result) => result.aggregates,
      () => null,
    ),
  ]);
  const { from, to, bucketSeconds } = args;
  const facets: Record<
    | "host"
    | "process"
    | "source"
    | "catalog"
    | "type"
    | "dataset"
    | "code"
    | "family",
    SearchFacet[]
  > = {
    host: [],
    process: [],
    source: [],
    catalog: [],
    type: [],
    dataset: [],
    code: [],
    family: [],
  };
  const matches = new Map<Catalog, number>();
  const buckets = new Map<number, number>();
  let total = 0;
  for (const {
    kind,
    hits,
    bucket,
    value,
    names,
    source,
    dataset,
    family_name: family,
  } of aggregates ?? []) {
    if (kind === grouping.total) total = hits;
    else if (kind === grouping.bucket && bucket)
      buckets.set(Date.parse(bucket), hits);
    else if (kind === grouping.catalog)
      for (const name of names ?? [])
        matches.set(name, (matches.get(name) ?? 0) + hits);
    else if (kind === grouping.host) facets.host.push({ value, count: hits });
    else if (kind === grouping.process)
      facets.process.push({ value, count: hits });
    else if (kind === grouping.source)
      facets.source.push({ value, count: hits });
    else if (kind === grouping.type) facets.type.push({ value, count: hits });
    else if (kind === grouping.dataset)
      facets.dataset.push({
        value,
        count: hits,
        source: source ?? "",
        family: (family as LogFamily | null) ?? logFamily(source, dataset),
      });
    else if (kind === grouping.code)
      facets.code.push({
        value,
        count: hits,
        source: source ?? "",
        dataset: dataset ?? "",
        family: (family as LogFamily | null) ?? logFamily(source, dataset),
      });
    else if (kind === grouping.family)
      facets.family.push({ value, count: hits });
  }
  facets.catalog = catalogs
    .map((value) => ({ value, count: matches.get(value) ?? 0 }))
    .sort((a, b) => b.count - a.count);
  const histogram: { timestamp: string; count: number }[] = [];
  const bucketMs = bucketSeconds * 1000;
  for (
    let time = Math.floor(Date.parse(from) / bucketMs) * bucketMs;
    time < Date.parse(to);
    time += bucketMs
  ) {
    histogram.push({
      timestamp: new Date(time).toISOString(),
      count: buckets.get(time) ?? 0,
    });
  }
  return {
    ...page,
    total: aggregates ? total : null,
    countsAvailable: aggregates !== null,
    histogram,
    facets,
    from,
    to,
    bucketSeconds,
    elapsedMs: Math.round(performance.now() - started),
  };
}
