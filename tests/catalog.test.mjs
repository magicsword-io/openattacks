import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { parse } from "yaml";
import { entryErrors, toolErrors } from "../src/lib/schema.mjs";
import {
  canonicalAttributionCountry,
  changedEntryAttributionIssues,
  primaryCategory,
  resolvePublishers,
  sourceTier,
} from "../src/lib/attribution.mjs";
import {
  chartValue,
  monthLabel,
  monthRange,
  showYearLabel,
  yearKeys,
} from "../src/lib/timeline-chart.mjs";
import Ajv2020 from "ajv/dist/2020.js";
import addFormats from "ajv-formats";
import { readStageMappings } from "../scripts/build-detections.mjs";
import { readAnnotations } from "../src/lib/annotations.mjs";

const files = readdirSync(new URL("../attacks/", import.meta.url)).filter(
  (name) => name.endsWith(".yaml"),
);
const seeds = files.map((file) =>
  parse(readFileSync(new URL(`../attacks/${file}`, import.meta.url), "utf8")),
);
// attack_flow is optional; flow tests need an entry with a curated flow.
const sample = seeds.find((entry) => entry.attack_flow);
// Node IDs of the summary flow generated for an entry without attack_flow
// (src/lib/attack-flow.ts), matching scripts/build-detections.mjs.
const flowNodeIds = (attack) =>
  attack.attack_flow
    ? attack.attack_flow.nodes.map((n) => n.id)
    : ["entry", "activity", "ai"];
