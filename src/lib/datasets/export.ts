import { InputError } from "./query.ts";
import { datasetLicense, type DatasetConfig } from "./registry.ts";
import {
  catalogs,
  searchInput,
  type Catalog,
  type SearchArgs,
  type SearchWindow,
} from "./search.ts";
import { logFamily } from "./log-family.ts";

// Exports are samples, not a bulk download: one file of at most this many
// rows, with no cursor to the next. Commercial use of the full dataset is
// licensed by the publisher separately.
export const EXPORT_MAX_ROWS = 500;
// Export responses carry these headers. Cross-origin API clients can read them.
export const EXPORT_HEADERS = {
  rowCount: "X-Dataset-Row-Count",
  revision: "X-Dataset-Revision",
  from: "X-Dataset-From",
  to: "X-Dataset-To",
  truncated: "X-Dataset-Truncated",
} as const;
// Every dataset API response names its license in headers too (api/datasets.ts).
export const LICENSE_HEADER = "X-Dataset-License";
const SEARCH_KEYS = new Set([
  "q",
  "from",
  "to",
  "limit",
  "cursor",
  "catalog",
  "process_name",
]);
const BASE_HEADERS = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

type ExportFormat = "csv" | "jsonl";
type DatasetStamp = Pick<
  DatasetConfig,
  "id" | "revision" | "name" | "datasetId" | "author" | "license"
>;

function strictSearchParams(url: URL, exportMode: boolean) {
  const seen = new Set<string>();
  for (const key of url.searchParams.keys()) {
    if (exportMode && key === "cursor")
      throw new InputError(
        "Exports are samples and do not page. Narrow the search instead.",
      );
    if (!SEARCH_KEYS.has(key) && !(exportMode && key === "format"))
      throw new InputError("Unknown API parameter.");
    if (seen.has(key))
      throw new InputError("API parameters may only be provided once.");
    seen.add(key);
  }
}

export function versionedSearchInput(url: URL, defaults: SearchWindow) {
  strictSearchParams(url, false);
  return searchInput(url, defaults);
}

export function exportSearchInput(
  url: URL,
  defaults: SearchWindow,
): { format: ExportFormat; args: SearchArgs } {
  strictSearchParams(url, true);
  const format = url.searchParams.get("format");
  if (format !== "csv" && format !== "jsonl")
    throw new InputError("Set export format to csv or jsonl.");
  const rawLimit = url.searchParams.get("limit");
  const limit = rawLimit === null ? EXPORT_MAX_ROWS : Number(rawLimit);
  if (
    (rawLimit !== null && !/^\d{1,3}$/.test(rawLimit)) ||
    limit < 1 ||
    limit > EXPORT_MAX_ROWS
  ) {
    throw new InputError(
      `Export page size must be between 1 and ${EXPORT_MAX_ROWS}.`,
    );
  }
  // Use exactly the same query/filter parser as the browser. Its public JSON
  // page bound is lower, so validate the export limit separately above.
  const searchUrl = new URL(url);
  searchUrl.searchParams.delete("limit");
  searchUrl.searchParams.delete("format");
  return { format, args: { ...searchInput(searchUrl, defaults), limit } };
}

type EvidenceRow = {
  id: string;
  timestamp: string;
  source: string;
  dataset: string;
  host: string;
  user: string;
  process: string;
  parentProcess: string;
  processId: string;
  parentProcessId: string;
  traceId: string;
  action: string;
  eventType?: string;
  eventCode: string;
  sourceIp: string;
  destinationIp: string;
  evidencePath: string;
  evidenceLine: string | number;
  commandLine?: string;
  message?: string;
  eventPlatform?: string;
  catalogMatches?: readonly unknown[];
};

type SearchPage = { events: EvidenceRow[]; nextCursor: string | null };
type Window = { from: string; to: string };

type CatalogMatch = {
  catalog: Catalog;
  name: string;
  revision: string;
  matchedField: "process";
};

function catalogMatches(
  values: readonly unknown[] | undefined,
): CatalogMatch[] {
  const matches: CatalogMatch[] = [];
  const seen = new Set<string>();
  for (const entry of values ?? []) {
    if (!entry || typeof entry !== "object") continue;
    const { catalog, name, revision, matchedField } =
      entry as Partial<CatalogMatch>;
    if (
      !catalog ||
      !catalogs.includes(catalog) ||
      typeof name !== "string" ||
      !/^[a-z\d._+ ()/-]{1,128}$/i.test(name) ||
      typeof revision !== "string" ||
      !/^[a-z\d][a-z\d:._-]{0,95}$/i.test(revision) ||
      matchedField !== "process"
    )
      continue;
    const key = `${catalog}/${name}/${revision}`;
    if (seen.has(key)) continue;
    seen.add(key);
    matches.push({ catalog, name, revision, matchedField });
    if (matches.length === 12) break;
  }
  return matches.sort(
    (a, b) =>
      a.catalog.localeCompare(b.catalog) ||
      a.name.localeCompare(b.name) ||
      a.revision.localeCompare(b.revision),
  );
}

