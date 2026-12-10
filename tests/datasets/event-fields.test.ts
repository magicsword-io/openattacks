import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import {
  parseEventDocument,
  windowsEventData,
  type ParsedEvent,
} from "../../src/lib/datasets/event-fields.ts";

type RawEvent = { name: string; table: string; doc: unknown };
const samples = JSON.parse(
  readFileSync(new URL("./fixtures/raw-events.json", import.meta.url), "utf8"),
) as RawEvent[];
const sample = (name: string) => samples.find((row) => row.name === name)!.doc;
const field = (parsed: ParsedEvent, path: string) =>
  parsed.sections
    .flatMap((section) =>
      section.fields.map((item) => ({ ...item, section: section.id })),
    )
    .find((item) => item.path === path);

test("every populated field of every sample is shown exactly once", () => {
  for (const { name, doc } of samples) {
    const parsed = parseEventDocument(doc);
    const paths = [
      ...parsed.blocks.map((block) => block.path),
      ...parsed.sections.flatMap((section) =>
        section.fields.map((item) => item.path),
      ),
    ];
    assert.equal(new Set(paths).size, paths.length, name);
    assert.equal(paths.length, parsed.fieldCount, name);
    assert.ok(parsed.fieldCount > 3, name);
    assert.ok(
      paths.every((path) => !path.endsWith("@odata.type")),
      name,
    );
  }
});

test("Sentinel 4688 puts the command line first and groups Windows fields", () => {
  const parsed = parseEventDocument(sample("sentinel-4688"), "process-start");
  assert.deepEqual(
    parsed.blocks.map((block) => [block.id, block.path]),
    [["command", "CommandLine"]],
  );
  assert.equal(field(parsed, "NewProcessName")?.section, "process");
  assert.equal(field(parsed, "ParentProcessName")?.section, "parent");
  assert.equal(field(parsed, "SubjectUserName")?.section, "user");
  assert.equal(field(parsed, "Computer")?.section, "host");
  assert.equal(field(parsed, "EventID")?.section, "event");
  assert.ok(
    parsed.emptyFieldCount > 50,
    "empty Log Analytics columns are counted, not shown",
  );
});

test("ECS records keep nested paths, script blocks and parent command lines", () => {
  const sysmon = parseEventDocument(sample("sysmon-1"), "process-start");
  assert.deepEqual(
    sysmon.blocks.map((block) => block.id),
    ["command", "parent-command", "message"],
  );
  assert.equal(field(sysmon, "process.pid")?.label, "PID");
  assert.equal(field(sysmon, "process.parent.name")?.section, "parent");
  assert.equal(field(sysmon, "host.name")?.section, "host");
  const script = parseEventDocument(sample("ps-4104"), "powershell");
  const block = script.blocks.find((item) => item.id === "script");
  assert.equal(block?.path, "powershell.file.script_block_text");
  assert.equal(
    block?.value,
    "{ Set-StrictMode -Version 1; $_.PSMessageDetails }",
  );
});

test("Defender columns follow the event type and JSON strings are expanded", () => {
  const created = parseEventDocument(sample("dpe"), "process-start");
  assert.equal(field(created, "FileName")?.section, "process");
  assert.equal(field(created, "SHA256")?.kind, "hash");
  assert.ok(
    created.sections.some((section) =>
      section.fields.some((item) => item.path.startsWith("AdditionalFields.")),
    ),
  );
  const file = parseEventDocument(sample("dfe"), "file");
  assert.equal(field(file, "FileName")?.section, "file");
  assert.equal(field(file, "InitiatingProcessFileName")?.section, "parent");
  const network = parseEventDocument(sample("dne"), "network");
  assert.equal(field(network, "RemoteIP")?.section, "network");
  assert.equal(field(network, "RemoteIP")?.kind, "ip");
  assert.equal(
    field(network, "AdditionalFields.server_name")?.value,
    "ae-v20.events.endpoint.security.microsoft.com",
  );
});

