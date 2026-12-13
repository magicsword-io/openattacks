import { strict as assert } from "node:assert";
import { test } from "node:test";
import {
  eventExportResponse,
  eventPageResponse,
  EXPORT_HEADERS,
  exportSearchInput,
  EXPORT_MAX_ROWS,
  versionedSearchInput,
  withLicenseHeaders,
} from "../../src/lib/datasets/export.ts";
import { InputError } from "../../src/lib/datasets/query.ts";
import {
  datasetLicense,
  featuredDataset as dataset,
} from "../../src/lib/datasets/registry.ts";

const window = {
  from: "2026-12-06T18:42:00.000Z",
  to: "2026-12-07T00:06:00.000Z",
};
const defaults = dataset.defaultWindow;
const pageResponse = (page: Parameters<typeof eventPageResponse>[0]) =>
  eventPageResponse(page, window, dataset);
const exportResponse = (
  page: Parameters<typeof eventExportResponse>[0],
  format: "csv" | "jsonl",
) => eventExportResponse(page, window, format, dataset);
const cursor = Buffer.from(
  JSON.stringify({ timestamp: "2026-12-06T19:30:00.000Z", id: "3-1185" }),
).toString("base64url");
const fixture = {
  id: "3-1185",
  timestamp: "2026-12-06T19:30:00.000Z",
  source: "elastic",
  dataset: "windows-sysmon",
  host: "test-host",
  eventPlatform: "linux",
  user: "example-user",
  process: "curl",
  parentProcess: "shell",
  processId: "42",
  parentProcessId: "41",
  traceId: "fixture-trace",
  action: "created",
  eventCode: "1",
  eventType: "process-start",
  sourceIp: "192.0.2.10",
  destinationIp: "192.0.2.20",
  evidencePath: "ELK/example.ndjson.gz",
  evidenceLine: "9007199254740999",
  commandLine: "curl -fsS http://192.0.2.20/",
  message: "example message",
  rawBody: "unexported-body",
  catalogMatches: [
    {
      catalog: "gtfobins",
      name: "curl",
      revision: "abcd",
      matchedField: "process",
      recipe: "unexported-recipe",
    },
    {
      catalog: "gtfobins",
      name: "curl",
      revision: "abcd",
      matchedField: "process",
    },
    {
      catalog: "untrusted-catalog",
      name: "curl",
      revision: "abcd",
      matchedField: "process",
    },
    {
      catalog: "lolrmm",
      name: "fixture",
      revision: "https://example.test/",
      matchedField: "process",
    },
  ],
};

function apiUrl(values: Record<string, string>) {
  return new URL(
    "http://localhost/api/v1/events?" + new URLSearchParams(values),
  );
}

test("V1 page and export limits are separate and preserve live filters", () => {
  const params = { q: 'process="CuRl"', ...window };
  const visible = versionedSearchInput(
    apiUrl({ ...params, cursor, limit: "100" }),
    defaults,
  );
  const { args, format } = exportSearchInput(
    apiUrl({ ...params, format: "jsonl" }),
    defaults,
  );
  assert.equal(visible.limit, 100);
  assert.ok(visible.anchor);
  assert.equal(EXPORT_MAX_ROWS, 500);
  assert.equal(args.limit, EXPORT_MAX_ROWS);
  assert.equal(format, "jsonl");
  assert.deepEqual({ ...visible, anchor: undefined, limit: args.limit }, args);
  assert.equal(
    exportSearchInput(apiUrl({ format: "csv", limit: "1" }), defaults).args
      .limit,
    1,
  );
  assert.throws(
    () => versionedSearchInput(apiUrl({ limit: "500" }), defaults),
    InputError,
  );
  for (const invalid of [
    { format: "html" },
    { format: "csv", limit: "501" },
    { format: "csv", limit: "5000" },
    { format: "csv", limit: "1e3" },
    { format: "csv", limit: "0" },
    { format: "csv", process: "curl" },
    { format: "csv", cursor: "invalid" },
    // Exports are samples: a valid cursor is refused too, so they cannot page.
    { format: "csv", cursor },
  ] as Record<string, string>[]) {
    assert.throws(
      () => exportSearchInput(apiUrl(invalid), defaults),
      InputError,
    );
  }
  assert.throws(
    () =>
      versionedSearchInput(new URL("http://localhost/?q=one&q=two"), defaults),
    InputError,
  );
  assert.throws(
    () =>
      exportSearchInput(
        new URL("http://localhost/?format=csv&format=jsonl"),
        defaults,
      ),
    InputError,
  );
  // The API route parameter is addressing, not search input.
  assert.throws(
    () =>
      versionedSearchInput(
        apiUrl({ route: "artex-mizan-chain/events" }),
        defaults,
      ),
    InputError,
  );
});

