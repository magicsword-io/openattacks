// One parser for every stored telemetry document. It accepts nested Elastic
// ECS objects, flat Sentinel and Defender columns, JSON encoded as strings and
// Windows EventData XML, and returns every populated field with a label and a
// section. Adding a source needs no new view: unknown fields land in "Other".

export type FieldKind =
  | "text"
  | "code"
  | "number"
  | "boolean"
  | "time"
  | "ip"
  | "hash"
  | "path"
  | "list";
export type EventField = {
  path: string;
  label: string;
  value: string;
  kind: FieldKind;
  hint?: string;
};
export type SectionId =
  | "process"
  | "parent"
  | "user"
  | "network"
  | "dns"
  | "http"
  | "tls"
  | "protocol"
  | "alert"
  | "file"
  | "module"
  | "registry"
  | "script"
  | "message"
  | "event"
  | "host"
  | "sensor"
  | "other";
export type FieldSection = {
  id: SectionId;
  title: string;
  fields: EventField[];
};
export type FieldBlock = {
  id: "command" | "parent-command" | "script" | "message";
  title: string;
  path: string;
  value: string;
};
export type ParsedEvent = {
  blocks: FieldBlock[];
  sections: FieldSection[];
  fieldCount: number;
  emptyFieldCount: number;
};

const maxFields = 2000;
const maxDepth = 12;
const maxArrayItems = 200;
const maxEncodedLength = 512 * 1024;

const sectionTitles: Record<SectionId, string> = {
  process: "Process",
  parent: "Parent / initiating process",
  user: "User & logon",
  network: "Network",
  dns: "DNS",
  http: "HTTP",
  tls: "TLS & certificates",
  protocol: "Protocol details",
  alert: "Alert & anomaly",
  file: "File",
  module: "Loaded module",
  registry: "Registry",
  script: "PowerShell",
  message: "Message",
  event: "Event",
  host: "Host & collector",
  sensor: "Sensor",
  other: "Other fields",
};
const sectionOrder = Object.keys(sectionTitles) as SectionId[];