// The evidence is synthetic public lab data (decided 2026-12-09), so every
// indexed field is exported in every mode. The record is still built
// field-by-field: a raw document or catalog recipe never passes through.
function exportEvent(row: EvidenceRow, datasetRevision: string) {
  const platform =
    row.eventPlatform && /^(?:linux|windows|macos)$/.test(row.eventPlatform)
      ? row.eventPlatform
      : "";
  return {
    id: row.id,
    timestamp: row.timestamp,
    source: row.source,
    dataset: row.dataset,
    host: row.host,
    platform,
    user: row.user,
    process: row.process,
    parentProcess: row.parentProcess,
    processId: row.processId,
    parentProcessId: row.parentProcessId,
    commandLine: row.commandLine ?? "",
    traceId: row.traceId,
    action: row.action,
    eventCode: row.eventCode,
    sourceIp: row.sourceIp,
    destinationIp: row.destinationIp,
    message: row.message ?? "",
    evidencePath: row.evidencePath,
    evidenceLine: String(row.evidenceLine),
    datasetRevision,
    catalogMatches: catalogMatches(row.catalogMatches),
    eventType: row.eventType ?? "",
    logFamily: logFamily(row.source, row.dataset),
  };
}

type ExportRow = ReturnType<typeof exportEvent> & { license: string };

const CSV_FIELDS = [
  "id",
  "timestamp",
  "source",
  "dataset",
  "host",
  "platform",
  "user",
  "process",
  "parentProcess",
  "processId",
  "parentProcessId",
  "commandLine",
  "traceId",
  "action",
  "eventCode",
  "sourceIp",
  "destinationIp",
  "message",
  "evidencePath",
  "evidenceLine",
  "datasetRevision",
  "catalogMatches",
  "eventType",
  "logFamily",
  "license",
] as const satisfies readonly (keyof ExportRow)[];

function csvCell(value: string) {
  // A literal words-and-space prefix is durable even when a spreadsheet strips
  // quoting/escaping on save. JSONL retains exact field text for automation.
  const formulaLike =
    /^[\s\p{Cc}\p{Cf}']*[=+\-@]/u.test(value.normalize("NFKC")) ||
    /^[\t\r\n]/.test(value);
  const safe = formulaLike ? `Text: ${value}` : value;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function eventPageResponse(
  page: SearchPage,
  window: Window,
  dataset: DatasetStamp,
) {
  const datasetRevision = dataset.revision;
  return Response.json(
    {
      schemaVersion: 2,
      license: datasetLicense(dataset),
      datasetRevision,
      from: window.from,
      to: window.to,
      events: page.events.map((row) => exportEvent(row, datasetRevision)),
      nextCursor: page.nextCursor,
    },
    { headers: BASE_HEADERS },
  );
}

export function eventExportResponse(
  page: SearchPage,
  window: Window,
  format: ExportFormat,
  dataset: DatasetStamp,
) {
  const datasetRevision = dataset.revision;
  // The notice rides on every row so it survives any slice of the file.
  const license = datasetLicense(dataset).notice;
  const rows: ExportRow[] = page.events.map((row) => ({
    ...exportEvent(row, datasetRevision),
    license,
  }));
  const body =
    format === "csv"
      ? [
          CSV_FIELDS.join(","),
          ...rows.map((row) =>
            CSV_FIELDS.map((field) => {
              const value = row[field];
              return csvCell(
                typeof value === "string" ? value : JSON.stringify(value),
              );
            }).join(","),
          ),
        ].join("\r\n") + "\r\n"
      : rows.map((row) => JSON.stringify(row) + "\n").join("");
  const headers = new Headers({
    ...BASE_HEADERS,
    "Content-Type":
      format === "csv"
        ? "text/csv; charset=utf-8"
        : "application/x-ndjson; charset=utf-8",
    "Content-Disposition": `attachment; filename="${dataset.id}-events.${format}"`,
    "Access-Control-Expose-Headers": Object.values(EXPORT_HEADERS).join(", "),
    [EXPORT_HEADERS.rowCount]: String(rows.length),
    [EXPORT_HEADERS.revision]: datasetRevision,
    [EXPORT_HEADERS.from]: window.from,
    [EXPORT_HEADERS.to]: window.to,
  });
  if (page.nextCursor) headers.set(EXPORT_HEADERS.truncated, "true");
  return new Response(body, { headers });
}

// Link and X-Dataset-License on every dataset response, readable cross-origin.
export function withLicenseHeaders(response: Response, dataset: DatasetStamp) {
  const { url, notice } = datasetLicense(dataset);
  response.headers.set("Link", `<${url}>; rel="license"`);
  response.headers.set(LICENSE_HEADER, notice);
  const exposed = response.headers.get("Access-Control-Expose-Headers");
  response.headers.set(
    "Access-Control-Expose-Headers",
    [exposed, "Link", LICENSE_HEADER].filter(Boolean).join(", "),
  );
  return response;
}
