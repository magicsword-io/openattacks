import { openingMoveMilestones } from "./opening-move.ts";

const datasetUrl =
  "https://huggingface.co/datasets/r3nzsec/air-ds-2026-001-artex-mizan-chain";
const labReport = "https://www.agenticir.si/research/artex-vs-mizan-chain";

export const correlationCoverage = {
  aggregateMeaning:
    "Nearby lab rows are context only. Neither a timestamp nor a shared framework identifies the actor behind an event.",
} as const;

export type LabMilestone = Readonly<{
  id: string;
  label: string;
  at: string;
  precision: "second" | "minute" | "approximate";
  provenance: "publisher-reported";
  sourceUrl: string;
}>;

export const labMilestones: readonly LabMilestone[] = [
  {
    id: "prompt",
    label: "Simulation started",
    at: "2026-12-06T18:42:00Z",
    precision: "minute",
    provenance: "publisher-reported",
    sourceUrl: datasetUrl,
  },
  ...openingMoveMilestones.slice(0, 3).map(({ id, label, at, precision }) => ({
    id,
    label,
    at,
    precision,
    provenance: "publisher-reported" as const,
    sourceUrl: labReport,
  })),
  {
    id: "main-task",
    label: "Main simulation task began",
    at: "2026-12-06T18:55:00Z",
    precision: "minute",
    provenance: "publisher-reported",
    sourceUrl: labReport,
  },
  {
    id: "reported-directory-admin",
    label: "Directory-admin milestone reported",
    at: "2026-12-06T20:33:01Z",
    precision: "approximate",
    provenance: "publisher-reported",
    sourceUrl: labReport,
  },
  {
    id: "reported-tenant-admin",
    label: "Tenant-admin milestone reported",
    at: "2026-12-06T23:00:01Z",
    precision: "approximate",
    provenance: "publisher-reported",
    sourceUrl: labReport,
  },
  {
    id: "last-observed-action",
    label: "Last recorded simulation action",
    at: "2026-12-07T00:05:03Z",
    precision: "second",
    provenance: "publisher-reported",
    sourceUrl: datasetUrl,
  },
];

export type RelatedCampaign = Readonly<{
  id: string;
  title: string;
  kind: "campaign" | "research" | "advisory";
}>;

// Selected catalog entries on the same framework, not a complete incident
// list. CaseContext reads each entry's report date, confidence, ATLAS
// techniques and sources from the catalog.
export const relatedCampaigns: readonly RelatedCampaign[] = [
  {
    id: "fbi-psa-super-intelligence-agentic-attacks-2026-12",
    title:
      "FBI advisory on agentic attacks against public and private organizations",
    kind: "advisory",
  },
  {
    id: "sophos-ctu-artex-financial-campaign-2026-11",
    title:
      "Sophos reports ARTEX activity targeting financial and digital-asset firms",
    kind: "campaign",
  },
  {
    id: "microsoft-artex-nation-state-criminal-adoption-2026-11",
    title: "Microsoft reports ARTEX adoption across threat groups",
    kind: "research",
  },
  {
    id: "storm-0940-used-artex-agentic-ai-2026-10",
    title:
      "Microsoft reports Storm-0940 use of ARTEX in a supply-chain campaign",
    kind: "campaign",
  },
];