test("process_name intersects the DSL as a separate typed filter", () => {
  const selector = 'test fixture "name"';
  const { args } = exportSearchInput(
    apiUrl({
      format: "jsonl",
      process_name: selector,
      q: "source=azure OR source=elastic",
      catalog: "gtfobins",
    }),
    defaults,
  );
  assert.equal(args.processName, selector);
  assert.equal(args.rawQuery, "source=azure OR source=elastic");
  assert.equal(args.catalog, "gtfobins");
  assert.throws(
    () => versionedSearchInput(apiUrl({ process_name: "\u0000" }), defaults),
    InputError,
  );
});

test("V1 JSON and JSONL share a fixed metadata projection with provenance and license", async () => {
  const page = { events: [fixture], nextCursor: cursor };
  const visible = pageResponse(page);
  const exported = exportResponse(page, "jsonl");
  const body = await visible.text();
  const rawFile = await exported.text();
  assert.doesNotMatch(
    body + rawFile,
    /unexported-|recipe|untrusted-catalog|https:\/\/example\.test/,
  );
  const data = JSON.parse(body);
  const [record] = data.events;
  assert.equal(data.schemaVersion, 2);
  assert.equal(data.nextCursor, cursor);
  assert.equal(data.from, window.from);
  assert.equal(record.evidenceLine, fixture.evidenceLine);
  assert.equal(record.datasetRevision, data.datasetRevision);
  assert.equal(record.platform, "linux");
  assert.equal(record.eventType, fixture.eventType);
  assert.equal(record.logFamily, "sysmon");
  assert.equal(record.commandLine, fixture.commandLine);
  assert.equal(record.message, fixture.message);
  assert.equal(record.commandEvidence, undefined);
  assert.deepEqual(record.catalogMatches, [
    {
      catalog: "gtfobins",
      name: "curl",
      revision: "abcd",
      matchedField: "process",
    },
  ]);
  const license = datasetLicense(dataset);
  assert.deepEqual(data.license, license);
  assert.deepEqual(JSON.parse(rawFile), { ...record, license: license.notice });
  assert.equal(data.datasetRevision, dataset.revision);
  // A truncated sample says so but never hands out a cursor to the next page.
  assert.equal(exported.headers.get("X-Dataset-Truncated"), "true");
  assert.equal(exported.headers.get("X-Dataset-Next-Cursor"), null);
  assert.doesNotMatch(rawFile, new RegExp(cursor));
  assert.equal(exported.headers.get("X-Dataset-Row-Count"), "1");
  assert.equal(exported.headers.get("X-Dataset-From"), window.from);
  assert.equal(exported.headers.get("X-Dataset-To"), window.to);
  assert.equal(
    exported.headers.get("X-Dataset-Revision"),
    data.datasetRevision,
  );
  assert.equal(
    exported.headers.get("Content-Disposition"),
    'attachment; filename="artex-mizan-chain-events.jsonl"',
  );
  assert.equal(exported.headers.get("Cache-Control"), "private, no-store");
  // Cross-origin API clients (vercel.json allows any origin) can read these.
  assert.deepEqual(
    exported.headers.get("Access-Control-Expose-Headers")!.split(", "),
    Object.values(EXPORT_HEADERS),
  );
  assert.ok(
    [...exported.headers.keys()].every((name) => !name.includes("aftershock")),
  );
});

