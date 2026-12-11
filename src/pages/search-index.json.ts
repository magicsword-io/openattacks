import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import { getAttacks, href, repo, roles, formatDate } from "../lib/catalog";
import { present } from "../lib/presentation";
import { actorAttacks } from "../lib/actor-profile.mjs";
import { datasets, caseStudyLabel } from "../lib/datasets/registry";

// Site pages and contributor docs. Keywords cover what people type, not just
// the page title.
const docs = [
  ["Use OpenAttacks with your LLM", "use/", "Install the skill, paste a bundle, example prompts", "skill claude cursor codex copilot gemini windsurf cline mcp agent prompts llm"],
  ["Install the openattacks skill", "use/#install", "Use with an LLM", "install skill claude code cursor codex copilot gemini cli windsurf cline roo"],
  ["Example prompts", "use/#prompts-title", "Use with an LLM", "prompts briefing executive questions"],
  ["Fields the skill expects", "use/#fields-title", "Use with an LLM", "fields schema bundle"],
  ["About OpenAttacks", "about/", "Mission, maintainers and how entries are sourced", "mission evidence people maintainers team magicsword"],
  ["Contribute a documented attack", "about/#contribute-title", "About", "contribute submit add entry pull request"],
  ["Find attacks for my stack", "stack/", "Match attacks to the tools, OS and MCP servers you run", "stack personalize tools os mcp applicability relevance"],
  ["Suggest an update or report an incident", "suggest/", "Send a correction or a new incident", "report incident suggest correction submit"],
  ["Threat actors", "actors/", "Profiles, nation and AI-role heatmap, most reported", "actors groups apt nation attribution heatmap"],
  ["AI attack tools", "tools/", "Agentic offensive frameworks and AI attack tooling", "tools aof agentic offensive framework pentest c2 malware generator"],
  ["Datasets", "datasets/", "Case studies with searchable logs", "datasets case studies logs zeek suricata network events"],
  ["Regions", "regions/", "Reported locations on a map", "map regions countries geography locations"],
  ["Attack timeline chart", "timeline/", "Entries by report year or month", "timeline chart year month trend"],
  ["Pew pew map", "pewpew/", "The lasers version of the map", "pew map lasers"],
  ["JSON API: all attacks", "api/attacks.json", "Complete catalog as JSON", "api json export download data"],
  ["CSV export", "api/attacks.csv", "Complete catalog as CSV", "csv export download spreadsheet"],
  ["JSON schema", "api/schema.json", "Field definitions for attack records", "schema fields json api"],
  ["MITRE ATLAS mapping", "api/atlas.json", "ATLAS techniques used across the catalog", "atlas mitre techniques mapping"],
  ["llms.txt", "llms.txt", "Index for language models", "llms llm txt ai crawler"],
  ["RSS feed", "rss.xml", "New entries as they land", "rss feed subscribe updates"],
] as const;
const repoDocs = [
  ["Contributing guide", "CONTRIBUTING.md", "How to add or edit an entry", "contribute contributing guide yaml schema pull request"],
  ["Incident reports", "docs/INCIDENT_REPORTS.md", "How incident reports are handled", "incident reports triage"],
  ["Simulations", "docs/SIMULATIONS.md", "Lab simulations for catalog entries", "simulation lab terminal replay"],
  ["Simulation verification", "docs/SIMULATION_VERIFICATION.md", "How simulations are checked", "simulation verification checks"],
  ["Detections setup", "SETUP-detections.md", "Detection rules and how they are built", "detections sigma rules hunting setup"],
  ["CI", "docs/CI.md", "Checks that run on pull requests", "ci github actions checks validation"],
] as const;

export const GET: APIRoute = async () => {
  const attacks = await getAttacks();
  const actors = await getCollection("actors");
  const tools = await getCollection("tools");
  const toolNames = Object.fromEntries(
    tools.map((tool) => [tool.id, tool.data.name]),
  );
  const entries = [
    ...attacks.map((attack) => {
      const display = present(attack);
      return {
        type: "attack",
        title: display.title,
        sub: `${formatDate(attack.date_reported)} · ${roles[attack.ai_role]?.short || attack.ai_role}`,
        url: href(`attacks/${attack.id}/`),
        date: attack.date_reported,
        alt: [
          attack.id,
          attack.name,
          ...(attack.attribution?.actors || []).flatMap((actor) => [
            actor.name,
            ...(actor.aliases || []),
          ]),
          ...(attack.frameworks || []).map((id) => toolNames[id] || id),
        ],
        text: [
          display.summary,
          attack.attribution?.nation,
          attack.org,
          ...attack.ai_tooling_and_models,
          ...(attack.tags || []),
        ].join(" "),
      };
    }),
    ...actors.map((actor) => {
      const count = actorAttacks(
        { id: actor.id, ...actor.data },
        attacks,
      ).length;
      return {
        type: "actor",
        title: actor.data.name,
        sub: [
          actor.data.nation,
          `${count} ${count === 1 ? "attack" : "attacks"}`,
        ]
          .filter(Boolean)
          .join(" · "),
        url: href(`actors/${actor.id}/`),
        alt: [actor.id, ...(actor.data.aliases || [])],
        text: actor.data.description || "",
      };
    }),
    ...tools.map((tool) => ({
      type: "tool",
      title: tool.data.name,
      sub: "AI attack tool",
      url: href(`tools/${tool.id}/`),
      alt: [tool.id, tool.data.type.replace(/-/g, " ")],
      text: tool.data.description,
    })),
    ...datasets.flatMap((dataset) => [
      {
        type: "dataset",
        title: dataset.name,
        sub: `${caseStudyLabel(dataset)} · ${dataset.summary}`,
        url: href(`datasets/${dataset.id}/`),
        alt: [
          dataset.id,
          dataset.shortName,
          dataset.datasetId,
          ...dataset.tools.map((id) => toolNames[id] || id),
        ],
        text: dataset.description,
      },
      {
        type: "dataset",
        title: `${dataset.shortName} case study`,
        sub: `${caseStudyLabel(dataset)} · Search the logs`,
        url: href(`datasets/${dataset.id}/case/`),
        alt: [dataset.id, "case study logs zeek suricata network events search"],
        text: "",
      },
    ]),
    ...docs.map(([title, path, sub, keywords]) => ({
      type: "doc",
      title,
      sub,
      url: href(path),
      alt: [keywords],
      text: "",
    })),
    ...repoDocs.map(([title, path, sub, keywords]) => ({
      type: "doc",
      title,
      sub: `${sub} · GitHub`,
      url: `${repo}/blob/main/${path}`,
      external: true,
      alt: [keywords],
      text: "",
    })),
  ];
  return new Response(JSON.stringify(entries), {
    headers: { "Content-Type": "application/json; charset=utf-8" },
  });
};
