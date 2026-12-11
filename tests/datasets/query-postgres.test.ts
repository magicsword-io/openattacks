import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { setTimeout } from "node:timers/promises";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  compilePostgresQuery,
  InputError,
} from "../../src/lib/datasets/query.ts";

test("MZ-QUERY-PG-01 uses bound literal values, shared precedence and aliases", () => {
  const result = compilePostgresQuery(
    String.raw`code=4688 OR process:"a%'_\b" NOT type=signin`,
    false,
  );
  assert.deepEqual(result, {
    where:
      "(lower(event_code) = lower($1::text) OR (strpos(process, lower($2::text)) > 0 AND (NOT event_type = lower($3::text))))",
    values: ["4688", String.raw`a%'_\b`, "signin"],
    rollup: true,
    trigram: false,
  });
  const plain = compilePostgresQuery('"sign-in failure"', false);
  assert.deepEqual(plain.values, ["sign-in failure"]);
  assert.equal((plain.where.match(/\$1::text/g) ?? []).length, 14);
  assert.match(plain.where, /lower\(command_line\)/);
  assert.match(plain.where, /lower\(user_name\)/);
  assert.equal(plain.rollup, false);
  assert.deepEqual(compilePostgresQuery("  "), {
    where: "TRUE",
    values: [],
    rollup: true,
    trigram: false,
  });
});