test("API and downloads publish every indexed field", async () => {
  const page = { events: [fixture], nextCursor: null };
  const visible = await pageResponse(page).text();
  const csv = await exportResponse(page, "csv").text();
  for (const value of [
    fixture.id,
    fixture.user,
    fixture.parentProcess,
    fixture.processId,
    fixture.traceId,
    fixture.sourceIp,
    fixture.destinationIp,
    fixture.commandLine,
    fixture.message,
  ]) {
    assert.ok(visible.includes(value), value);
    assert.ok(csv.includes(value), value);
  }
  assert.doesNotMatch(visible + csv, /unexported-|recipe|untrusted-catalog/);
  assert.equal(
    JSON.parse(visible).events[0].catalogMatches[0].catalog,
    "gtfobins",
  );
});

test("CSV quotes separators and neutralizes formula-like input without altering JSONL", async () => {
  for (const label of [
    "=1+1",
    "   +1",
    "\ufeff-1",
    "\r\n@A1",
    "＝1",
    "'=1",
    "\tlabel",
  ]) {
    const page = {
      events: [{ ...fixture, host: label, process: 'x,"test"' }],
      nextCursor: null,
    };
    const csv = exportResponse(page, "csv");
    assert.equal(csv.headers.get("X-Dataset-Truncated"), null);
    assert.match(csv.headers.get("Content-Type")!, /^text\/csv/);
    assert.ok((await csv.text()).includes(`"Text: ${label}"`));
    assert.equal(
      JSON.parse(await exportResponse(page, "jsonl").text()).host,
      label,
    );
  }
  const result = await exportResponse(
    { events: [{ ...fixture, process: 'x,"test"' }], nextCursor: null },
    "csv",
  ).text();
  assert.ok(result.includes('"x,""test"""'));
});

test("empty export remains machine-readable with an exact row count", async () => {
  const page = { events: [], nextCursor: null };
  const csv = exportResponse(page, "csv");
  assert.equal(csv.headers.get("X-Dataset-Row-Count"), "0");
  assert.equal((await csv.text()).split("\r\n").length, 2);
  assert.equal(await exportResponse(page, "jsonl").text(), "");
});

test("every exported row and response names the credit and non-commercial terms", async () => {
  const license = datasetLicense(dataset);
  assert.equal(
    license.notice,
    "ARTEX vs Mizan Chain (AIR-DS-2026-001) by Renzon Cruz, licensed CC BY-NC 4.0. Non-commercial use only. https://creativecommons.org/licenses/by-nc/4.0/",
  );
  const page = {
    events: [fixture, { ...fixture, id: "3-1186" }],
    nextCursor: null,
  };
  const [header, ...rows] = (await exportResponse(page, "csv").text())
    .trimEnd()
    .split("\r\n");
  assert.ok(header!.endsWith(",license"));
  assert.equal(rows.length, 2);
  for (const row of rows) assert.ok(row.endsWith(`,"${license.notice}"`));
  for (const line of (await exportResponse(page, "jsonl").text())
    .trimEnd()
    .split("\n"))
    assert.equal(JSON.parse(line).license, license.notice);

  const response = withLicenseHeaders(exportResponse(page, "csv"), dataset);
  assert.equal(response.headers.get("Link"), `<${license.url}>; rel="license"`);
  assert.equal(response.headers.get("X-Dataset-License"), license.notice);
  const exposed = response.headers
    .get("Access-Control-Expose-Headers")!
    .split(", ");
  assert.ok(exposed.includes("X-Dataset-Row-Count"));
  assert.ok(exposed.includes("Link") && exposed.includes("X-Dataset-License"));
});
