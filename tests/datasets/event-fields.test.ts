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

type NetworkSample = RawEvent & { id: number; ts: string };
const networkSamples = JSON.parse(
  readFileSync(
    new URL("./fixtures/network-events.json", import.meta.url),
    "utf8",
  ),
) as NetworkSample[];
const networkSample = (name: string) => {
  const row = networkSamples.find((sample) => sample.name === name)!;
  return row.doc;
};
const typeOf: Record<string, string> = {
  "zeek-conn": "network",
  "zeek-dns": "dns",
  "zeek-http": "web",
  "zeek-ssl": "tls",
  "zeek-files": "file",
  "zeek-kerberos-user": "kerberos",
  "zeek-ntlm-user": "sign-in",
  "zeek-notice": "alert",
  "zeek-known-hosts": "network-inventory",
  "zeek-stats": "metrics",
  "eve-alert-lab": "alert",
  "eve-dns": "dns",
  "eve-http": "web",
  "eve-tls": "tls",
  "eve-flow": "network",
  "eve-krb5": "kerberos",
  "suricata-fast": "alert",
};
const sensor = (name: string) =>
  parseEventDocument(
    networkSample(name),
    typeOf[name] ?? "",
    "network-sensors",
  );

test("every populated Zeek and Suricata field is shown exactly once", () => {
  for (const { name, doc } of networkSamples) {
    const parsed = parseEventDocument(
      doc,
      typeOf[name] ?? "",
      "network-sensors",
    );
    const paths = [
      ...parsed.blocks.map((block) => block.path),
      ...parsed.sections.flatMap((section) =>
        section.fields.map((item) => item.path),
      ),
    ];
    assert.equal(new Set(paths).size, paths.length, name);
    assert.equal(paths.length, parsed.fieldCount, name);
    assert.ok(parsed.fieldCount >= 1, name);
  }
});

test("a Zeek connection groups addresses, ports and counters under Network", () => {
  const parsed = sensor("zeek-conn");
  const origin = field(parsed, "id.orig_h");
  assert.deepEqual(
    [origin?.section, origin?.label, origin?.kind, origin?.value],
    ["network", "Originator IP", "ip", "10.10.1.30"],
  );
  assert.equal(field(parsed, "id.resp_p")?.label, "Responder port");
  assert.equal(field(parsed, "conn_state")?.section, "network");
  assert.equal(field(parsed, "orig_bytes")?.section, "network");
  assert.equal(field(parsed, "uid")?.section, "event");
  assert.equal(field(parsed, "uid")?.label, "Connection UID");
  assert.equal(
    field(parsed, "ts")?.hint,
    "2026-12-06T20:35:06.611Z",
    "epoch seconds get a UTC hint",
  );
});

test("Zeek DNS, HTTP and TLS fields land in their own sections", () => {
  const dns = sensor("zeek-dns");
  assert.deepEqual(
    [field(dns, "query")?.section, field(dns, "query")?.label],
    ["dns", "Query name"],
  );
  assert.equal(field(dns, "rcode_name")?.section, "dns");
  assert.equal(field(dns, "id.resp_h")?.section, "network");
  const http = sensor("zeek-http");
  assert.deepEqual(
    [field(http, "host")?.section, field(http, "host")?.label],
    ["http", "Host header"],
  );
  assert.equal(field(http, "uri")?.section, "http");
  assert.equal(field(http, "status_code")?.section, "http");
  const tls = sensor("zeek-ssl");
  assert.deepEqual(
    [field(tls, "server_name")?.section, field(tls, "server_name")?.label],
    ["tls", "Server name (SNI)"],
  );
  assert.equal(field(tls, "validation_status")?.section, "tls");
  assert.equal(field(tls, "cert_chain_fps")?.kind, "list");
});

test("a Zeek host field is an address outside http.log", () => {
  const known = sensor("zeek-known-hosts");
  assert.equal(field(known, "host")?.section, "network");
  assert.equal(field(known, "host")?.label, "Host");
});

test("Zeek identity, file and notice fields", () => {
  const kerberos = sensor("zeek-kerberos-user");
  assert.equal(field(kerberos, "client")?.section, "user");
  assert.equal(field(kerberos, "error_msg")?.section, "protocol");
  assert.equal(field(kerberos, "service")?.section, "network");
  const ntlm = sensor("zeek-ntlm-user");
  assert.equal(field(ntlm, "username")?.section, "user");
  assert.equal(field(ntlm, "domainname")?.section, "user");
  const file = sensor("zeek-files");
  assert.equal(field(file, "sha256")?.section, "file");
  assert.equal(field(file, "sha256")?.kind, "hash");
  assert.equal(field(file, "mime_type")?.section, "file");
  const notice = sensor("zeek-notice");
  assert.equal(field(notice, "note")?.section, "alert");
  assert.equal(field(notice, "msg")?.section, "alert");
  assert.equal(field(sensor("zeek-stats"), "pkts_proc")?.section, "sensor");
});

test("Suricata EVE nests alert, DNS, HTTP and TLS objects", () => {
  const alert = sensor("eve-alert-lab");
  assert.deepEqual(
    [
      field(alert, "alert.signature")?.section,
      field(alert, "alert.signature")?.label,
    ],
    ["alert", "Signature"],
  );
  assert.equal(field(alert, "alert.signature_id")?.label, "Signature ID");
  assert.equal(field(alert, "src_ip")?.kind, "ip");
  assert.equal(field(alert, "src_ip")?.section, "network");
  assert.equal(field(alert, "flow_id")?.section, "event");
  const dns = sensor("eve-dns");
  assert.equal(field(dns, "dns.answers[0].rdata")?.section, "dns");
  assert.equal(field(dns, "dns.answers[0].rdata")?.label, "Answer data");
  assert.equal(field(dns, "dns.queries[0].rrname")?.label, "Query name");
  const http = sensor("eve-http");
  assert.equal(field(http, "http.url")?.section, "http");
  assert.equal(field(http, "http.http_method")?.label, "Method");
  const tls = sensor("eve-tls");
  assert.equal(field(tls, "tls.sni")?.section, "tls");
  assert.equal(field(tls, "tls.ja3.hash")?.label, "JA3 hash");
  assert.equal(field(sensor("eve-flow"), "flow.state")?.section, "network");
  assert.equal(field(sensor("eve-krb5"), "krb5.sname")?.section, "protocol");
});

test("fast.log keeps its line as the message block", () => {
  const parsed = sensor("suricata-fast");
  assert.deepEqual(
    parsed.blocks.map((block) => [block.id, block.path, block.title]),
    [["message", "line", "Log line"]],
  );
  assert.equal(parsed.fieldCount, 1);
});

test("without the sensor family a Zeek document renders as before", () => {
  const plain = parseEventDocument(networkSample("zeek-conn"), "network");
  assert.equal(field(plain, "id.orig_h")?.section, "other");
  assert.equal(field(plain, "id.orig_h")?.label, "ID orig h");
  assert.equal(field(plain, "ts")?.hint, undefined);
  for (const { name, doc } of samples) {
    const withFamily = parseEventDocument(doc, "", "windows-security");
    assert.deepEqual(withFamily, parseEventDocument(doc), name);
  }
});