// Rules match the lower-cased flattened path. Namespace prefixes are checked
// before name patterns (so cloud.account.id is collector metadata, not an
// account), and within each pass the first rule wins: parent and script
// rules come before the broader process rules.
type Rule = { section: SectionId; prefixes?: string[]; pattern?: RegExp };
const rules: Rule[] = [
  {
    section: "parent",
    prefixes: ["process.parent."],
    pattern:
      /(^|\.)(initiatingprocess|parentprocess|parentimage|parentcommandline|parentuser|parentprocessguid|parentprocessid|creatorprocess)/,
  },
  {
    section: "script",
    prefixes: ["powershell."],
    pattern:
      /(^|\.)(scriptblock|messagenumber|messagetotal|hostapplication|hostname|hostversion|enginversion|engineversion|runspaceid|pipelineid|commandinvocation|contextinfo|payload)/,
  },
  {
    section: "process",
    prefixes: ["process."],
    pattern:
      /(^|\.)(process|newprocess\w*|processname|processid|processguid|processcommandline|commandline|processintegritylevel|processtokenelevation|processcreationtime|processuniqueid|isprocessremotesession|processremotesession\w*|tokenelevationtype|mandatorylabel|image|integritylevel|currentdirectory|originalfilename|terminalsessionid|exitstatus|processversioninfo\w*)$/,
  },
  {
    section: "dns",
    prefixes: ["dns."],
    pattern:
      /(^|\.)(query|queryname|querytype|queryresults|querystatus|dnsquery)/,
  },
  {
    section: "registry",
    prefixes: ["registry."],
    pattern: /(^|\.)(registry|previousregistry|targetobject|details$|newname$)/,
  },
  {
    section: "network",
    prefixes: [
      "source.",
      "destination.",
      "network.",
      "url.",
      "http.",
      "client.",
      "server.",
      "tls.",
      "user_agent.",
    ],
    pattern:
      /(^|\.)(remoteip|remoteport|remoteurl|remoteiptype|remotedevicename|localip|localport|localiptype|protocol|ipaddress|ipport|workstationname|sourceip|sourceport|sourcehostname|destinationip|destinationport|destinationhostname|initiated|sourceisipv6|destinationisipv6|clientip|clientport)/,
  },
  {
    section: "user",
    prefixes: ["user.", "winlog.user.", "winlog.logon.", "related.user"],
    pattern:
      /(^|\.)(account|subject|target(account|user|domain|logon|sid|outbound|linkedlogon)|logon|authenticationpackage|lmpackage|keylength|elevatedtoken|impersonation|restrictedadmin|virtualaccount|userprincipalname|userid|username|upn|islocaladmin|failurereason|substatus|status$|privilegelist|membername|membersid|samaccountname)/,
  },
  {
    section: "file",
    prefixes: ["file."],
    pattern:
      /(^|\.)(filename|folderpath|filesize|sha1|sha256|md5|fileorigin|previousfilename|previousfolderpath|sensitivity|targetfilename|creationutctime|previouscreationutctime|hashes|isexecutable|archivecheck|issuer|signer|signature|certificate)/,
  },
  { section: "message", pattern: /^(message|event\.original|description)$/ },
  {
    section: "event",
    prefixes: [
      "event.",
      "winlog.channel",
      "winlog.provider",
      "winlog.record_id",
      "winlog.event_id",
      "winlog.task",
      "winlog.opcode",
      "winlog.keywords",
      "winlog.version",
      "winlog.activity_id",
      "winlog.api",
      "winlog.process.",
      "log.",
      "rule.",
      "threat.",
      "observer.",
      "tags",
    ],
    pattern:
      /^(eventid|activity|channel|task|level|opcode|keywords|eventrecordid|eventsourcename|eventlevel|eventlevelname|eventoriginid|actiontype|type|reportid|category|version|sourcesystem|timegenerated|timestamp|@timestamp|managementgroupname|eventdata|systemuserid|systemprocessid|systemthreadid|correlationid|operationname|resulttype|resultdescription|alertname|severity|title|eventtype|application|timecollected)$/,
  },
  {
    section: "host",
    prefixes: [
      "host.",
      "agent.",
      "ecs.",
      "data_stream.",
      "cloud.",
      "os.",
      "elastic_agent.",
      "input.",
      "device.",
      "winlog.computer_name",
    ],
    pattern:
      /^(computer|devicename|deviceid|machinegroup|tenantid|_resourceid|sourcecomputerid|mg|_itemid|_internal_workspaceresourceid|hostname|platform|osplatform|osversion|_index|_id|_score)$/,
  },
];

// Defender reuses FileName, FolderPath and hash columns for the process,
// the loaded image or the touched file. The event type decides which.
const sharedFileColumns =
  /^(filename|folderpath|filesize|sha1|sha256|md5|fileoriginurl|fileoriginip)$/;

const blockPaths: { id: FieldBlock["id"]; title: string; pattern: RegExp }[] = [
  {
    id: "command",
    title: "Command line",
    pattern:
      /^(process\.command_line|processcommandline|commandline|winlog\.event_data\.commandline|eventdata\.commandline)$/,
  },
  {
    id: "parent-command",
    title: "Parent / initiating command line",
    pattern:
      /^(process\.parent\.command_line|initiatingprocesscommandline|winlog\.event_data\.parentcommandline|eventdata\.parentcommandline)$/,
  },
  {
    id: "script",
    title: "Script block",
    pattern:
      /^(powershell\.file\.script_block_text|winlog\.event_data\.scriptblocktext|eventdata\.scriptblocktext|scriptblocktext)$/,
  },
  { id: "message", title: "Message", pattern: /^(message)$/ },
];

const prefixLabels: [RegExp, string][] = [
  [/^winlog\.event_data\./i, ""],
  [/^eventdata\./i, ""],
  [/^_source\./i, ""],
  [/^winlog\./i, "Windows log "],
  [/^process\.parent\./i, "Parent "],
  [/^process\./i, ""],
];
const wordLabels: Record<string, string> = {
  ip: "IP",
  ipv4: "IPv4",
  ipv6: "IPv6",
  id: "ID",
  pid: "PID",
  ppid: "PPID",
  sid: "SID",
  guid: "GUID",
  upn: "UPN",
  url: "URL",
  uri: "URI",
  dns: "DNS",
  md5: "MD5",
  sha1: "SHA-1",
  sha256: "SHA-256",
  utc: "UTC",
  os: "OS",
  tls: "TLS",
  http: "HTTP",
  ecs: "ECS",
  api: "API",
  dhcp: "DHCP",
  tvm: "TVM",
  aad: "AAD",
};