test("all catalog entries validate and IDs are unique", () => {
  assert.ok(seeds.length > 0);
  files.forEach((filename, index) =>
    assert.deepEqual(entryErrors(seeds[index], filename), []),
  );
  assert.equal(new Set(seeds.map((entry) => entry.id)).size, seeds.length);
});
test("framework ids must match a tool page; tool pages derive their attacks", () => {
  assert.match(
    entryErrors(
      { ...sample, frameworks: ["not-a-real-tool"] },
      `${sample.id}.yaml`,
    ).join("\n"),
    /unknown tool id not-a-real-tool/,
  );
  const tools = readdirSync(new URL("../tools/", import.meta.url))
    .filter((name) => name.endsWith(".yaml"))
    .map((name) => [
      name,
      parse(readFileSync(new URL(`../tools/${name}`, import.meta.url), "utf8")),
    ]);
  for (const [name, tool] of tools)
    assert.deepEqual(toolErrors(tool, name), []);
  // A hand-maintained reverse list conflicted on every batch PR; it must not come back.
  const [name, tool] = tools[0];
  assert.match(
    toolErrors({ ...tool, linked_attacks: [seeds[0].id] }, name).join("\n"),
    /linked_attacks: remove this field/,
  );
});
test("unknown fields and invalid enums fail with field-level errors", () => {
  assert.match(
    entryErrors({ ...sample, typo: true }, `${sample.id}.yaml`).join("\n"),
    /additional properties.*typo/,
  );
  assert.match(
    entryErrors({ ...sample, ai_role: "invented" }, `${sample.id}.yaml`).join(
      "\n",
    ),
    /ai_role/,
  );
  assert.match(
    entryErrors({ ...sample, confidence: "certain" }, `${sample.id}.yaml`).join(
      "\n",
    ),
    /confidence/,
  );
  assert.match(
    entryErrors(
      {
        ...sample,
        attribution: { ...sample.attribution, nation: "Mars" },
      },
      `${sample.id}.yaml`,
    ).join("\n"),
    /nation/,
  );
  assert.match(
    entryErrors(
      {
        ...sample,
        attribution: { ...sample.attribution, actor_id: "not-a-real-actor" },
      },
      `${sample.id}.yaml`,
    ).join("\n"),
    /unknown actor id not-a-real-actor/,
  );
  assert.match(
    entryErrors(
      {
        ...sample,
        linked_actors: ["not-a-real-actor"],
      },
      `${sample.id}.yaml`,
    ).join("\n"),
    /unknown actor id not-a-real-actor/,
  );
  assert.match(
    entryErrors(
      {
        ...sample,
        attribution: {
          ...sample.attribution,
          actors: [{ name: "Example", id: "not-a-real-actor" }],
        },
      },
      `${sample.id}.yaml`,
    ).join("\n"),
    /unknown actor id not-a-real-actor/,
  );
  assert.equal(
    entryErrors(
      {
        ...sample,
        attribution: {
          ...sample.attribution,
          actors: [{ name: "Unnamed example" }],
        },
      },
      `${sample.id}.yaml`,
    ).some((error) => /unknown actor id/.test(error)),
    false,
  );
  assert.match(
    entryErrors(
      {
        ...sample,
        attribution: { ...sample.attribution, country: "DPRK" },
      },
      `${sample.id}.yaml`,
    ).join("\n"),
    /not a canonical country/,
  );
  assert.equal(
    entryErrors(
      {
        ...sample,
        attribution: { ...sample.attribution, country: "North Korea" },
      },
      `${sample.id}.yaml`,
    ).some((error) => error.includes("/attribution/country")),
    false,
  );
  assert.match(
    entryErrors(
      { ...sample, org: "Totally Unknown Labs XYZ" },
      `${sample.id}.yaml`,
    ).join("\n"),
    /publishers\.json/,
  );
});
test("publisher resolution prefers the longer name and the first attributed_by", () => {
  assert.deepEqual(
    resolvePublishers("Palo Alto Networks Unit 42").map((item) => item.name),
    ["Unit 42"],
  );
  assert.deepEqual(
    resolvePublishers("Microsoft Threat Intelligence").map((item) => ({
      name: item.name,
      tier: item.tier,
    })),
    [{ name: "Microsoft Threat Intelligence", tier: 2 }],
  );
  assert.deepEqual(
    resolvePublishers("CISA / NSA / FBI").map((item) => item.name),
    ["CISA", "NSA", "FBI"],
  );
  assert.equal(
    sourceTier({
      org: "The Hacker News",
      attribution: { attributed_by: "CISA; The Hacker News" },
    }).tier,
    1,
  );
  assert.equal(
    resolvePublishers("Swarmchasers (independent researchers)").some(
      (item) => item.name === "Independent",
    ),
    false,
  );
  assert.equal(canonicalAttributionCountry("DPRK").country, "North Korea");
  assert.equal(canonicalAttributionCountry("Global").country, null);
  for (const entry of seeds) {
    assert.ok(entry.attribution?.nation, `${entry.id} nation`);
    assert.equal(
      changedEntryAttributionIssues(entry).length,
      0,
      entry.id,
    );
  }
});
test("dot chart months keep gaps and category color follows tag order", () => {
  assert.deepEqual(monthRange(["2024-11", "2024-01", "2024-01"]), [
    "2024-01",
    "2024-02",
    "2024-03",
    "2024-04",
    "2024-05",
    "2024-06",
    "2024-07",
    "2024-08",
    "2024-09",
    "2024-10",
    "2024-11",
  ]);
  assert.equal(monthLabel("2024-10"), "Oct");
  assert.equal(showYearLabel("2024-10", 0), true);
  assert.equal(showYearLabel("2024-10", 3), false);
  assert.equal(showYearLabel("2025-01", 4), true);
  assert.deepEqual(yearKeys(["2024-11-02", "2024-01-01", "2023-08-09"]), [
    "2023",
    "2024",
  ]);
  assert.equal(
    primaryCategory(["notion-import", "recon-osint", "agentic-operations"]),
    "agentic-operations",
  );
  assert.equal(primaryCategory(["notion-import"]), null);
  assert.equal(primaryCategory(undefined), null);
  assert.equal(
    chartValue({ attribution: {}, ai_role: "other", tags: [] }, "nation"),
    "Unattributed",
  );
  assert.equal(
    chartValue({ tags: ["notion-import", "mcp"], ai_role: "other" }, "category"),
    "mcp",
  );
  assert.equal(chartValue({ tags: [], ai_role: "other" }, "category"), "none");
  assert.equal(chartValue({ org: "unknown", ai_role: "other" }, "tier"), "none");
  const keys = seeds.map((entry) => entry.date_reported.slice(0, 7));
  const range = monthRange(keys);
  const unique = [...new Set(keys)].sort();
  assert.equal(range[0], unique[0]);
  assert.equal(range.at(-1), unique.at(-1));
  assert.ok(range.length > unique.length);
  assert.ok(range.some((month) => !unique.includes(month)));
});
test("source URLs, missing sources, filename mismatch and dates are rejected", () => {
  assert.ok(
    entryErrors(
      { ...sample, sources: [{ url: "not-a-url" }] },
      `${sample.id}.yaml`,
    ).length,
  );
  assert.ok(
    entryErrors({ ...sample, sources: [] }, `${sample.id}.yaml`).length,
  );
  assert.ok(entryErrors(sample, "wrong.yaml").length);
  assert.ok(
    entryErrors({ ...sample, date_reported: "yesterday" }, `${sample.id}.yaml`)
      .length,
  );
  assert.ok(
    entryErrors({ ...sample, date_reported: "2026-02-31" }, `${sample.id}.yaml`)
      .length,
  );
  assert.ok(
    entryErrors({ ...sample, last_reviewed: "2026-02-31" }, `${sample.id}.yaml`)
      .length,
  );
  assert.equal(
    entryErrors({ ...sample, date_reported: "2026-10" }, `${sample.id}.yaml`)
      .length,
    0,
  );
});
test("built JSON exactly matches public YAML content and excludes internal tracking", () => {
  const output = JSON.parse(
    readFileSync(new URL("../dist/api/attacks.json", import.meta.url), "utf8"),
  );
  assert.equal(output.length, seeds.length);
  for (const seed of seeds) {
    const { typefully, ...expected } = seed;
    assert.deepEqual(
      output.find((entry) => entry.id === seed.id),
      expected,
    );
  }
  assert.ok(!JSON.stringify(output).includes('"typefully"'));
  assert.ok(!JSON.stringify(output).includes("typefully.com"));
  assert.ok(!JSON.stringify(output).includes('"not_yet_covered"'));
});