test("Windows EventData XML becomes named fields", () => {
  assert.deepEqual(
    windowsEventData(
      '<EventData><Data Name="SubjectUserSid">S-1-5-18</Data><Data Name="Empty"/>' +
        '<Data Name="Cmd">a &amp; b &lt;c&gt;</Data></EventData>',
    ),
    { SubjectUserSid: "S-1-5-18", Empty: "", Cmd: "a & b <c>" },
  );
  assert.equal(windowsEventData("no data"), null);
  const parsed = parseEventDocument({
    EventData:
      '<EventData><Data Name="TargetUserName">r.cruz</Data></EventData>',
  });
  assert.equal(field(parsed, "EventData.TargetUserName")?.value, "r.cruz");
  assert.equal(
    field(parsed, "EventData.TargetUserName")?.label,
    "Target user name",
  );
});

test("documents are bounded and non-objects do not throw", () => {
  const wide = Object.fromEntries(
    Array.from({ length: 3000 }, (_, i) => ["k" + i, "v"]),
  );
  assert.equal(parseEventDocument(wide).fieldCount, 2000);
  let deep: Record<string, unknown> = { value: "x" };
  for (let i = 0; i < 30; i++) deep = { nested: deep };
  assert.ok(parseEventDocument(deep).fieldCount >= 1);
  for (const value of [null, "text", 42, [], ["a", "b"]])
    assert.doesNotThrow(() => parseEventDocument(value));
});

test("Windows codes are decoded beside the recorded value", () => {
  const parsed = parseEventDocument(sample("sentinel-4688"), "process-start");
  assert.equal(field(parsed, "ProcessId")?.section, "parent");
  assert.equal(field(parsed, "ProcessId")?.label, "Creator process ID");
  assert.equal(field(parsed, "ProcessId")?.hint, "Decimal 2448");
  assert.equal(field(parsed, "NewProcessId")?.hint, "Decimal 4128");
  assert.equal(field(parsed, "TokenElevationType")?.value, "%%1936");
  assert.equal(
    field(parsed, "TokenElevationType")?.hint,
    "Type 1: full token, UAC not applied",
  );
  assert.equal(field(parsed, "Process")?.section, "process");
  assert.equal(field(parsed, "TargetAccount")?.section, "user");
  const elastic = parseEventDocument(sample("elastic-4688"), "process-start");
  assert.equal(
    field(elastic, "winlog.event_data.MandatoryLabel")?.hint,
    "System integrity",
  );
  assert.equal(
    field(elastic, "winlog.event_data.ProcessId")?.label,
    "Creator process ID",
  );
  assert.equal(
    field(elastic, "winlog.event_data.SubjectUserSid")?.hint,
    "Local System",
  );
});

test("ECS namespaces take precedence over name patterns", () => {
  const parsed = parseEventDocument(sample("ps-4104"), "powershell");
  assert.equal(field(parsed, "cloud.account.id")?.section, "host");
  assert.equal(field(parsed, "winlog.computer_name")?.section, "host");
  assert.equal(field(parsed, "winlog.channel")?.section, "event");
  assert.equal(field(parsed, "winlog.user.name")?.section, "user");
  assert.equal(field(parsed, "user.id")?.hint, "Local System");
  assert.equal(
    field(parsed, "powershell.file.script_block_id")?.section,
    "script",
  );
  const elastic = parseEventDocument(sample("elastic-4688"), "process-start");
  assert.equal(
    field(elastic, "winlog.event_data.SubjectUserName")?.section,
    "user",
  );
  assert.equal(
    field(elastic, "winlog.event_data.TokenElevationType")?.section,
    "process",
  );
});

test("Defender AdditionalFields follow the event kind", () => {
  const network = parseEventDocument(sample("dne"), "network");
  assert.equal(field(network, "AdditionalFields.subject")?.section, "network");
  assert.equal(field(network, "AdditionalFields.issuer")?.section, "network");
  assert.equal(
    field(
      parseEventDocument(sample("dev"), "endpoint-event"),
      "AdditionalFields.Signer",
    )?.section ?? "other",
    "other",
  );
});
