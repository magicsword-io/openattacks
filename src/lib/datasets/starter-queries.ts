// Starter queries for the dataset search. The common ones use the shared
// query language and event types, so they work for any dataset in the index.
// A dataset can add its own, with the UTC window its records cover.

export interface StarterQuery {
  label: string;
  query: string;
  window?: { from: string; to: string };
}

const common: StarterQuery[] = [
  { label: "Process starts", query: "type=process-start" },
  { label: "Recorded command lines", query: "exists:command" },
  {
    label: "PowerShell processes",
    query: "process:powershell OR process:pwsh",
  },
  { label: "PowerShell script blocks", query: "type=powershell AND code=4104" },
  { label: "Sign-ins", query: "type=sign-in" },
  { label: "Network activity", query: "type=network" },
  { label: "DNS queries", query: "type=dns" },
];

// Defender XDR inventory tables were exported for December 5-8 only.
const defenderWindow = {
  from: "2026-12-05T00:00:00.000Z",
  to: "2026-12-08T00:00:00.000Z",
};

// The Zeek and Suricata captures start at 18:48 UTC on December 6.
const sensorWindow = {
  from: "2026-12-06T18:48:00.000Z",
  to: "2026-12-07T00:00:00.000Z",
};

const extras: Record<string, StarterQuery[]> = {
  "artex-mizan-chain": [
    {
      label: "Defender process records",
      query: "dataset=defender-device-process",
      window: defenderWindow,
    },
    {
      label: "Defender network inventory",
      query: "dataset=defender-device-network-info",
      window: defenderWindow,
    },
    {
      label: "Suricata alerts",
      query: "dataset=suricata.eve type=alert",
      window: sensorWindow,
    },
    {
      label: "Zeek DNS lookups",
      query: "dataset=zeek.dns",
      window: sensorWindow,
    },
    {
      label: "TLS server names",
      query: "type=tls exists:message",
      window: sensorWindow,
    },
  ],
};

export function starterQueries(datasetId: string): StarterQuery[] {
  return [...common, ...(extras[datasetId] ?? [])];
}