test("MZ-QUERY-PG-01 pairs text predicates with the trigram index expression", () => {
  const { where, values } = compilePostgresQuery("command:WHOAMI");
  assert.deepEqual(values, ["WHOAMI"]);
  assert.match(
    where,
    /^\(aftershock_curated\.search_text\(host, .*message\) LIKE '%' \|\| replace\(replace\(replace\(lower\(\$1::text\), '\\', '\\\\'\), '%', '\\%'\), '_', '\\_'\) \|\| '%' AND strpos\(lower\(command_line\), lower\(\$1::text\)\) > 0\)$/,
  );
  const bare = compilePostgresQuery("mimikatz");
  assert.match(bare.where, /^aftershock_curated\.search_text\(.*\) LIKE /);
  assert.doesNotMatch(bare.where, /strpos/);
  assert.match(
    compilePostgresQuery("dataset:security").where,
    /^strpos\(dataset, lower\(\$1::text\)\) > 0$/,
  );
  // Exact matches on host, process, type and code use their own indexes.
  assert.match(
    compilePostgresQuery("host=ws01").where,
    /^host = lower\(\$1::text\)$/,
  );
  assert.match(
    compilePostgresQuery("code=4688").where,
    /^lower\(event_code\) = lower\(\$1::text\)$/,
  );
  // Other exact matches also find candidates through the trigram index.
  assert.match(
    compilePostgresQuery("user=Admin").where,
    /^\(aftershock_curated\.search_text\(host, .*message\) LIKE '%' \|\| .* \|\| '%' AND lower\(user_name\) = lower\(\$1::text\)\)$/,
  );
  assert.match(
    compilePostgresQuery("srcip=10.0.0.5").where,
    /^\(aftershock_curated\.search_text\(.* AND lower\(source_ip\) = lower\(\$1::text\)\)$/,
  );
  assert.doesNotMatch(
    compilePostgresQuery("user=Admin", false).where,
    /search_text/,
  );
  // trigram tells the search whether the page may need the trigram index.
  for (const q of [
    "whoami",
    "command:whoami",
    "user=Admin",
    "host=ws01 AND NOT command:x",
  ])
    assert.equal(compilePostgresQuery(q).trigram, true, q);
  for (const q of [
    "host=ws01",
    "code=4688 OR process=cmd.exe",
    "dataset:security",
    "exists:command",
  ])
    assert.equal(compilePostgresQuery(q).trigram, false, q);
  assert.equal(compilePostgresQuery("whoami", false).trigram, false);
});

test("MZ-QUERY-PG-01 searches every published field and reports when rollups apply", () => {
  assert.deepEqual(
    compilePostgresQuery(
      "pid=123 OR NOT (exists:commandline OR message:hidden) host=web01",
      false,
    ),
    {
      where:
        "(lower(process_id) = lower($1::text) OR ((NOT ((command_line <> '' OR strpos(lower(message), lower($2::text)) > 0))) AND host = lower($3::text)))",
      values: ["123", "hidden", "web01"],
      rollup: false,
      trigram: false,
    },
  );
  assert.deepEqual(compilePostgresQuery("exists:eventid"), {
    where: "event_code <> ''",
    values: [],
    rollup: true,
    trigram: false,
  });
  assert.equal(
    compilePostgresQuery("family=sysmon AND host=ws01 AND dataset:security")
      .rollup,
    true,
  );
  assert.equal(compilePostgresQuery("user=administrator").rollup, false);
  for (const bad of [
    "exists=code",
    "bad:field",
    "exists:bad",
    "bad\0term",
    "host:x OR",
    "(".repeat(11) + "x" + ")".repeat(11),
    "a ".repeat(81),
    "x".repeat(2049),
  ]) {
    assert.throws(() => compilePostgresQuery(bad), InputError, bad);
  }
});

test(
  "MZ-QUERY-PG-01 executes the generated predicates and positional bindings in PostgreSQL",
  {
    skip:
      process.env.ARTEX_TEST_POSTGRES !== "1" &&
      "Set ARTEX_TEST_POSTGRES=1 to exercise the isolated Docker fixture",
  },
  async (t) => {
    const name = `aftershock-query-${randomUUID().slice(0, 8)}`;
    const docker = (args: string[], input?: string) =>
      execFileSync("docker", args, {
        encoding: "utf8",
        input,
        stdio: ["pipe", "pipe", "pipe"],
      });
    const execute = (sql: string) =>
      docker(
        [
          "exec",
          "-i",
          name,
          "psql",
          "-U",
          "postgres",
          "-XqAt",
          "-v",
          "ON_ERROR_STOP=1",
        ],
        sql,
      ).trim();
    docker([
      "run",
      "--rm",
      "-d",
      "--name",
      name,
      "-e",
      "POSTGRES_PASSWORD=fixture-only",
      "postgres:17-alpine",
    ]);
    t.after(() => {
      docker(["stop", name]);
    });
    for (let attempt = 0; ; attempt++) {
      try {
        docker([
          "exec",
          name,
          "pg_isready",
          "-h",
          "127.0.0.1",
          "-U",
          "postgres",
        ]);
        break;
      } catch (error) {
        if (attempt === 39) throw error;
        await setTimeout(250);
      }
    }
    // Same column shape as aftershock_curated.search_events: text, never NULL,
    // and the dimension columns stored lower case by the index refresh.
    const migration = readFileSync(
      new URL(
        "../../datasets/artex-mizan-chain/supabase/migrations/20261210030000_aftershock_event_text_search.sql",
        import.meta.url,
      ),
      "utf8",
    );
    const searchText = migration.slice(
      migration.indexOf("create or replace function"),
      migration.indexOf("$$;") + 3,
    );
    const fixture =
      "CREATE SCHEMA IF NOT EXISTS aftershock_curated; " +
      searchText +
      String.raw`; CREATE TEMP TABLE events (
    id integer, host text, process text, parent_process text, source text, dataset text, log_family text,
    event_type text, event_action text, event_code text, command_line text, user_name text, message text,
    source_ip text, destination_ip text, process_id text, parent_process_id text, trace_id text
  );
  INSERT INTO events VALUES
    (1,'web01','a%_\b','','elastic','windows.security','windows-security','process-start','created','4688','cmd /c WHOAMI','Admin','','10.0.0.5','','4321','',''),
    (2,'web01','axnb','','elastic','windows.security','windows-security','process-start','created','','','','A sign-in failure','','','','',''),
    (3,'ws02','','','azure','device','defender-xdr','sign-in','allowed','','','','','','','','',''),
    (4,'ws02','psh.exe','cmd.exe','azure','device','defender-xdr','process-start','created','1','','','','','','','','');
  `;
    const cases: [string, string][] = [
      [String.raw`process:"a%_\b"`, "1"],
      ["process=PSH.EXE OR (host=web01 AND exists:eventid)", "1,4"],
      ["NOT process:a AND NOT exists:pid", "3,4"],
      ["process_id=123", "invalid"],
      ['exists:command OR command:"not there"', "1"],
      // Bare words search event fields; log names are matched with dataset: or source:.
      ['"windows.security" OR code=1', "4"],
      ['dataset:"windows.security" OR code=1', "1,2,4"],
      ["user=admin AND command:whoami AND srcip=10.0.0.5 AND pid=4321", "1"],
      ['"sign-in failure" OR parent=CMD.EXE', "2,4"],
      [String.raw`command:"/c WHO"`, "1"],
      ["command:%", ""],
      ["A_SIGN", ""],
      ['"a sign-in"', "2"],
    ];
    for (const [q, expected] of cases) {
      if (expected === "invalid") {
        assert.throws(() => compilePostgresQuery(q), InputError);
        continue;
      }
      const { where, values } = compilePostgresQuery(q);
      // SQL text contains compiler-owned syntax only. Base64 encodes the fixed test
      // data to represent typed argument values in psql's EXECUTE statement.
      const args = values.map(
        (value) =>
          `convert_from(decode('${Buffer.from(value).toString("base64")}','base64'),'UTF8')`,
      );
      const actual = execute(`${fixture}
      PREPARE filtered AS SELECT string_agg(id::text, ',' ORDER BY id) FROM events WHERE ${where};
      EXECUTE filtered${args.length ? `(${args.join(",")})` : ""};`);
      assert.equal(actual, expected, q);
    }
  },
);