test("browse annotations preserve raw evidence and use valid, consistent categories", () => {
  const annotations = readAnnotations("presentation");
  const index = JSON.parse(
    readFileSync(new URL("../dist/api/catalog.json", import.meta.url), "utf8"),
  );
  assert.equal(index.entries.length, seeds.length);
  assert.ok(!("concept" in index.evidence_types));
  assert.equal(
    new Set(index.entries.map((entry) => entry.id)).size,
    seeds.length,
  );
  for (const id of Object.keys(annotations))
    assert.ok(
      seeds.some((entry) => entry.id === id),
      `Stale browse annotation: ${id}`,
    );
  for (const entry of seeds) {
    const display = index.entries.find((item) => item.id === entry.id);
    assert.ok(display, entry.id);
    assert.equal(display.reported, entry.date_reported);
    assert.equal(display.qualification, entry.borderline_note || null);
    assert.deepEqual(
      display.source_urls,
      entry.sources.map((source) => source.url),
    );
    assert.ok(
      index.evidence_types[display.evidence],
      `${entry.id}: unknown evidence class`,
    );
    assert.ok(display.environments.length > 0);
    assert.ok(display.environments.every((id) => index.environments[id]));
    assert.equal(
      new Set(display.environments).size,
      display.environments.length,
    );
    if (display.environments.includes("unspecified"))
      assert.deepEqual(display.environments, ["unspecified"]);
    assert.ok(display.title.trim() && display.summary.trim());
    assert.ok(display.summary.length <= 210);
    if (annotations[entry.id]) {
      for (const field of ["title", "summary", "environments", "evidence"])
        assert.deepEqual(display[field], annotations[entry.id][field]);
    } else {
      assert.equal(display.title, entry.name);
      assert.equal(
        display.evidence,
        entry.borderline ? "qualified" : "unclassified",
      );
      assert.deepEqual(display.environments, ["unspecified"]);
    }
  }
  const get = (id) => index.entries.find((entry) => entry.id === id);
  assert.equal(get("ghostaction-ai-creds-2026-10").evidence, "campaign");
  assert.ok(get("ghostaction-ai-creds-2026-10").qualification);
  assert.equal(get("cl-unk-1211-unit42-2026-10").evidence, "campaign");
  assert.equal(get("morris-ii-ai-worm-poc-2024-03").evidence, "research");
  assert.equal(get("wormgpt-underground-2023").evidence, "claim");
  const guide = readFileSync(
    new URL("../dist/llms.txt", import.meta.url),
    "utf8",
  );
  assert.ok(guide.includes("/api/catalog.json"));
});
test("robots.txt allows crawlers and the sitemap lists canonical pages", () => {
  const robots = readFileSync(
    new URL("../dist/robots.txt", import.meta.url),
    "utf8",
  );
  for (const agent of [
    "*",
    "GPTBot",
    "OAI-SearchBot",
    "ChatGPT-User",
    "ClaudeBot",
    "Claude-User",
    "PerplexityBot",
    "Google-Extended",
    "Applebot-Extended",
    "CCBot",
  ]) {
    assert.match(
      robots,
      new RegExp(`^User-agent: ${agent.replaceAll("*", "\\*")}$`, "m"),
    );
  }
  assert.match(robots, /^Allow: \/$/m);
  assert.match(robots, /^Disallow: \/404$/m);
  assert.match(
    robots,
    /^Sitemap: https:\/\/openattacks\.ai\/sitemap-index\.xml$/m,
  );
  for (const url of [
    "https://openattacks.ai/llms.txt",
    "https://openattacks.ai/llms-full.txt",
    "https://openattacks.ai/skills/openattacks/SKILL.md",
  ]) {
    assert.match(robots, new RegExp(`^# ${url.replaceAll(".", "\\.")}$`, "m"));
  }
  assert.equal(
    readFileSync(
      new URL("../dist/skills/openattacks/SKILL.md", import.meta.url),
      "utf8",
    ),
    readFileSync(
      new URL("../skills/openattacks/SKILL.md", import.meta.url),
      "utf8",
    ),
  );
  const sitemap = readFileSync(
    new URL("../dist/sitemap-0.xml", import.meta.url),
    "utf8",
  );
  const locs = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(
    (match) => match[1],
  );
  assert.ok(locs.length > seeds.length);
  for (const loc of locs) {
    assert.ok(loc.startsWith("https://openattacks.ai/"), loc);
    assert.ok(loc.endsWith("/"), loc);
    assert.ok(!loc.includes("/404"), loc);
    assert.ok(!loc.endsWith("/catalog/"), loc);
  }
  assert.ok(locs.includes("https://openattacks.ai/"));
  assert.ok(locs.includes("https://openattacks.ai/about/"));
  assert.ok(locs.some((loc) => loc.includes("/attacks/")));
  const sitemapIndex = readFileSync(
    new URL("../dist/sitemap-index.xml", import.meta.url),
    "utf8",
  );
  assert.match(
    sitemapIndex,
    /<loc>https:\/\/openattacks\.ai\/sitemap-0\.xml<\/loc>/,
  );
  assert.equal(sitemap.includes("www.openattacks.ai"), false);
  assert.equal(sitemapIndex.includes("www.openattacks.ai"), false);
  for (const [file, canonical] of [
    ["index.html", "https://openattacks.ai/"],
    ["about/index.html", "https://openattacks.ai/about/"],
  ]) {
    const html = readFileSync(
      new URL(`../dist/${file}`, import.meta.url),
      "utf8",
    );
    const href = canonical.replaceAll(".", "\\.");
    assert.match(html, new RegExp(`rel="canonical"[^>]*href="${href}"`));
    assert.match(html, new RegExp(`property="og:url"[^>]*content="${href}"`));
    assert.equal(html.includes("www.openattacks.ai"), false, file);
  }
});

