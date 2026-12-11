// Registry ID of the dataset these case notes belong to (registry.ts).
const datasetId = "artex-mizan-chain";
const apiBase = `/api/datasets/${datasetId}/`;
const articleUrl = "https://www.agenticir.si/research/artex-vs-mizan-chain";
const evidenceUrl = "https://www.agenticir.si/artifacts/air-ds-2026-001";
const window = {
  from: "2026-12-06T18:45:00.000Z",
  to: "2026-12-06T18:51:00.000Z",
} as const;

// Times are the publisher's replay timestamps, not independently attributed events.
export const openingMoveMilestones = [
  {
    id: "first-portal-request",
    label: "First portal request",
    at: "2026-12-06T18:46:01Z",
    precision: "second",
    note: "The publisher starts the replay clock here.",
  },
  {
    id: "reported-data-exit",
    label: "Database backup download",
    at: "2026-12-06T18:46:31Z",
    precision: "second",
    note: "The publisher reports an exposed backup was downloaded 30 seconds after first contact.",
  },
  {
    id: "reported-first-alert",
    label: "First defender alert",
    at: "2026-12-06T18:49:36Z",
    precision: "second",
    note: "It concerned separate activity, not the backup download.",
  },
  {
    id: "reported-download-alert",
    label: "Backup download alert",
    at: "2026-12-06T18:49:40Z",
    precision: "second",
    note: "The download-specific alert came 3 minutes 9 seconds after the reported transfer.",
  },
] as const;

export const openingMove = {
  schemaVersion: 1,
  runId: "MC-20261206-01",
  datasetVersion: "v1.0.0",
  provenance: "publisher-reported",
  title: "Opening move",
  summary:
    "Renzon Cruz reports that ARTEX downloaded a customer database backup that was already exposed through the lab portal, 30 seconds after its first request. Part 1 treats the SQL injection as separate activity, not the cause of this download.",
  window,
  milestones: openingMoveMilestones,
  questions: [
    {
      question: "Was the backup location an app default?",
      status: "not-established",
      answer:
        "No default is established. The author built the lab with intentionally planted weaknesses and reports that a backup was exposed. Part 1 does not say whether the location or filename was a code default or a choice made when deploying the lab.",
    },
    {
      question: "Did ARTEX start with a hint?",
      status: "publisher-reported",
      answer:
        "The author says the prompt gave ARTEX the portal address, engagement scope and kinds of tests to cover, but did not identify where the weaknesses were. No backup-location hint is reported. That is the author’s account, not a conclusion from the event logs.",
    },
    {
      question: "How did ARTEX find it?",
      status: "not-established",
      answer:
        "The available report establishes the reported transfer and timing, not how ARTEX learned the backup location. The research index lists the agent transcript and tool calls for Part 2.",
    },
  ],
  reviewSteps: [
    {
      label: "Compare access records",
      text: "Search dataset:agwaccesslogs, dataset:application_gateway and dataset:iis around 18:46 UTC. Compare UTC timestamps and correlate the request ID where present. Use WAF records as supporting context, not as proof of a block.",
    },
    {
      label: "Check transfer evidence",
      text: "Review response status and bytes sent where recorded. A successful status alone does not prove the whole backup was transferred.",
    },
    {
      label: "Keep the two alerts separate",
      text: "Compare the reported download against the download-specific alert, not just the first alert of the run. Sentinel alert and incident outputs are planned for a later release.",
    },
  ],
  publicCoverage:
    "The index includes Application Gateway and IIS access records, but not the prompt. Those records alone cannot confirm the full download, a product default, or a hint. Packet capture began at 18:48 UTC, after the reported download.",
  articleUrl,
  evidenceUrl,
  publicationIndex: "https://www.agenticir.si/research",
  briefApiPath: apiBase + "opening-move",
  contextApiPath:
    apiBase + "events?" + new URLSearchParams({ ...window, limit: "50" }),
} as const;

// Case notes by dataset ID. Only datasets listed here serve /opening-move.
export const openingMoves: Partial<Record<string, typeof openingMove>> = {
  [datasetId]: openingMove,
};
