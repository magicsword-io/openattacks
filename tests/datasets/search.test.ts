import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { logFamily } from "../../src/lib/datasets/log-family.ts";
import { starterQueries } from "../../src/lib/datasets/starter-queries.ts";
import {
  compilePostgresQuery,
  InputError,
} from "../../src/lib/datasets/query.ts";
import { featuredDataset } from "../../src/lib/datasets/registry.ts";
import { searchInput } from "../../src/lib/datasets/search.ts";

const defaults = featuredDataset.defaultWindow;

test("MZ-QUERY-01 leaves search values as typed data and preserves Windows paths", () => {
  const input = `command:"C:\\Windows\\System32\\cmd.exe" message:"it's a literal % _ \\"quote\\""`;
  const { where, values } = compilePostgresQuery(input);
  assert.doesNotMatch(where, /System32|literal|quote/);
  assert.deepEqual(values, [
    "C:\\Windows\\System32\\cmd.exe",
    `it's a literal % _ "quote"`,
  ]);
});

test("Event type and Event ID can be filtered separately in the exact stream", () => {
  const { values } = compilePostgresQuery(
    "type=process-start AND source=elastic AND dataset=windows.sysmon_operational AND eventid=1",
  );
  assert.deepEqual(values, [
    "process-start",
    "elastic",
    "windows.sysmon_operational",
    "1",
  ]);
});

test("MZ-QUERY-01 rejects invalid syntax and bounded complexity", () => {
  for (const bad of [
    "host:",
    "nonesuch:foo",
    "exists=process",
    'host:"x',
    'host:"a"b',
    "host:x OR",
    "host:x AND AND host:y",
    "(host:x",
    "host:x)",
    "()",
    "NOT ".repeat(11) + "a",
    "foo ".repeat(81),
    "x\0",
  ]) {
    assert.throws(() => compilePostgresQuery(bad), InputError, bad);
  }
  assert.deepEqual(compilePostgresQuery(""), {
    where: "TRUE",
    values: [],
    rollup: true,
    trigram: false,
  });
  assert.deepEqual(compilePostgresQuery('"AND"').values, ["AND"]);
});

const request = (args: Record<string, string> = {}) =>
  new URL(`http://localhost/api/search?${new URLSearchParams(args)}`);

test("MZ-QUERY-02 defaults to the dataset's opening UTC window and bounds requests", () => {
  const { from, to, bucketSeconds, limit } = searchInput(request(), defaults);
  assert.equal(from, defaults.from);
  assert.equal(to, defaults.to);
  assert.equal(bucketSeconds, 300);
  assert.equal(limit, 50);
  for (const bad of [
    { from: "2026-12-06" },
    { from: "2026-12-06T18:42" },
    { from: "2026-11-31T00:00Z" },
    { to: "2027-01-10T00:00Z" },
    { limit: "101" },
    { cursor: "garbage" },
    { q: "host:" },
  ] as Record<string, string>[]) {
    assert.throws(() => searchInput(request(bad), defaults), InputError);
  }
  // A different dataset opens on its own window.
  const other = {
    from: "2026-01-01T00:00:00.000Z",
    to: "2026-01-02T00:00:00.000Z",
  };
  assert.deepEqual(
    (({ from, to }) => ({ from, to }))(searchInput(request(), other)),
    other,
  );
});

test("MZ-QUERY-02 accepts a validated tie-break cursor within the selected window", () => {
  const anchor = { timestamp: "2026-12-06T19:00:00.123Z", id: "3-1185" };
  const cursor = Buffer.from(JSON.stringify(anchor)).toString("base64url");
  assert.deepEqual(searchInput(request({ cursor }), defaults).anchor, anchor);
  assert.throws(
    () =>
      searchInput(request({ cursor, from: "2026-12-06T19:01:00Z" }), defaults),
    InputError,
  );
});