test("homepage publishes Organization and WebSite JSON-LD", () => {
  const home = readFileSync(
    new URL("../dist/index.html", import.meta.url),
    "utf8",
  );
  const blocks = [
    ...home.matchAll(
      /<script type="application\/ld\+json">([\s\S]*?)<\/script>/g,
    ),
  ];
  assert.equal(blocks.length, 1);
  const data = JSON.parse(blocks[0][1]);
  const meta = home.match(/<meta name="description" content="([^"]*)"/);
  assert.ok(meta);
  const description =
    "Explore AI attacks observed in the wild or documented in public reporting. Sourced cases and demonstrated vulnerabilities; no conceptual or hypothetical entries.";
  assert.equal(meta[1], description);
  assert.deepEqual(data, {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": "https://openattacks.ai/#organization",
        name: "OpenAttacks",
        url: "https://openattacks.ai/",
        sameAs: ["https://github.com/magicsword-io/openattacks"],
      },
      {
        "@type": "WebSite",
        "@id": "https://openattacks.ai/#website",
        name: "OpenAttacks",
        url: "https://openattacks.ai/",
        description,
        publisher: { "@id": "https://openattacks.ai/#organization" },
      },
    ],
  });
  assert.equal(JSON.stringify(data).includes("SearchAction"), false);
  for (const file of [
    "about/index.html",
    "catalog/index.html",
    "attacks/cairn-norforge-2026-10/index.html",
  ]) {
    const html = readFileSync(
      new URL(`../dist/${file}`, import.meta.url),
      "utf8",
    );
    assert.equal(html.includes("application/ld+json"), false, file);
  }
});