function label(path: string) {
  let text = path;
  for (const [pattern, replacement] of prefixLabels)
    text = text.replace(pattern, replacement);
  const words = text
    .replace(/\[(\d+)\]/g, " $1 ")
    .replace(/[._@]+/g, " ")
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1 $2")
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => word.toLowerCase());
  if (!words.length) return path;
  return words
    .map(
      (word, index) =>
        wordLabels[word] ??
        (index ? word : word[0]!.toUpperCase() + word.slice(1)),
    )
    .join(" ");
}

function decodeXmlEntities(value: string) {
  return value.replace(
    /&(lt|gt|amp|quot|apos|#\d{1,7}|#x[0-9a-f]{1,6});/gi,
    (entity, name: string) => {
      const key = name.toLowerCase();
      if (key === "lt") return "<";
      if (key === "gt") return ">";
      if (key === "amp") return "&";
      if (key === "quot") return '"';
      if (key === "apos") return "'";
      const code = key.startsWith("#x")
        ? parseInt(key.slice(2), 16)
        : parseInt(key.slice(1), 10);
      return Number.isFinite(code) && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : entity;
    },
  );
}

// Sentinel SecurityEvent stores provider fields as <Data Name="...">value</Data>.
export function windowsEventData(text: string): Record<string, string> | null {
  const fields: Record<string, string> = {};
  let found = 0;
  for (const match of text.matchAll(
    /<Data Name=["']([^"'<>]{1,128})["']\s*(?:\/>|>([\s\S]*?)<\/Data>)/g,
  )) {
    fields[match[1]!] = decodeXmlEntities(match[2] ?? "");
    if (++found >= 500) break;
  }
  return found ? fields : null;
}

function decodeString(value: string): unknown {
  const text = value.trim();
  if (
    text.length >= 2 &&
    text.length <= maxEncodedLength &&
    ((text[0] === "{" && text.endsWith("}")) ||
      (text[0] === "[" && text.endsWith("]")))
  ) {
    try {
      const parsed = JSON.parse(text);
      if (parsed && typeof parsed === "object") return parsed;
    } catch {
      /* Not JSON. Keep the original text. */
    }
  }
  if (
    text.length <= maxEncodedLength &&
    text.startsWith("<") &&
    text.includes("<Data Name=")
  ) {
    return windowsEventData(text) ?? value;
  }
  return value;
}

type Leaf = string | number | boolean | (string | number | boolean)[];
const isScalar = (value: unknown): value is string | number | boolean =>
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean";

function flatten(
  input: unknown,
  path: string,
  out: Map<string, Leaf>,
  empty: { count: number },
  depth: number,
) {
  if (out.size >= maxFields) return;
  const value = typeof input === "string" ? decodeString(input) : input;
  if (value === null || value === undefined || value === "") {
    empty.count++;
    return;
  }
  if (Array.isArray(value)) {
    if (!value.length) {
      empty.count++;
      return;
    }
    if (value.every(isScalar)) {
      out.set(path, value.slice(0, maxArrayItems));
      return;
    }
    value
      .slice(0, maxArrayItems)
      .forEach((item, index) =>
        flatten(item, path + "[" + index + "]", out, empty, depth + 1),
      );
    return;
  }
  if (typeof value === "object") {
    const entries = Object.entries(value as Record<string, unknown>);
    if (!entries.length) {
      empty.count++;
      return;
    }
    if (depth >= maxDepth) {
      out.set(path, JSON.stringify(value));
      return;
    }
    for (const [key, child] of entries) {
      // OData type annotations describe the export format, not the event.
      if (key.endsWith("@odata.type")) continue;
      flatten(child, path ? path + "." + key : key, out, empty, depth + 1);
    }
    return;
  }
  if (isScalar(value)) out.set(path, value);
}

// Standard Windows encodings decoded beside the recorded value, which is
// always shown unchanged. Sources: Microsoft Learn Windows security auditing
// event reference (4624, 4625, 4688) and well-known SIDs.
const elevationTypes: Record<string, string> = {
  "%%1936": "Type 1: full token, UAC not applied",
  "%%1937": "Type 2: elevated token",
  "%%1938": "Type 3: limited token",
  "%%1842": "Yes",
  "%%1843": "No",
};
const integrityLevels: Record<string, string> = {
  "S-1-16-0": "Untrusted integrity",
  "S-1-16-4096": "Low integrity",
  "S-1-16-8192": "Medium integrity",
  "S-1-16-8448": "Medium plus integrity",
  "S-1-16-12288": "High integrity",
  "S-1-16-16384": "System integrity",
  "S-1-16-20480": "Protected process integrity",
};
const logonTypes: Record<string, string> = {
  "0": "System",
  "2": "Interactive",
  "3": "Network",
  "4": "Batch",
  "5": "Service",
  "7": "Unlock",
  "8": "Network cleartext",
  "9": "New credentials",
  "10": "Remote interactive",
  "11": "Cached interactive",
  "12": "Cached remote interactive",
  "13": "Cached unlock",
};
const ntStatus: Record<string, string> = {
  "0xc0000064": "User name does not exist",
  "0xc000006a": "Wrong password",
  "0xc000006d": "Bad user name or password",
  "0xc000006e": "Account restriction",
  "0xc000006f": "Outside allowed logon hours",
  "0xc0000070": "Workstation restriction",
  "0xc0000071": "Password expired",
  "0xc0000072": "Account disabled",
  "0xc0000133": "Clock skew",
  "0xc000015b": "Logon type not granted",
  "0xc0000193": "Account expired",
  "0xc0000224": "Password must change",
  "0xc0000234": "Account locked out",
  "0x0": "Success",
};
const wellKnownSids: Record<string, string> = {
  "S-1-0-0": "Nobody",
  "S-1-5-7": "Anonymous logon",
  "S-1-5-18": "Local System",
  "S-1-5-19": "Local Service",
  "S-1-5-20": "Network Service",
  "S-1-5-32-544": "Administrators",
  "S-1-5-32-545": "Users",
};
const auditKeywords: Record<string, string> = {
  "0x8020000000000000": "Audit success",
  "0x8010000000000000": "Audit failure",
};

function valueHint(leaf: string, value: Leaf) {
  if (Array.isArray(value)) return undefined;
  const text = String(value).trim();
  if (/^(tokenelevationtype|elevatedtoken)$/.test(leaf))
    return elevationTypes[text.toLowerCase()];
  if (/^S-1-/i.test(text))
    return (
      integrityLevels[text.toUpperCase()] ?? wellKnownSids[text.toUpperCase()]
    );
  if (leaf === "logontype") return logonTypes[text];
  if (/^(status|substatus)$/.test(leaf)) return ntStatus[text.toLowerCase()];
  if (leaf === "keywords") return auditKeywords[text.toLowerCase()];
  if (/processid$/.test(leaf) && /^0x[0-9a-f]{1,15}$/i.test(text))
    return "Decimal " + parseInt(text.slice(2), 16);
  return undefined;
}

const hashPattern = /^(?:[a-f0-9]{32}|[a-f0-9]{40}|[a-f0-9]{64})$/i;
const ipv4Pattern =
  /^(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/;
const ipv6Pattern = /^(?=.*:)[0-9a-f:.]{2,45}(?:%\w+)?$/i;
const timePattern =
  /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?$/;
const pathPattern = /^(?:[a-z]:\\|\\\\|%\w+%\\|\/(?:[\w.-]+\/)+)/i;

function kindOf(path: string, value: Leaf): FieldKind {
  if (Array.isArray(value)) return "list";
  if (typeof value === "number") return "number";
  if (typeof value === "boolean") return "boolean";
  const lower = path.toLowerCase();
  if (
    /(command_?line|scriptblocktext|script_block_text|payload)$/.test(lower) ||
    value.includes("\n")
  )
    return "code";
  if (hashPattern.test(value) && /(hash|md5|sha|imphash)/.test(lower))
    return "hash";
  if (
    (ipv4Pattern.test(value) || ipv6Pattern.test(value)) &&
    /(ip|address|addr|orig_h|resp_h)/.test(lower)
  )
    return "ip";
  if (timePattern.test(value)) return "time";
  if (pathPattern.test(value)) return "path";
  return "text";
}

function display(value: Leaf) {
  return Array.isArray(value) ? value.map(String).join("\n") : String(value);
}

// Defender's AdditionalFields holds event-specific detail (TLS names for a
// connection, posix owners for a file), so it belongs with the event's kind.
const additionalFieldSections: Record<string, SectionId> = {
  network: "network",
  dns: "dns",
  file: "file",
  registry: "registry",
  "module-load": "module",
  "process-start": "process",
  "process-observation": "process",
  "sign-in": "user",
};

// Zeek and Suricata documents (log family "network-sensors") use their own
// flat and nested names: id.orig_h, query, status_code, alert.signature. They
// get their own sections and labels, chosen by log type where one name means
// different things (host is the HTTP Host header in http.log and an address in
// known_hosts.log). Other sources never reach this code.
export const sensorFamily = "network-sensors";
const sensorNetwork =
  /^(id\.(orig|resp)_[hp]|src_ip|dest_ip|src_port|dest_port|src|dst|p|proto|ip_proto|ip_v|service|conn_state|history|duration|local_orig|local_resp|missed_bytes|(orig|resp)_(ip_)?(bytes|pkts)|app_proto(_tc|_ts)?|direction|community_id|tx_id|pkt_src|pcap_cnt|vlan|inner_vlan|port_num|port_proto)$/;
const sensorEvent =
  /^(ts|uid|id|fuid|flow_id|peer|node|event_type|timestamp|rtt|proxied|tags|notice)$/;
const sensorDns =
  /^(query|qtype|qtype_name|qclass|qclass_name|rcode|rcode_name|opcode|opcode_name|answers|ttls|trans_id|rejected|aa|ra|rd|tc|z)$/;
const sensorHttp =
  /^(method|uri|host|status_code|status_msg|info_code|info_msg|user_agent|referrer|origin|version|trans_depth|request_body_len|response_body_len|orig_mime_types|resp_mime_types|orig_fuids|resp_fuids)$/;
const sensorAlert =
  /^(note|msg|sub|actions|suppress_for|email_dest|name|addl|analyzer_kind|analyzer_name|failure_reason)$/;
const sensorUser =
  /^(username|domainname|user|client|cookie|cname|success|error_msg|status)$/;
const sensorPrefixes: [string, SectionId][] = [
  ["alert.", "alert"],
  ["anomaly.", "alert"],
  ["dns.", "dns"],
  ["http.", "http"],
  ["tls.", "tls"],
  ["certificate.", "tls"],
  ["san.", "tls"],
  ["basic_constraints.", "tls"],
  ["fileinfo.", "file"],
  ["flow.", "network"],
  ["tcp.", "network"],
  ["udp.", "network"],
  ["krb5.cname", "user"],
  ["krb5.", "protocol"],
  ["smb.", "protocol"],
  ["dcerpc.", "protocol"],
  ["ldap.", "protocol"],
  ["ssh.", "protocol"],
  ["rdp.", "protocol"],
  ["pgsql.", "protocol"],
  ["quic.", "tls"],
  ["metadata.", "event"],
];
const protocolTypes = new Set([
  "kerberos",
  "directory",
  "rpc",
  "smb",
  "remote-access",
  "database",
  "sign-in",
  "network",
  "network-inventory",
]);

function sensorSection(path: string, eventType: string): SectionId | undefined {
  const lower = path.toLowerCase().replace(/\[\d+\]/g, "");
  for (const [prefix, section] of sensorPrefixes)
    if (lower.startsWith(prefix)) return section;
  if (lower.includes(".") && !/^(id|times)\./.test(lower)) return undefined;
  if (lower === "host") return eventType === "web" ? "http" : "network";
  if (sensorNetwork.test(lower)) return "network";
  if (eventType === "dns" && sensorDns.test(lower)) return "dns";
  if (eventType === "web" && sensorHttp.test(lower)) return "http";
  if (sensorEvent.test(lower)) return "event";
  if (eventType === "alert" || eventType === "anomaly")
    return sensorAlert.test(lower) ? "alert" : undefined;
  if (eventType === "file") return "file";
  if (eventType === "tls" || eventType === "certificate") return "tls";
  if (eventType === "metrics" || eventType === "sensor") return "sensor";
  if (lower === "client" && eventType === "kerberos") return "user";
  if (
    lower !== "client" &&
    sensorUser.test(lower) &&
    protocolTypes.has(eventType)
  )
    return lower === "success" || lower === "status" || lower === "error_msg"
      ? "protocol"
      : "user";
  if (protocolTypes.has(eventType)) return "protocol";
  return undefined;
}

const sensorLabels: Record<string, string> = {
  "id.orig_h": "Originator IP",
  "id.orig_p": "Originator port",
  "id.resp_h": "Responder IP",
  "id.resp_p": "Responder port",
  uid: "Connection UID",
  fuid: "File UID",
  src_ip: "Source IP",
  dest_ip: "Destination IP",
  src_port: "Source port",
  dest_port: "Destination port",
  flow_id: "Flow ID",
  conn_state: "Connection state",
  orig_bytes: "Originator payload bytes",
  resp_bytes: "Responder payload bytes",
  orig_pkts: "Originator packets",
  resp_pkts: "Responder packets",
  orig_ip_bytes: "Originator IP bytes",
  resp_ip_bytes: "Responder IP bytes",
  local_orig: "Originator is local",
  local_resp: "Responder is local",
  query: "Query name",
  qtype_name: "Query type",
  rcode_name: "Response code",
  answers: "Answers",
  ttls: "TTLs",
  uri: "URI",
  status_code: "Status code",
  status_msg: "Status message",
  user_agent: "User agent",
  request_body_len: "Request body bytes",
  response_body_len: "Response body bytes",
  server_name: "Server name (SNI)",
  validation_status: "Certificate validation",
  cert_chain_fps: "Certificate chain fingerprints",
  mime_type: "MIME type",
  seen_bytes: "Bytes seen",
  request_type: "Request type",
  error_msg: "Error",
  "alert.signature": "Signature",
  "alert.signature_id": "Signature ID",
  "alert.category": "Category",
  "alert.severity": "Severity",
  "alert.action": "Action",
  "anomaly.event": "Anomaly",
  "anomaly.type": "Anomaly type",
  "dns.queries.rrname": "Query name",
  "dns.queries.rrtype": "Query type",
  "dns.answers.rrname": "Answer name",
  "dns.answers.rrtype": "Answer type",
  "dns.answers.rdata": "Answer data",
  "dns.answers.ttl": "Answer TTL",
  "dns.rcode": "Response code",
  "http.hostname": "Host",
  "http.url": "URL",
  "http.http_method": "Method",
  "http.http_user_agent": "User agent",
  "http.http_content_type": "Content type",
  "http.status": "Status code",
  "tls.sni": "Server name (SNI)",
  "tls.ja3.hash": "JA3 hash",
  "tls.ja3s.hash": "JA3S hash",
  "tls.ja4": "JA4",
  "krb5.cname": "Client name",
  "krb5.sname": "Service name",
  "krb5.msg_type": "Message type",
  "fileinfo.filename": "File name",
  "smb.command": "Command",
  "smb.status": "Status",
};

function sensorLabel(path: string, eventType: string) {
  const lower = path.toLowerCase().replace(/\[\d+\]/g, "");
  if (lower === "host" && eventType === "web") return "Host header";
  return sensorLabels[lower];
}

// Zeek writes times as epoch seconds. The recorded number stays; the hint
// beside it is the UTC time.
const sensorEpoch =
  /(^|\.)(ts|\w*_time|nextupdate|thisupdate|compile_ts|till|not_valid_(before|after)|created|changed|accessed|modified)$/i;
function epochHint(path: string, value: Leaf) {
  if (typeof value !== "number" || !sensorEpoch.test(path)) return undefined;
  if (value < 1e9 || value > 4.3e9) return undefined;
  return new Date(value * 1000).toISOString();
}

function sectionFor(path: string, eventType: string): SectionId {
  const lower = path.toLowerCase();
  const leaf =
    lower
      .replace(/\[\d+\]/g, "")
      .split(".")
      .at(-1) ?? lower;
  if (lower.startsWith("additionalfields."))
    return additionalFieldSections[eventType] ?? "other";
  if (!lower.includes(".") && sharedFileColumns.test(leaf)) {
    if (
      eventType === "process-start" ||
      eventType === "process-exit" ||
      eventType === "process-observation"
    )
      return "process";
    if (eventType === "module-load") return "module";
    return "file";
  }
  for (const rule of rules)
    if (rule.prefixes?.some((prefix) => lower.startsWith(prefix)))
      return rule.section;
  for (const rule of rules)
    if (rule.pattern?.test(lower) || rule.pattern?.test(leaf))
      return rule.section;
  return "other";
}

export function parseEventDocument(
  document: unknown,
  eventType = "",
  logFamily = "",
): ParsedEvent {
  const sensor = logFamily === sensorFamily;
  const root =
    document &&
    typeof document === "object" &&
    !Array.isArray(document) &&
    "_source" in document &&
    typeof document._source === "object"
      ? document._source
      : document;
  const leaves = new Map<string, Leaf>();
  const empty = { count: 0 };
  flatten(root, "", leaves, empty, 0);

  const blocks: FieldBlock[] = [];
  const used = new Set<string>();
  for (const block of blockPaths) {
    for (const [path, value] of leaves) {
      if (
        used.has(path) ||
        typeof value !== "string" ||
        !block.pattern.test(path.toLowerCase())
      )
        continue;
      // Windows uses "-" for an absent value. Keep it as a field, not a block.
      if (!value.trim() || value.trim() === "-") continue;
      blocks.push({ id: block.id, title: block.title, path, value });
      used.add(path);
      break;
    }
  }

  // fast.log and Suricata's engine log are one line of text.
  const line = leaves.get("line");
  if (sensor && typeof line === "string" && line.trim() && !used.has("line")) {
    blocks.push({
      id: "message",
      title: "Log line",
      path: "line",
      value: line,
    });
    used.add("line");
  }

  // In process creation (4688) the record's ProcessId is the creator's.
  const code = String(
    leaves.get("EventID") ??
      leaves.get("event.code") ??
      leaves.get("winlog.event_id") ??
      "",
  );
  const creation =
    code === "4688" ||
    leaves.has("NewProcessId") ||
    leaves.has("EventData.NewProcessId");
  const grouped = new Map<SectionId, EventField[]>();
  for (const [path, value] of leaves) {
    if (used.has(path)) continue;
    const leaf =
      path
        .toLowerCase()
        .replace(/\[\d+\]/g, "")
        .split(".")
        .at(-1) ?? "";
    const creator =
      creation &&
      leaf === "processid" &&
      !path.startsWith("process.") &&
      !path.startsWith("winlog.process");
    const section = creator
      ? "parent"
      : (sensor && sensorSection(path, eventType)) ||
        sectionFor(path, eventType);
    const fields = grouped.get(section) ?? [];
    const hint =
      valueHint(leaf, value) ?? (sensor ? epochHint(path, value) : undefined);
    fields.push({
      path,
      label: creator
        ? "Creator process ID"
        : (sensor && sensorLabel(path, eventType)) || label(path),
      value: display(value),
      kind: kindOf(path, value),
      ...(hint ? { hint } : {}),
    });
    grouped.set(section, fields);
  }
  const sections = sectionOrder.flatMap((id) => {
    const fields = grouped.get(id);
    return fields?.length ? [{ id, title: sectionTitles[id], fields }] : [];
  });
  return {
    blocks,
    sections,
    fieldCount: leaves.size,
    emptyFieldCount: empty.count,
  };
}