test("Structured process and catalog filters are bounded and remain typed data", () => {
  const args = searchInput(
    request({
      q: "host=web01 OR host=web02",
      process_name: " curl' ",
      catalog: "gtfobins",
    }),
    defaults,
  );
  assert.equal(args.processName, "curl'");
  assert.equal(args.rawQuery, "host=web01 OR host=web02");
  assert.equal(args.catalog, "gtfobins");
  assert.throws(
    () => searchInput(request({ catalog: "bad catalog" }), defaults),
    InputError,
  );
  assert.throws(
    () => searchInput(request({ catalog: "loobins" }), defaults),
    InputError,
  );
  assert.throws(
    () => searchInput(request({ process_name: "\n" }), defaults),
    InputError,
  );
});

test("every source and log pair belongs to exactly one log family", () => {
  const text = readFileSync(
    new URL("../../src/lib/datasets/log-family.ts", import.meta.url),
    "utf8",
  );
  const block = text.slice(
    text.indexOf("const families = {"),
    text.indexOf("} as const;"),
  );
  const seen = new Map<string, string>();
  let family = "";
  let source = "";
  for (const line of block.split("\n")) {
    const header = /^ {2}["']?([a-z0-9-]+)["']?: \{/.exec(line);
    if (header) {
      family = header[1]!;
      continue;
    }
    const producer = /^ {4}(azure|elastic|network): \[/.exec(line);
    if (producer) source = producer[1]!;
    const values = producer ? line.slice(producer[0].length) : line;
    for (const [, dataset] of values.matchAll(/["']([^"']+)["']/g)) {
      const key = source + "/" + dataset;
      assert.ok(!seen.has(key), `${key} is in ${seen.get(key)} and ${family}`);
      seen.set(key, family);
    }
  }
  assert.ok(seen.size > 150);
  for (const [key, expected] of seen) {
    const [producer, dataset] = key.split("/");
    assert.equal(logFamily(producer, dataset), expected, key);
  }
  assert.equal(logFamily("azure", "azureactivity"), "azure");
  assert.equal(logFamily("azure", "storagelog"), "azure");
  assert.equal(logFamily("elastic", "azure.platformlogs"), "azure");
  assert.equal(logFamily("azure", "signinlogs"), "entra");
  assert.equal(logFamily("AZURE", "SigninLogs"), "entra");
  assert.equal(logFamily("elastic", "unknown.stream"), "other");
  assert.equal(logFamily(null, undefined), "other");
  // The Zeek and Suricata datasets are exactly the registry's network sources.
  assert.equal(logFamily("network", "zeek.conn"), "network-sensors");
  assert.equal(logFamily("NETWORK", "Suricata.EVE"), "network-sensors");
  assert.equal(logFamily("azure", "zeek.conn"), "other");
  assert.equal(logFamily("network", "zeek.loaded_scripts"), "other");
  assert.equal(logFamily("network", "suricata.stats"), "other");
});

test("the network sensor family lists exactly the registered Zeek and Suricata datasets", () => {
  const migration = readFileSync(
    new URL(
      "../../datasets/artex-mizan-chain/supabase/migrations/20261210180000_aftershock_network_sources.sql",
      import.meta.url,
    ),
    "utf8",
  );
  const registered = [
    ...migration.matchAll(
      /\(\d+, 'network', '\w+', 'network', '([\w.]+)', 'network-sensors'/g,
    ),
  ].map((match) => match[1]!);
  assert.equal(registered.length, 32);
  for (const dataset of registered)
    assert.equal(logFamily("network", dataset), "network-sensors", dataset);
});

test("starter queries compile, and the case study adds the network sensor ones", () => {
  const all = starterQueries("artex-mizan-chain");
  for (const starter of all) {
    assert.doesNotThrow(
      () => compilePostgresQuery(starter.query),
      starter.label,
    );
    if (starter.window)
      assert.ok(
        Date.parse(starter.window.from) < Date.parse(starter.window.to),
        starter.label,
      );
  }
  const byLabel = new Map(all.map((starter) => [starter.label, starter]));
  assert.equal(
    byLabel.get("Suricata alerts")?.query,
    "dataset=suricata.eve type=alert",
  );
  assert.equal(byLabel.get("Zeek DNS lookups")?.query, "dataset=zeek.dns");
  assert.equal(
    byLabel.get("TLS server names")?.query,
    "type=tls exists:message",
  );
  assert.equal(starterQueries("another-case").length, all.length - 5);
});