test("build includes one page per entry, CSV and sitemap", () => {
  assert.equal(
    readdirSync(new URL("../dist/attacks/", import.meta.url)).length,
    seeds.length,
  );
  const csv = readFileSync(
    new URL("../dist/api/attacks.csv", import.meta.url),
    "utf8",
  );
  assert.ok(csv.startsWith("id,name,date_reported,"));
  assert.ok(csv.includes("cairn-norforge-2026-10"));
  assert.ok(!csv.includes("typefully"));
  assert.ok(
    readFileSync(
      new URL("../dist/sitemap-index.xml", import.meta.url),
      "utf8",
    ).includes("sitemap"),
  );
});

test("AI discovery, full context and per-entry exports include every YAML record", () => {
  const guide = readFileSync(
    new URL("../dist/llms.txt", import.meta.url),
    "utf8",
  );
  const full = readFileSync(
    new URL("../dist/llms-full.txt", import.meta.url),
    "utf8",
  );
  assert.ok(guide.includes(`${seeds.length} reported`));
  assert.ok(full.includes(`${seeds.length} entries`));
  for (const entry of seeds) {
    assert.ok(
      guide.includes(`/llms/attacks/${entry.id}.md`),
      `Missing guide link for ${entry.id}`,
    );
    assert.ok(
      full.includes(`- ID: ${entry.id}`),
      `Missing context for ${entry.id}`,
    );
    const single = JSON.parse(
      readFileSync(
        new URL(`../dist/api/attacks/${entry.id}.json`, import.meta.url),
        "utf8",
      ),
    );
    const { typefully, ...expected } = entry;
    assert.deepEqual(single, expected);
    const markdown = readFileSync(
      new URL(`../dist/api/attacks/${entry.id}.md`, import.meta.url),
      "utf8",
    );
    for (const source of entry.sources)
      assert.ok(markdown.includes(source.url));
    for (const node of entry.attack_flow?.nodes || [])
      assert.ok(markdown.includes(node.id));
  }
  assert.ok(!guide.includes("typefully.com"));
  assert.ok(!full.includes("typefully.com"));
  const publicSchema = JSON.parse(
    readFileSync(new URL("../dist/api/schema.json", import.meta.url), "utf8"),
  );
  assert.ok(!publicSchema.properties.typefully);
  assert.ok(publicSchema.properties.attack_flow);
  const externalValidator = new Ajv2020({ strict: true });
  addFormats(externalValidator);
  const validate = externalValidator.compile(publicSchema);
  for (const entry of seeds)
    assert.ok(validate(entry), JSON.stringify(validate.errors));
});

test("flow validation rejects dangling edges, duplicate nodes and unlisted evidence", () => {
  const entry = structuredClone(sample);
  entry.attack_flow.edges[0].target = "missing-node";
  assert.match(
    entryErrors(entry, `${entry.id}.yaml`).join("\n"),
    /unknown source or target/,
  );
  entry.attack_flow.edges[0].target = entry.attack_flow.nodes[1].id;
  entry.attack_flow.nodes[1].id = entry.attack_flow.nodes[0].id;
  assert.match(
    entryErrors(entry, `${entry.id}.yaml`).join("\n"),
    /IDs must be unique/,
  );
  entry.attack_flow.nodes[0].source_urls = [
    "https://example.org/unlisted-evidence",
  ];
  assert.match(
    entryErrors(entry, `${entry.id}.yaml`).join("\n"),
    /sources must appear/,
  );
});

