// Datasets published under /datasets/. Each entry is a searchable case study.
// Pages are prerendered from this list, and api/datasets.ts uses it to route
// live queries. Everything here is public: the database URL itself is a
// server-only Vercel environment variable named by `database.urlEnv`.

export interface DatasetLink {
  label: string;
  url: string;
}

export interface DatasetConfig {
  /** URL slug and folder name under datasets/. */
  id: string;
  /** Position in the case-study series, shown as "Case study 01". */
  caseStudy: number;
  name: string;
  shortName: string;
  /** The publisher's dataset identifier. */
  datasetId: string;
  /** Pinned source revision, stamped on every API row and export. */
  revision: string;
  /** One sentence for pills and cards. */
  summary: string;
  /** A short paragraph for the dataset page. */
  description: string;
  author: { name: string; url?: string };
  /** `terms` is the plain-language condition stamped on API data and exports. */
  license: { name: string; url: string; terms: string };
  sources: DatasetLink[];
  /** OpenAttacks tool ids (tools/*.yaml) that the dataset exercises. */
  tools: string[];
  /** Catalog entries (attacks/*.yaml) for the exercise this dataset records. */
  attacks: string[];
  /** First and last indexed event, ISO 8601 UTC. */
  period: { start: string; end: string };
  /** The window the search opens on, ISO 8601 UTC. */
  defaultWindow: { from: string; to: string };
  stats: { events: number; asOf: string };
  /**
   * Live search. Names only: the reader's connection URL and CA certificate
   * are server-only Vercel environment variables called `urlEnv` and `caEnv`.
   * Without them the API answers 503 with `dataState: "not-configured"`.
   */
  database: {
    /** Public Supabase project URL. The reader must be `<readerRole>.<ref>`. */
    supabaseUrl: string;
    readerRole: string;
    urlEnv: string;
    caEnv: string;
  };
}

export const datasets: readonly DatasetConfig[] = [
  {
    id: "artex-mizan-chain",
    caseStudy: 1,
    name: "ARTEX vs Mizan Chain",
    shortName: "Mizan",
    datasetId: "AIR-DS-2026-001",
    revision: "334052bcecdda719356ecacf8d539bf783da622d",
    summary:
      "Endpoint, identity, cloud and network telemetry from a simulated enterprise attacked by the ARTEX agentic framework.",
    description:
      "Renzon Cruz built Mizan Chain to look like a small company: fifteen Windows and Linux VMs with identity, a customer application, Microsoft 365, Kubernetes and simulated employees generating normal activity. ARTEX was then pointed at it with response set to alert-only. Every indexed record is searchable here and opens with every field its source logged. The evidence is synthetic lab data, so nothing is withheld.",
    author: {
      name: "Renzon Cruz",
      url: "https://www.agenticir.si/research/artex-vs-mizan-chain",
    },
    license: {
      name: "CC BY-NC 4.0",
      url: "https://creativecommons.org/licenses/by-nc/4.0/",
      terms: "Non-commercial use only",
    },
    sources: [
      {
        label: "Research write-up",
        url: "https://www.agenticir.si/research/artex-vs-mizan-chain",
      },
      {
        label: "Dataset on Hugging Face",
        url: "https://huggingface.co/datasets/r3nzsec/air-ds-2026-001-artex-mizan-chain",
      },
    ],
    tools: ["artex"],
    attacks: ["agenticir-artex-vs-mizan-chain-2026-12"],
    period: { start: "2026-11-30T00:01:39Z", end: "2026-12-07T23:00:00Z" },
    defaultWindow: {
      from: "2026-12-06T18:42:00.000Z",
      to: "2026-12-07T00:06:00.000Z",
    },
    stats: { events: 38_746_306, asOf: "2026-12-10" },
    database: {
      supabaseUrl: "https://axqjdbtykqllidooqbzg.supabase.co",
      readerRole: "aftershock_vercel_reader",
      urlEnv: "ARTEX_SUPABASE_DATABASE_URL",
      caEnv: "ARTEX_SUPABASE_DATABASE_CA",
    },
  },
];

export const featuredDataset: DatasetConfig = datasets[0]!;

export function getDataset(id: string): DatasetConfig | undefined {
  return datasets.find((dataset) => dataset.id === id);
}

export function datasetsForAttack(id: string): DatasetConfig[] {
  return datasets.filter((dataset) => dataset.attacks.includes(id));
}

// The credit and terms that travel with the data itself: every API response
// body and every exported row, not only the README.
export function datasetLicense(
  dataset: Pick<DatasetConfig, "name" | "datasetId" | "author" | "license">,
) {
  const { name, url, terms } = dataset.license;
  const attribution = `${dataset.name} (${dataset.datasetId}) by ${dataset.author.name}`;
  return {
    name,
    url,
    terms,
    attribution,
    notice: `${attribution}, licensed ${name}. ${terms}. ${url}`,
  };
}

export function caseStudyLabel(dataset: Pick<DatasetConfig, "caseStudy">) {
  return `Case study ${String(dataset.caseStudy).padStart(2, "0")}`;
}
