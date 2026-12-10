import { strict as assert } from "node:assert";
import { test } from "node:test";
import { readdirSync, readFileSync } from "node:fs";
import { setTimeout as delay } from "node:timers/promises";
import { Client } from "pg";
import { GET } from "../../api/datasets.ts";
import {
  inspectorEventId,
  readInspectorDetails,
} from "../../src/lib/datasets/inspector-details.ts";
import {
  featuredDataset as dataset,
  type DatasetConfig,
} from "../../src/lib/datasets/registry.ts";
import { searchInput } from "../../src/lib/datasets/search.ts";
import {
  datasetConfigured,
  searchSupabase,
  searchSupabasePage,
  supabaseSearchState,
  SupabaseSearchUnavailable,
} from "../../src/lib/datasets/supabase-search.ts";

const { urlEnv, caEnv } = dataset.database;

function input(params: Record<string, string> = {}) {
  return searchInput(
    new URL(`http://localhost/api/search?${new URLSearchParams(params)}`),
    dataset.defaultWindow,
  );
}

async function withEnv(
  values: Record<string, string | undefined>,
  run: () => Promise<void>,
) {
  const saved = Object.fromEntries(
    Object.keys(values).map((key) => [key, process.env[key]]),
  );
  const apply = (entries: Record<string, string | undefined>) => {
    for (const [key, value] of Object.entries(entries)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  };
  apply(values);
  try {
    await run();
  } finally {
    apply(saved);
  }
}

test("inspector accepts exactly one index event ID", () => {
  assert.equal(
    inspectorEventId(new URL("http://localhost/?id=12-4839201")),
    "12-4839201",
  );
  for (const q of [
    "",
    "id=raw-id",
    "id=" + "a".repeat(64),
    "id=0-1",
    "id=1-0",
    "id=123456-1",
    "id=32768-1",
    "id=1-9223372036854775808",
    "id=12-1&source=elastic",
    "id=1-2&id=1-2",
  ]) {
    assert.throws(() => inspectorEventId(new URL("http://localhost/?" + q)), {
      name: "Error",
      message: "Provide one valid event ID.",
    });
  }
});

test("search cursors carry index event IDs", () => {
  const cursor = (id: string) =>
    Buffer.from(
      JSON.stringify({ timestamp: "2026-12-06T19:00:00.000Z", id }),
    ).toString("base64url");
  assert.equal(input({ cursor: cursor("3-1185") }).anchor?.id, "3-1185");
  for (const id of ["3-0", "a".repeat(64)])
    assert.throws(() => input({ cursor: cursor(id) }), {
      message: "Pagination cursor is invalid for this time window.",
    });
  assert.equal(
    inspectorEventId(new URL("http://localhost/?id=32767-9223372036854775807")),
    "32767-9223372036854775807",
  );
});

test("a deployment without the database URL is not configured, and bad URLs never connect", async () => {
  await withEnv(
    { [urlEnv]: undefined, [caEnv]: undefined, VERCEL: undefined },
    async () => {
      assert.equal(datasetConfigured(dataset), false);
      assert.equal(await supabaseSearchState(dataset), "not-configured");
      await assert.rejects(searchSupabase(dataset, input()), {
        name: "SupabaseSearchUnavailable",
        state: "not-configured",
      });

      const rejectsSafely = async (dsn: string, extra = {}) =>
        withEnv({ [urlEnv]: dsn, ...extra }, async () => {
          assert.equal(datasetConfigured(dataset), true);
          await assert.rejects(
            searchSupabase(dataset, input()),
            (error: unknown) =>
              error instanceof SupabaseSearchUnavailable &&
              error.state === "unavailable" &&
              !String(error).includes("sensitive"),
          );
          assert.equal(await supabaseSearchState(dataset), "unavailable");
        });
      // Connection parameters in the URL are refused, not passed to pg.
      await rejectsSafely(
        "postgresql://reader:sensitive@example.test/app?sslmode=disable",
      );
      // A remote host must be the Supavisor pooler, port 6543, the registry's
      // reader on the registry's project, and come with a CA.
      await rejectsSafely(
        "postgresql://reader:sensitive@example.test/app?sslmode=verify-full",
      );
      const ref = new URL(dataset.database.supabaseUrl).hostname.split(".")[0];
      const pooler = `aws-1-us-west-2.pooler.supabase.com`;
      const reader = `${dataset.database.readerRole}.${ref}`;
      await rejectsSafely(
        `postgresql://${reader}:sensitive@${pooler}:6543/postgres`,
      );
      await rejectsSafely(
        `postgresql://other_role.${ref}:sensitive@${pooler}:6543/postgres`,
        { [caEnv]: "-----BEGIN CERTIFICATE-----\nfixture" },
      );
      await rejectsSafely(
        `postgresql://${reader}:sensitive@${pooler}:5432/postgres`,
        { [caEnv]: "-----BEGIN CERTIFICATE-----\nfixture" },
      );
      // A loopback fixture is accepted only outside production and Vercel.
      await rejectsSafely(
        "postgresql://reader:sensitive@127.0.0.1:5432/fixture",
        { NODE_ENV: "production" },
      );
      await rejectsSafely(
        "postgresql://reader:sensitive@127.0.0.1:5432/fixture",
        { VERCEL: "1" },
      );
    },
  );
});

test("each dataset reads its own environment variables", async () => {
  const second: DatasetConfig = {
    ...dataset,
    id: "case-study-test",
    database: {
      ...dataset.database,
      urlEnv: "CASE_STUDY_TEST_DATABASE_URL",
      caEnv: "CASE_STUDY_TEST_DATABASE_CA",
    },
  };
  await withEnv(
    {
      [urlEnv]:
        "postgresql://reader:sensitive@example.test/app?sslmode=disable",
      CASE_STUDY_TEST_DATABASE_URL: undefined,
    },
    async () => {
      assert.equal(datasetConfigured(dataset), true);
      assert.equal(datasetConfigured(second), false);
      assert.equal(await supabaseSearchState(second), "not-configured");
      assert.equal(await supabaseSearchState(dataset), "unavailable");
    },
  );
});

// datasets/artex-mizan-chain/supabase/test-event-search.sh starts a disposable
// Postgres and sets these.
const fixtureAdmin = process.env.ARTEX_TEST_POSTGRES_URL;
const fixtureReader = process.env.ARTEX_TEST_POSTGRES_READER_URL;
type RawEvent = {
  name: string;
  table: string;
  id: number;
  ts: string;
  doc: unknown;
};

const api = (endpoint: string, params: Record<string, string> = {}) =>
  GET(
    new Request(
      `http://localhost/api/datasets/${dataset.id}/${endpoint}?${new URLSearchParams(params)}`,
    ),
  );

test(
  "event index search, facets, paging, inspector and API over the real migrations",
  { skip: !fixtureAdmin || !fixtureReader },
  async () => {
    for (const url of [fixtureAdmin!, fixtureReader!].map(
      (value) => new URL(value),
    )) {
      assert.equal(
        url.hostname,
        "127.0.0.1",
        "Only use a loopback ephemeral Postgres test instance",
      );
      assert.equal(url.pathname, "/aftershock_fixture");
    }
    const admin = new Client({
      connectionString: fixtureAdmin!,
      connectionTimeoutMillis: 2000,
    });
    process.env[urlEnv] = fixtureReader!;
    delete process.env.VERCEL;
    delete process.env[caEnv];
    process.env.NODE_ENV = "test";
    await admin.connect();
    try {
      const migrations = new URL(
        `../../datasets/${dataset.id}/supabase/migrations/`,
        import.meta.url,
      );
      for (const name of readdirSync(migrations).sort())
        await admin.query(readFileSync(new URL(name, migrations), "utf8"));
      await admin.query("ALTER ROLE aftershock_vercel_reader LOGIN");
      await admin.query(`DO $$ DECLARE s record; BEGIN
      FOR s IN SELECT raw_schema, raw_table FROM aftershock_curated.event_sources LOOP
        EXECUTE format('CREATE SCHEMA IF NOT EXISTS %I', s.raw_schema);
        EXECUTE format('CREATE TABLE IF NOT EXISTS %I.%I (id bigint PRIMARY KEY, ts timestamptz, doc jsonb)', s.raw_schema, s.raw_table);
      END LOOP; END $$`);
      const samples = [
        "./fixtures/raw-events.json",
        "./fixtures/network-events.json",
      ].flatMap(
        (file) =>
          JSON.parse(
            readFileSync(new URL(file, import.meta.url), "utf8"),
          ) as RawEvent[],
      );
      for (const sample of samples) {
        const [schema, table] = sample.table.split(".");
        await admin.query(
          `INSERT INTO ${schema}.${table} (id, ts, doc) VALUES ($1, $2, $3)`,
          [sample.id, sample.ts, sample.doc],
        );
      }
      assert.equal(
        await supabaseSearchState(dataset),
        "awaiting-curated-dataset",
      );
      const pending = await api("status");
      assert.equal(pending.status, 200);
      assert.deepEqual(await pending.json(), {
        backend: "supabase",
        connection: "connected",
        search: "awaiting-curated-dataset",
      });
      const early = await api("search");
      assert.equal(early.status, 503);
      assert.equal((await early.json()).dataState, "awaiting-curated-dataset");

      await admin.query(`SELECT aftershock_curated.queue_event_gaps()`);
      await admin.query(
        "CALL aftershock_curated.refresh_event_index(120, 100000)",
      );
      assert.equal(await supabaseSearchState(dataset), "ready");

      const all = { from: "2026-12-05T00:00:00Z", to: "2026-12-08T00:00:00Z" };
      const result = await searchSupabase(
        dataset,
        input({ ...all, limit: "5" }),
      );
      assert.equal(result.total, samples.length);
      assert.equal(result.countsAvailable, true);
      assert.equal(
        result.histogram.reduce((sum, bucket) => sum + bucket.count, 0),
        samples.length,
      );
      assert.ok(result.facets.family.some((facet) => facet.value === "sysmon"));
      assert.deepEqual(
        result.events.map((event) => event.timestamp),
        [...result.events.map((event) => event.timestamp)].sort().reverse(),
      );

      // Page through everything with the keyset cursor: each record exactly once.
      const seen: string[] = [];
      let cursor: string | null = null;
      do {
        const page: { events: { id: string }[]; nextCursor: string | null } =
          await searchSupabasePage(
            dataset,
            input({ ...all, limit: "7", ...(cursor ? { cursor } : {}) }),
          );
        seen.push(...page.events.map((event) => event.id));
        cursor = page.nextCursor;
      } while (cursor);
      assert.equal(seen.length, samples.length);
      assert.equal(new Set(seen).size, samples.length);

      // Every indexed field is searchable, and rollup-only filters use the rollups.
      const sentinel = await searchSupabase(
        dataset,
        input({
          ...all,
          q: "host=dc01 AND code=4688 AND command:appidcertstorecheck",
        }),
      );
      assert.equal(sentinel.total, 1);
      const [started] = sentinel.events;
      assert.equal(started!.process, "appidcertstorecheck.exe");
      assert.equal(started!.parentProcess, "svchost.exe");
      assert.equal(started!.processId, "4128");
      assert.equal(started!.user, "LOCAL SERVICE");
      assert.equal(started!.logFamily, "windows-security");
      const hourly = await searchSupabase(
        dataset,
        input({ ...all, q: "family=defender-xdr AND type=process-start" }),
      );
      assert.equal(
        hourly.total,
        samples.filter((sample) => sample.name === "dpe").length,
      );
      const network = await searchSupabase(
        dataset,
        input({ ...all, q: "srcip=10.10.2.11 AND dstip=191.215.36.104" }),
      );
      assert.equal(network.events[0]?.dataset, "mizan_egress.proxy");
      assert.equal(
        (await searchSupabase(dataset, input({ ...all, process_name: "BASH" })))
          .total,
        1,
      );
      assert.equal(
        (
          await searchSupabase(
            dataset,
            input({ ...all, q: 'host="dc01\' OR true --"' }),
          )
        ).total,
        0,
      );
      const lolbas = await searchSupabase(
        dataset,
        input({ ...all, catalog: "lolbas" }),
      );
      assert.ok(
        lolbas.events.every((event) =>
          event.catalogMatches.some((match) => match.catalog === "lolbas"),
        ),
      );

      // The inspector opens the stored record behind a search result.
      const details = await readInspectorDetails(dataset, started!.id);
      assert.equal(details?.event.rawTable, "law_mizan_soc.securityevent");
      assert.equal(
        (details?.document as Record<string, unknown>)?.NewProcessId,
        "0x1020",
      );
      assert.equal(
        details?.record.blocks.find((block) => block.id === "command")?.value,
        '"C:\\Windows\\system32\\appidcertstorecheck.exe"',
      );
      assert.ok(
        details?.record.sections.some(
          (section) =>
            section.id === "user" &&
            section.fields.some((field) => field.path === "SubjectUserName"),
        ),
      );
      // Zeek and Suricata records search like any other and open with their own sections.
      const sensorTotal = samples.filter((sample) =>
        sample.table.startsWith("network."),
      ).length;
      const sensors = await searchSupabase(
        dataset,
        input({ ...all, q: "family:network-sensors", limit: "5" }),
      );
      assert.equal(sensors.total, sensorTotal);
      assert.ok(
        sensors.events.every((event) => event.logFamily === "network-sensors"),
      );
      const kerberos = await searchSupabase(
        dataset,
        input({ ...all, q: "dataset=zeek.kerberos user=adm.r.cruz" }),
      );
      assert.deepEqual(
        kerberos.events.map((event) => [
          event.host,
          event.eventType,
          event.source,
        ]),
        [["web01", "kerberos", "network"]],
      );
      const byAddress = await searchSupabase(
        dataset,
        input({
          ...all,
          q: "dstip=10.10.1.10 type=dns family=network-sensors",
        }),
      );
      assert.deepEqual(byAddress.events.map((event) => event.dataset).sort(), [
        "zeek.dns",
        "zeek.dns",
      ]);
      const conn = await searchSupabase(
        dataset,
        input({ ...all, q: "dataset=zeek.conn" }),
      );
      const flow = await readInspectorDetails(dataset, conn.events[0]!.id);
      assert.equal(flow?.event.logFamily, "network-sensors");
      const origin = flow?.record.sections
        .find((section) => section.id === "network")
        ?.fields.find((field) => field.path === "id.orig_h");
      assert.deepEqual(
        [origin?.label, origin?.kind, origin?.value],
        ["Originator IP", "ip", "10.10.1.30"],
      );
      assert.equal(await readInspectorDetails(dataset, "149-999999"), null);
      await assert.rejects(readInspectorDetails(dataset, "raw"), {
        message: "Provide one valid event ID.",
      });

      // The API answers the same queries through the Vercel function.
      const status = await api("status");
      assert.equal(status.status, 200);
      assert.deepEqual(await status.json(), {
        backend: "supabase",
        connection: "connected",
        search: "ready",
      });
      const searched = await api("search", { ...all, limit: "5" });
      assert.equal(searched.status, 200);
      assert.equal(searched.headers.get("Cache-Control"), "no-store");
      assert.equal(searched.headers.get("X-Content-Type-Options"), "nosniff");
      assert.equal(searched.headers.get("Referrer-Policy"), "no-referrer");
      const body = await searched.json();
      assert.equal(body.total, samples.length);
      assert.deepEqual(
        body.events.map((event: { id: string }) => event.id),
        result.events.map((event) => event.id),
      );
      assert.deepEqual(body.capabilities, {
        export: true,
        exportMaxRows: 5000,
        mode: "public",
        catalog: true,
      });
      // The compiled rewrite (`?route=$1&path=$1`) addresses the same endpoints.
      const rewrite = (endpoint: string, params: Record<string, string>) =>
        GET(
          new Request(
            "http://localhost/api/datasets?" +
              new URLSearchParams({
                route: `${dataset.id}/${endpoint}`,
                path: `${dataset.id}/${endpoint}`,
                ...params,
              }),
          ),
        );
      const rewritten = await rewrite("search", {
        ...all,
        q: "host=dc01 AND code=4688 AND command:appidcertstorecheck",
      });
      assert.equal((await rewritten.json()).events[0].id, started!.id);
      const rewrittenEvents = await rewrite("events", { ...all, limit: "1" });
      assert.equal(rewrittenEvents.status, 200);
      const rewrittenEvent = await rewrite("event", { id: started!.id });
      assert.equal((await rewrittenEvent.json()).event.id, started!.id);
      const invalid = await api("search", { ...all, q: "host:" });
      assert.equal(invalid.status, 400);

      const events = await api("events", { ...all, limit: "3" });
      assert.equal(events.status, 200);
      assert.equal(events.headers.get("Cache-Control"), "private, no-store");
      const firstPage = await events.json();
      assert.equal(firstPage.schemaVersion, 2);
      assert.equal(firstPage.datasetRevision, dataset.revision);
      assert.equal(firstPage.events.length, 3);
      const secondPage = await (
        await api("events", {
          ...all,
          limit: "3",
          cursor: firstPage.nextCursor,
        })
      ).json();
      assert.equal(secondPage.events[0].id, seen[3]);
      assert.equal((await api("events", { ...all, page: "2" })).status, 400);

      const csv = await api("export", { ...all, format: "csv", limit: "4" });
      assert.equal(csv.status, 200);
      assert.equal(csv.headers.get("X-Dataset-Row-Count"), "4");
      assert.ok(csv.headers.get("X-Dataset-Next-Cursor"));
      assert.equal((await csv.text()).split("\r\n").length, 6);
      const jsonl = await api("export", { ...all, format: "jsonl" });
      assert.equal(
        jsonl.headers.get("X-Dataset-Row-Count"),
        String(samples.length),
      );
      assert.equal(jsonl.headers.get("X-Dataset-Next-Cursor"), null);
      assert.equal(
        (await jsonl.text()).trim().split("\n").length,
        samples.length,
      );

      const event = await api("event", { id: started!.id });
      assert.equal(event.status, 200);
      const inspected = await event.json();
      assert.equal(inspected.event.rawTable, "law_mizan_soc.securityevent");
      assert.deepEqual(inspected.record, details!.record);
      assert.equal((await api("event", { id: "149-999999" })).status, 404);
      assert.equal((await api("event", { id: "raw" })).status, 400);

      // Aborts and lock waits release the connection without leaking diagnostics.
      await assert.rejects(
        searchSupabase(dataset, input(all), AbortSignal.abort()),
        { state: "unavailable" },
      );
      await admin.query(
        "BEGIN; LOCK TABLE aftershock_curated.events IN ACCESS EXCLUSIVE MODE",
      );
      const controller = new AbortController();
      try {
        const search = searchSupabase(dataset, input(all), controller.signal);
        const rejected = assert.rejects(search, { state: "unavailable" });
        let blocked = false;
        for (let i = 0; i < 50 && !blocked; i++) {
          await admin.query("SELECT pg_stat_clear_snapshot()");
          const status = await admin.query<{
            blocked: boolean;
          }>(`SELECT EXISTS (
          SELECT 1 FROM pg_stat_activity WHERE usename='aftershock_vercel_reader' AND wait_event_type='Lock'
        ) AS blocked`);
          blocked = status.rows[0]!.blocked;
          if (!blocked) await delay(10);
        }
        assert.equal(
          blocked,
          true,
          "The search must actually be in progress before aborting",
        );
        controller.abort();
        await rejected;
      } finally {
        controller.abort();
        await admin.query("ROLLBACK");
      }
      assert.equal(await supabaseSearchState(dataset), "ready");
    } finally {
      await admin.end();
    }
  },
);