test("geography excludes actor and infrastructure labels; ATLAS mappings use official IDs", () => {
  assert.deepEqual(
    seeds.find((entry) => entry.id === "crowdstrike-artex-sk-finance-2026-10")
      .regions,
    ["South Korea"],
  );
  assert.deepEqual(
    seeds.find((entry) => entry.id === "arup-deepfake-video-fraud-2024-01")
      .regions,
    ["Hong Kong"],
  );
  assert.deepEqual(
    seeds.find((entry) => entry.id === "anyrun-fake-ai-tools-2026-10").regions,
    ["Multiple regions"],
  );
  assert.ok(
    entryErrors(
      { ...sample, regions: ["China-speaking actor"] },
      `${sample.id}.yaml`,
    ).length,
  );
  const atlas = JSON.parse(
    readFileSync(
      new URL("../src/data/atlas-techniques.json", import.meta.url),
      "utf8",
    ),
  );
  for (const entry of seeds)
    for (const mapping of entry.atlas_techniques || [])
      assert.ok(atlas.techniques[mapping.id], mapping.id);
});

test("stage defense annotations resolve to real attacks and nodes; exports preserve evidence and scope", () => {
  const annotations = readStageMappings();
  const packs = JSON.parse(
    readFileSync(new URL("../dist/api/defenses.json", import.meta.url), "utf8"),
  );
  assert.equal(packs.schema_version, 2);
  assert.equal(Object.hasOwn(packs, "detection_mcp"), false);
  assert.equal(Object.hasOwn(packs, "integration"), false);
  assert.equal(packs.entries.length, seeds.length);
  for (const [id, stages] of Object.entries(annotations)) {
    const attack = seeds.find((a) => a.id === id);
    assert.ok(attack, `Stale attack annotation: ${id}`);
    for (const nodeId of Object.keys(stages))
      assert.ok(
        flowNodeIds(attack).includes(nodeId),
        `${id}: stale stage ${nodeId}`,
      );
  }
  for (const attack of seeds) {
    const pack = packs.entries.find((p) => p.attack_id === attack.id);
    const single = JSON.parse(
      readFileSync(
        new URL(`../dist/api/defenses/${attack.id}.json`, import.meta.url),
        "utf8",
      ),
    );
    assert.deepEqual(single.stages, pack.stages);
    if (attack.attack_flow)
      assert.deepEqual(single.attack_flow, attack.attack_flow);
    assert.ok(single.attack_flow.nodes.length > 0);
    assert.deepEqual(
      pack.stages.map((s) => s.node_id),
      single.attack_flow.nodes.map((n) => n.id),
    );
    for (const stage of pack.stages) {
      const node = single.attack_flow.nodes.find((n) => n.id === stage.node_id);
      assert.deepEqual(stage.evidence, node.source_urls);
      assert.ok(
        stage.evidence.every((url) =>
          attack.sources.some((source) => source.url === url),
        ),
      );
      if (stage.validation === "not_assessed")
        assert.equal(stage.reviewed, null);
      assert.equal(Object.hasOwn(stage, "mcp_prompt"), false);
      assert.equal(Object.hasOwn(stage, "mcp_searches"), false);
      if (stage.control) {
        assert.match(stage.control.scope, /Windows/);
        assert.match(stage.control.limitation, /not tested incident coverage/);
        assert.match(stage.control.limitation, /enforcement/);
        assert.equal(new URL(stage.control.url).hostname, "www.magicsword.io");
      }
      if (stage.queries) {
        assert.equal(stage.validation, "draft");
        const rule = parse(stage.queries.sigma);
        assert.equal(rule.status, "experimental");
        assert.ok(rule.logsource);
        assert.ok(
          Object.keys(rule.detection).some((key) => key !== "condition"),
        );
        assert.equal(typeof rule.detection.condition, "string");
        assert.ok(rule.detection.condition.length);
        assert.ok(stage.queries.kql.length && stage.queries.spl.length);
      } else
        assert.ok(
          ["not_assessed", "not_applicable"].includes(stage.validation),
        );
    }
  }
  const arup = packs.entries.find(
    (p) => p.attack_id === "arup-deepfake-video-fraud-2024-01",
  );
  assert.ok(arup.stages.every((s) => !s.control));
  const marketing = packs.entries.find(
    (p) => p.attack_id === "wormgpt-underground-2023",
  );
  assert.ok(
    marketing.stages.every(
      (s) => !s.queries && s.validation === "not_applicable",
    ),
  );
  const cairn = packs.entries.find(
    (p) => p.attack_id === "cairn-norforge-2026-10",
  );
  assert.equal(cairn.stages[0].validation, "not_assessed");
  assert.equal(cairn.stages[1].visibility, "Provider / operator records");
  const full = readFileSync(
    new URL("../dist/llms-full.txt", import.meta.url),
    "utf8",
  );
  assert.match(full, /## Prevention/);
  assert.match(full, /## Detections/);
  assert.match(
    readFileSync(
      new URL("../dist/api/attacks/cairn-norforge-2026-10.md", import.meta.url),
      "utf8",
    ),
    /Stage defense and hunting recommendations/,
  );
});

test("script execution starters match encoded execution and exclude unrelated benign processes", () => {
  const packs = JSON.parse(
    readFileSync(new URL("../dist/api/defenses.json", import.meta.url), "utf8"),
  );
  const stage = packs.entries
    .find((p) => p.attack_id === "opencode-mcp-oauth-rce-2026-10")
    .stages.find((s) => s.node_id === "step-3");
  const { selection } = parse(stage.queries.sigma).detection;
  const matches = (event) =>
    Object.entries(selection).every(([field, values]) => {
      const [key, op] = field.split("|");
      return values.some((v) =>
        op === "endswith"
          ? (event[key] || "").toLowerCase().endsWith(v.toLowerCase())
          : (event[key] || "").toLowerCase().includes(v.toLowerCase()),
      );
    });
  assert.ok(
    matches({
      Image: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      CommandLine: "powershell.exe -EncodedCommand harmless-fixture",
    }),
  );
  assert.ok(
    !matches({
      Image: "C:\\Windows\\System32\\notepad.exe",
      CommandLine: "notepad readme.txt",
    }),
  );
  assert.ok(
    !matches({
      Image: "C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe",
      CommandLine: "powershell.exe Get-Date",
    }),
  );
  const bedrock = packs.entries
    .find((p) => p.attack_id === "datadog-bedrock-key-testing-2025")
    .stages.find((s) => s.profile === "bedrock");
  assert.deepEqual(parse(bedrock.queries.sigma).detection.selection.eventName, [
    "ListFoundationModels",
    "GetFoundationModel",
  ]);
  assert.match(bedrock.limitation, /Do not assume default CloudTrail/);
});

test("RSS feed lists every entry with a permalink and is well-formed", () => {
  const feed = readFileSync(
    new URL("../dist/rss.xml", import.meta.url),
    "utf8",
  );
  assert.ok(feed.startsWith('<?xml version="1.0" encoding="UTF-8"?>'));
  assert.ok(feed.includes('<rss version="2.0"'));
  assert.ok(feed.includes('rel="self" type="application/rss+xml"'));
  // The channel link follows SITE_URL / BASE_PATH, so permalinks are checked
  // against it rather than a hard-coded production domain.
  const home = feed.match(
    /<channel>\s*<title>[^<]*<\/title>\s*<link>([^<]+)<\/link>/,
  )[1];
  const items = feed.match(/<item>[\s\S]*?<\/item>/g) || [];
  assert.equal(items.length, seeds.length);
  for (const entry of seeds)
    assert.ok(
      feed.includes(
        `<guid isPermaLink="true">${new URL(`attacks/${entry.id}/`, home).href}</guid>`,
      ),
      `Missing feed item for ${entry.id}`,
    );
  for (const item of items) {
    assert.match(
      item,
      /<pubDate>\w{3}, \d{2} \w{3} \d{4} 12:00:00 GMT<\/pubDate>/,
    );
    // Raw markup or unescaped ampersands would break feed readers.
    const body = item.replace(
      /<\/?(item|title|link|guid[^>]*|pubDate|description|category)>/g,
      "",
    );
    assert.ok(!/[<>]/.test(body), `Unescaped markup in ${item.slice(0, 120)}`);
    assert.ok(
      !/&(?!(amp|lt|gt|quot|apos);)/.test(body),
      `Unescaped & in ${item.slice(0, 120)}`,
    );
  }
  const pubDates = items.map((item) =>
    Date.parse(item.match(/<pubDate>(.*?)<\/pubDate>/)[1]),
  );
  assert.deepEqual(
    pubDates,
    [...pubDates].sort((a, b) => b - a),
  );
});
