// Drafts attribution.nation, basis, actors, and canonical attributed_by.
// Values come from the entry's own fields. A few ids are explicit because the
// actor is named in the prose but not in actor_name. Default is a dry run.
//
//   node scripts/backfill-attribution.mjs
//   node scripts/backfill-attribution.mjs --write
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse, stringify } from "yaml";
import * as prettier from "prettier";
import {
  canonicalAttributionCountry,
  canonicalPublisherList,
  knownActorIds,
  nationForCountry,
} from "../src/lib/attribution.mjs";

const root = fileURLToPath(new URL("..", import.meta.url));
const write = process.argv.includes("--write");
const attacksDir = join(root, "attacks");
const actorsDir = join(root, "actors");

const FILE_ACTORS = [
  ["3am", /^(3am)(\b| affiliate| ransomware)/i],
  ["apt28", /^(apt28|fancy bear|sofacy|frozenlake)\b/i],
  ["apt41", /^apt41\b/i],
  ["apt42", /^apt42\b/i],
  ["norforge-aia0001", /^(norforge aia0001|aia0001)\b/i],
  ["storm-2139", /^storm-2139\b/i],
  ["temp-zagros", /^(temp\.?\s?zagros|muddywater)\b/i],
  ["vapor-panda", /^(vapor panda|vexatioustemper)\b/i],
];

const ACTOR_NATION = {
  "3am": "Unattributed",
  apt28: "Russia",
  apt41: "China",
  apt42: "Iran",
  "norforge-aia0001": "China",
  "storm-2139": "Unattributed",
  "temp-zagros": "Iran",
  "vapor-panda": "China",
};

// Public attributions that the entry text does not itself state.
const PUBLIC_COUNTRY = [
  {
    pattern: /\bAPT36\b|\bTransparent Tribe\b/,
    country: "Pakistan",
    why: "APT36 / Transparent Tribe is publicly attributed to Pakistan",
  },
  {
    pattern: /\bUNC1069\b|\bMASAN\b/,
    country: "North Korea",
    why: "UNC1069 / MASAN is publicly attributed to North Korea",
  },
  {
    pattern: /\bUNC4899\b|\bPUKCHONG\b/,
    country: "North Korea",
    why: "UNC4899 / PUKCHONG is publicly attributed to North Korea",
  },
  {
    pattern: /\bGTG-1002\b/,
    country: "China",
    why: "Anthropic attributes GTG-1002 to China",
  },
];

const STATE_PATTERNS = [
  [/china-nexus|chinese-nexus|prc-nexus|chinese state|attributed to china/i, "China"],
  [/\b(north korea|north korean|dprk)\b/i, "North Korea"],
  [/russia-origin|russian-origin|russian state|attributed to russia|\b(gru|svr)\b/i, "Russia"],
  [/iran-nexus|iranian state|attributed to iran|\birgc\b/i, "Iran"],
];

const LANGUAGE =
  /\b((?:chinese|russian|korean|italian|vietnamese|spanish|persian|farsi|arabic|ukrainian)-?(?:speaking|language)|simplified chinese(?:-language)?)\b/gi;

const TAG_RULES = [
  ["fraud-it-worker-schemes", /\bit workers?\b|wagemole/i],
  ["influence-ops", /disinformation|propaganda|influence operation|inauthentic/i],
  ["deepfake-voice", /deepfake|voice clone|cloned voice/i],
  ["ai-supply-chain", /\b(npm|pypi|supply chain|malicious package|typosquat)\b/i],
  ["phishing-social-eng", /phishing|social engineering/i],
  ["malware-tooling-dev", /generated malware|malware (development|developer)|llm-generated/i],
  ["vuln-discovery-exploit", /vulnerabilit(?:y|ies) (?:research|discovery)|cve-20\d\d/i],
  ["agentic-operations", /\bagentic\b|autonomous multi-agent|multi-agent/i],
];

const CATEGORY_TAGS = new Set([
  ...TAG_RULES.map(([tag]) => tag),
  "api-key-account-abuse",
  "recon-osint",
  "jailbreak-misuse",
  "ai-infra-intrusion",
  "prompt-injection",
  "model-theft-distillation",
  "autonomous-agent",
  "cloud-credentials",
  "honeypot",
  "mcp",
  "tool-poisoning",
]);

// Entries whose prose names an actor the structured field missed, or where a
// language signal must not become a country. Checked against the entry text.
const OVERRIDES = {
  "google-gtig-ai-threat-tracker-agentic-2026-09": {
    actors: [{ name: "UNC6780", aliases: ["TeamPCP"] }],
    actor_name: "UNC6780 (TeamPCP)",
    basis: "named-actor",
  },
  "mandiant-ai-risk-report-details-hijacked-2026-09": {
    actors: [{ name: "UNC6780", aliases: ["TeamPCP"] }],
    actor_name: "UNC6780 (TeamPCP)",
    basis: "named-actor",
  },
  "gtig-ai-threat-tracker-criminals-built-2026-05": {
    actors: [
      { name: "APT45" },
      { name: "APT27" },
      { name: "UNC2814" },
      { name: "UNC6201" },
      { name: "UNC5673" },
      { name: "UNC6780", aliases: ["TeamPCP"] },
      { name: "Operation Overload" },
    ],
    actor_name:
      "APT45; APT27; UNC2814; UNC6201; UNC5673; UNC6780 (TeamPCP); Operation Overload",
    basis: "named-actor",
    nation: "Unattributed",
    country: null,
  },
  "unit42-artex-api-recon-2026-10": {
    actors: [{ name: "Unnamed ARTEX operators" }],
    actor_name: "Unnamed ARTEX operators",
    basis: "cluster",
    nation: "Unattributed",
    country: null,
  },
  "uat-10147-pentestgpt-seo-fraud-2026-08": {
    actors: [{ name: "UAT-10147" }],
    actor_name: "UAT-10147",
    nation: "Language hint",
    nation_hint: "Chinese-speaking",
    basis: "named-actor",
    country: null,
  },
  "bitdefender-3am-ransomware-ai-2026": {
    actors: [{ name: "3AM affiliate", id: "3am" }],
    actor_name: "3AM affiliate",
    basis: "named-actor",
  },
  "crowdstrike-four-claude-actors-2026-10": {
    actors: [
      { name: "PALE PYTHON" },
      { name: "SWIFT FALCON" },
      { name: "IRON SABLE" },
      { name: "CRIMSON LEOPARD" },
    ],
    actor_name: "PALE PYTHON; SWIFT FALCON; IRON SABLE; CRIMSON LEOPARD",
    basis: "named-actor",
  },
  "inc-gentlemen-ransomware-ai-2026-10": {
    actors: [{ name: "INC Ransom" }, { name: "The Gentlemen" }],
    actor_name: "INC Ransom; The Gentlemen",
    basis: "named-actor",
  },
  "socradar-n0n-ransomware-ai-2026-10": {
    actors: [{ name: "n0n" }],
    actor_name: "n0n",
    basis: "named-actor",
  },
  "lumen-poellm-botnet-2026-10": {
    actors: [{ name: "Canto Incognito" }],
    actor_name: "Canto Incognito",
    nation: "Language hint",
    nation_hint: "Italian-speaking",
    basis: "named-actor",
  },
  "bugster-deepseek-hermes-2026-10": {
    actors: [{ name: "BUGSTER" }],
    actor_name: "BUGSTER",
    basis: "named-actor",
  },
  "checkpoint-haiou-codex-adware-2026": {
    actors: [{ name: "haiou-666" }],
    actor_name: "haiou-666",
    basis: "named-actor",
  },
  "cyberxero-iab-ukraine-2026-10": {
    actors: [{ name: "CyberXero" }],
    actor_name: "CyberXero",
    basis: "named-actor",
  },
  "dragos-intruder-used-claude-gpt-find-2026-05": {
    actors: [{ name: "TAT26-12" }],
    actor_name: "TAT26-12",
    nation: "Language hint",
    nation_hint: "Spanish-language",
    basis: "named-actor",
    confidence: "low",
  },
  "check-point-voidlink-cloud-malware-framework-2026-01": {
    actors: [{ name: "Unnamed VoidLink developer" }],
    actor_name: "Unnamed VoidLink developer",
    basis: "named-actor",
  },
  "checkpoint-yoba-fake-ai-2026-10": {
    actors: [{ name: "Yoba" }],
    actor_name: "Yoba",
    nation: "Language hint",
    nation_hint: "Russian-origin (language, timezone)",
    basis: "named-actor",
    country: null,
  },
  "crowdstrike-artex-sk-finance-2026-10": {
    actors: [{ name: "Unnamed (Chinese-speaking)" }],
    actor_name: "Unnamed (likely Chinese-speaking)",
    nation: "Language hint",
    nation_hint: "Chinese-speaking",
    basis: "language-or-timezone-hint",
    country: null,
  },
  "cyera-anthropic-pdf-skill-backdoor-2026-11": {
    actors: [],
    nation: "Language hint",
    nation_hint: "Simplified Chinese strings; UTC+8",
    basis: "language-or-timezone-hint",
    country: null,
  },
  "kaspersky-cyberstrikeai-schools-2026": {
    actors: [{ name: "Unnamed (Chinese-speaking)" }],
    actor_name: "Unnamed (Chinese-speaking)",
    nation: "Language hint",
    nation_hint: "Chinese-language; UTC+8",
    basis: "language-or-timezone-hint",
    country: null,
  },
  "rathat-android-ai-runtime-2026-09": {
    actors: [],
    nation: "Language hint",
    nation_hint: "Chinese LLM providers",
    basis: "language-or-timezone-hint",
    country: null,
  },
  "trendai-chinese-language-operators-used-cyberstrikeais-2026-10": {
    actors: [{ name: "Unnamed (Simplified Chinese-language)" }],
    actor_name: "Unnamed (three Simplified Chinese-language operators)",
    nation: "Language hint",
    nation_hint: "Simplified Chinese-language",
    basis: "language-or-timezone-hint",
    country: null,
  },
  "vecert-operation-ghost-campus-2026-11": {
    actors: [{ name: "Unnamed (Operation Ghost Campus)" }],
    actor_name: "Unnamed (Operation Ghost Campus)",
    nation: "Language hint",
    nation_hint: "Possibly Shanghai academic community",
    basis: "language-or-timezone-hint",
    country: null,
  },
  "safedep-fake-mit-ai-api-blender-mcp-stealc-2026-12": {
    actors: [{ name: "Unnamed StealC operator" }],
    actor_name: "Unnamed StealC operator",
    nation: "Language hint",
    nation_hint: "Russian-language comments",
    basis: "language-or-timezone-hint",
    country: null,
  },
  "socradar-xaocmail-phantom53-claude-code-2026-11": {
    actors: [{ name: "Unnamed (Russian-speaking)" }],
    actor_name: "Unnamed (Russian-speaking)",
    nation: "Language hint",
    nation_hint: "Russian-speaking",
    basis: "language-or-timezone-hint",
    country: null,
  },
  "profero-ultra-operator-artex-2026-10": {
    actors: [],
    nation: "Language hint",
    nation_hint: "Chinese-speaking console language",
    basis: "language-or-timezone-hint",
    country: null,
  },
  "arctic-wolf-antifox-iis-aws-2026-11": {
    actors: [{ name: "Unnamed AntiFox operators" }],
    actor_name: "Unnamed AntiFox operators",
    nation: "Unattributed",
    basis: "cluster",
    country: null,
  },
  "chainstack-intruder-reached-production-user-password-2026-11": {
    actors: [],
    nation: "Unattributed",
    basis: "no-attribution",
    country: null,
  },
  "microsoft-agent-framework-pypi-pth-stealer-2026-11": {
    actors: [],
    nation: "Unattributed",
    basis: "no-attribution",
    country: null,
  },
  "symantec-ai-revived-retailer-intrusion-2026-11": {
    actors: [],
    nation: "Unattributed",
    basis: "no-attribution",
    country: null,
  },
  "openai-model-rl-training-forged-auth-2026-10": {
    actors: [],
    nation: "Unattributed",
    basis: "no-human-adversary",
    country: null,
  },
  "uk-aisi-anthropic-claude-mythos-5-2026-10": {
    actors: [],
    nation: "Unattributed",
    basis: "no-human-adversary",
    country: null,
  },
  "123-reg-ai-driven-intrusion-read-2026-10": {
    actors: [{ name: "Unnamed (suspected Chinese state-sponsored)" }],
    actor_name: "Unnamed (suspected Chinese state-sponsored)",
    nation: "China",
    country: "China",
    basis: "cluster",
  },
  "amazon-artex-madpot-campaigns-2026-11": {
    actors: [{ name: "Unnamed Chinese-nexus groups" }],
    nation: "China",
    country: "China",
    basis: "cluster",
  },
  "dream-chinese-nexus-operator-claude-code-2026-10": {
    actors: [{ name: "Unnamed (Chinese-nexus)" }],
    actor_name: "Unnamed (Chinese-nexus)",
    nation: "China",
    country: "China",
    basis: "cluster",
  },
  "openai-exposes-russian-international-burke-institute-2026-08": {
    actors: [{ name: "International Burke Institute", aliases: ["IBI"] }],
    actor_name: "International Burke Institute",
    nation: "Russia",
    country: "Russia",
    basis: "cluster",
  },
  "cairn-norforge-2026-10": {
    actors: [{ name: "NorForge AIA0001", id: "norforge-aia0001" }],
    actor_name: "NorForge AIA0001",
    actor_id: "norforge-aia0001",
    nation: "China",
    country: "China",
    basis: "named-actor",
  },
  "bossai-12-agent-attack-mesh-2026-11": {
    actors: [{ name: "bossjy", aliases: ["TIAN0517", "lstjks"] }],
    actor_name: "bossjy",
    actor_id: null,
    nation: "Other",
    country: "Taiwan",
    basis: "named-actor",
  },
  "apex-accelerator-ref8801-2026-10": {
    actors: [{ name: "REF8801" }],
    actor_name: "REF8801",
    nation: "Unattributed",
    country: null,
    basis: "named-actor",
  },
  "alibaba-cloud-cli-agent-prompt-injection-2026-12": {
    actors: [],
    nation: "Unattributed",
    country: null,
    basis: "no-human-adversary",
  },
  "wiz-artex-harvester-cyberstrikeai-cloud-intrusions-2026-11": {
    actors: [{ name: "Unnamed operators" }],
    actor_name: "Unnamed operators",
    nation: "Unattributed",
    country: null,
    basis: "cluster",
  },
};

const FILLERS = new Set([
  "unknown",
  "unattributed",
  "unnamed",
  "unidentified",
  "operator",
  "operators",
  "actor",
  "actors",
  "threat",
  "campaigns",
  "campaign",
  "technique",
  "ssh",
  "bots",
  "a",
  "the",
  "an",
]);

function vagueActor(name) {
  const text = String(name || "").trim();
  if (!text) return true;
  if (
    /^(researcher disclosure|vulnerability|none \(research\)|academic\b|symantec researchers|multiple opportunistic|multiple unattributed|multiple overlapping|underground\b|not attributed)/i.test(
      text,
    )
  )
    return true;
  const words = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  return words.length > 0 && words.every((word) => FILLERS.has(word));
}

function negated(text) {
    return /does not (tie|link|identify|name)|not linked|not treated as an attribution|none of the indicators match|no link shown|not a country attribution|gives no country|does not name a country|no shared iocs|unrelated to/i.test(
    text,
  );
}

function withoutParens(text) {
  return text.replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
}

function languageDenied(text) {
  return /not a nationality|not attribution|not a country|neither case to a country|attributes neither/i.test(
    text,
  );
}

function isResearch(entry) {
  const actor = entry.attribution?.actor_name || "";
  const blob = [entry.name, entry.attribution_or_cluster, actor].filter(Boolean).join("\n");
  if (/no human adversary|no external adversary/i.test(blob)) return true;
  if (/vulnerability research|researcher disclosure/i.test(blob)) return true;
  if (/^none \(research\)|^academic\b|symantec researchers/i.test(actor)) return true;
  return false;
}

function splitSemicolons(text) {
  const parts = [];
  let current = "";
  let depth = 0;
  for (const char of text) {
    if (char === "(") depth++;
    else if (char === ")") depth = Math.max(0, depth - 1);
    if (char === ";" && depth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = "";
    } else current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function looksLikeActorLabel(text) {
  const value = withoutParens(text);
  if (!value || value.length > 90) return false;
  if (
    /\b(published|identified|says|said|notes|observed|confirmed|suggested|according|statement|samples|active development|no actor|no threat|no cluster|no country|does not|not been named|under investigation)\b/i.test(
      value,
    )
  )
    return false;
  if (/^(unknown|unnamed|unattributed)\.\s/i.test(value)) return false;
  if (/^(part of|multiple |confirmed |financially |no |neither |lookalike |new )/i.test(value))
    return false;
  if (/^[a-z'"]/.test(value) && value.split(/\s+/).length > 3) return false;
  const words = value.split(/\s+/).filter(Boolean);
  if (words.length > 8 && !/\b(APT\d+|UNC\d+|Storm-\d+|UAC-\d+|UAT-\d+)\b/.test(value))
    return false;
  return true;
}

function splitCommas(text) {
  const parts = [];
  let current = "";
  let depth = 0;
  for (const char of text) {
    if (char === "(") depth++;
    else if (char === ")") depth = Math.max(0, depth - 1);
    if (char === "," && depth === 0) {
      if (current.trim()) parts.push(current.trim());
      current = "";
    } else current += char;
  }
  if (current.trim()) parts.push(current.trim());
  return parts;
}

function splitList(text) {
  const trimmed = text.trim();
  const semis = splitSemicolons(trimmed);
  if (semis.length > 1) return semis;
  const commas = splitCommas(trimmed);
  if (
    commas.length >= 2 &&
    commas.length <= 12 &&
    commas.every((part) => part.length > 0 && part.length <= 60)
  )
    return commas;
  return [trimmed];
}

function usablePart(part) {
  if (!part || vagueActor(part) || !looksLikeActorLabel(part)) return false;
  if (/\b(tracks|referenced|according to|does not)\b/i.test(part)) return false;
  return true;
}

function actorsFromText(text) {
  if (!text || /^unknown$/i.test(text.trim())) return [];
  return splitList(text)
    .filter(usablePart)
    .map((name) => ({ name }));
}

function fileIdFor(name) {
  const head = name.split("(")[0].trim();
  if (!head || head.length > 60 || /[;,]/.test(head)) return null;
  for (const [id, pattern] of FILE_ACTORS) if (pattern.test(head)) return id;
  return null;
}

function languageMatchesCountry(hints, country) {
  const blob = hints.join(" ").toLowerCase();
  if (country === "China") return /chinese/.test(blob);
  if (country === "Russia") return /russian/.test(blob);
  if (country === "North Korea") return /korean/.test(blob);
  if (country === "Iran") return /persian|farsi/.test(blob);
  return false;
}

function languageHints(text) {
  const found = new Set();
  for (const match of text.matchAll(LANGUAGE)) found.add(match[1]);
  return [...found];
}

function stateFromText(text) {
  if (negated(text)) return null;
  const hits = STATE_PATTERNS.filter(([pattern]) => pattern.test(text)).map(([, country]) => country);
  return hits.length === 1 ? hits[0] : null;
}

function researchTag(entry) {
  const tags = new Set(entry.tags || []);
  if ([...tags].some((tag) => CATEGORY_TAGS.has(tag))) return null;
  const blob = [entry.name, entry.technique_summary, entry.attribution_or_cluster]
    .filter(Boolean)
    .join("\n");
  for (const [tag, pattern] of TAG_RULES) if (pattern.test(blob)) return tag;
  if (entry.ai_role === "llm_generated_malware") return "malware-tooling-dev";
  if (
    entry.ai_role === "ai_tool_as_lure" &&
    /phish|lure|fake|imperson|scam|fraud|spoof/i.test(blob)
  )
    return "phishing-social-eng";
  return null;
}

function orderedAttribution(fields) {
  const order = [
    "actor_id",
    "actor_name",
    "aliases",
    "actors",
    "country",
    "nation",
    "nation_hint",
    "motivation",
    "attributed_by",
    "confidence",
    "basis",
  ];
  const result = {};
  for (const key of order) {
    const value = fields[key];
    if (value == null || value === "") continue;
    if (Array.isArray(value) && !value.length) continue;
    result[key] = value;
  }
  return result;
}

function draft(entry, actorFiles) {
  const prior = entry.attribution || {};
  const notes = [];
  const cluster = entry.attribution_or_cluster || "";
  const identity = [prior.actor_name, cluster].filter(Boolean).join("\n");
  const canonical = canonicalAttributionCountry(prior.country);
  let country = canonical.country;
  let nation = country ? nationForCountry(country) : null;
  if (!nation && canonical.cleared && /^(global|multiple)/i.test(String(prior.country || "")))
    nation = "Other";

  if (!country) {
    const stated = stateFromText(identity);
    if (stated) {
      country = stated;
      nation = nationForCountry(stated);
    }
  }

  let nationHint = null;
  const hints = languageHints(identity);
  const languageOnly =
    hints.length > 0 &&
    !stateFromText(identity) &&
    !languageDenied(identity) &&
    !negated(identity);
  if (languageOnly && country && languageMatchesCountry(hints, country)) {
    country = null;
    nation = "Language hint";
    nationHint = hints.join("; ");
    notes.push("cleared country that only restated a language description");
  } else if (languageOnly && !country && nation !== "Other") {
    nation = "Language hint";
    nationHint = hints.join("; ");
  }

  const research = isResearch(entry);
  let actors = [];
  if (!research) {
    const fromName = actorsFromText(prior.actor_name || "");
    const clusterSaysUnknown =
      /unknown actor|no (threat )?actor|not been named|no cluster named/i.test(cluster);
    const fromCluster =
      fromName.length || negated(cluster) || clusterSaysUnknown ? [] : actorsFromText(cluster);
    actors = (fromName.length ? fromName : fromCluster).map((actor) => {
      const id = fileIdFor(actor.name);
      return id ? { ...actor, id } : actor;
    });
    if (prior.actor_name && !vagueActor(prior.actor_name)) {
      const head = prior.actor_name.split(/[;(]/)[0].trim();
      const covered = actors.some(
        (actor) =>
          head.startsWith(actor.name.slice(0, 16)) || actor.name.startsWith(head.slice(0, 16)),
      );
      if (head && !covered) {
        const id = fileIdFor(prior.actor_name);
        actors = [{ name: prior.actor_name.trim(), ...(id ? { id } : {}) }];
      }
    }
    if (!fromName.length && actors.length && !OVERRIDES[entry.id])
      notes.push(`actors taken from attribution_or_cluster: ${actors.map((a) => a.name).join("; ")}`);
  }

  if (!country && actors.length === 1 && actors[0].id) {
    const recorded = actorFiles.get(actors[0].id)?.country;
    const canonicalFile = canonicalAttributionCountry(recorded).country;
    if (canonicalFile && nation !== "Language hint") {
      country = canonicalFile;
      nation = nationForCountry(canonicalFile);
      notes.push(
        `country ${canonicalFile} from actors/${actors[0].id}.yaml, not the entry text`,
      );
    }
  }

  if (!country && nation !== "Language hint") {
    const hits = PUBLIC_COUNTRY.filter(
      (item) => item.pattern.test(identity) && !negated(identity),
    );
    const countries = [...new Set(hits.map((item) => item.country))];
    if (countries.length === 1) {
      country = countries[0];
      nation = nationForCountry(country);
      notes.push(...hits.map((item) => item.why));
    }
  }

  if (!nation) nation = "Unattributed";

  let basis;
  if (research) basis = "no-human-adversary";
  else if (
    nation === "Language hint" &&
    actors.every((actor) => /unnamed|speaking|language/i.test(actor.name))
  )
    basis = "language-or-timezone-hint";
  else if (!actors.length) basis = "no-attribution";
  else if (actors.every((actor) => /^unnamed\b/i.test(actor.name))) basis = "cluster";
  else basis = "named-actor";

  if (research) {
    actors = [];
    if (nation !== "Language hint") {
      nation = "Unattributed";
      country = null;
      nationHint = null;
    }
  }

  const attributedBy =
    canonicalPublisherList(prior.attributed_by) || canonicalPublisherList(entry.org);

  const fields = {
    actor_id: actors.length === 1 && actors[0].id ? actors[0].id : null,
    actor_name: prior.actor_name || (actors.length ? actors.map((a) => a.name).join("; ") : null),
    aliases: prior.aliases?.length ? prior.aliases : null,
    actors: actors.map((actor) => {
      const item = { name: actor.name };
      if (actor.id) item.id = actor.id;
      if (actor.aliases?.length) item.aliases = actor.aliases;
      else if (actors.length === 1 && prior.aliases?.length) item.aliases = prior.aliases;
      return item;
    }),
    country,
    nation,
    nation_hint: nationHint,
    motivation: prior.motivation || null,
    attributed_by: attributedBy || null,
    confidence: prior.confidence || null,
    basis,
  };

  const override = OVERRIDES[entry.id];
  if (override) {
    for (const [key, value] of Object.entries(override)) fields[key] = value;
    if (!("nation_hint" in override) && fields.nation !== "Language hint")
      fields.nation_hint = null;
    if (fields.actor_id === null) fields.actor_id = null;
    else if (fields.actors?.length === 1 && fields.actors[0].id)
      fields.actor_id = fields.actors[0].id;
  }

  if (
    canonical.country &&
    !fields.country &&
    canonical.country !== "Unknown"
  )
    notes.push(`cleared country ${canonical.country}`);

  const tag = researchTag(entry);
  return { attribution: orderedAttribution(fields), tag, notes };
}

function replaceTopLevel(raw, key, value) {
  const rendered = stringify({ [key]: value }, { lineWidth: 100 }).trimEnd();
  const lines = raw.split("\n");
  const start = lines.findIndex((line) => line.startsWith(`${key}:`));
  if (start < 0) {
    const body = raw.endsWith("\n") ? raw.slice(0, -1) : raw;
    return `${body}\n${rendered}\n`;
  }
  let end = start + 1;
  while (end < lines.length && !/^\S/.test(lines[end])) end++;
  return [...lines.slice(0, start), ...rendered.split("\n"), ...lines.slice(end)].join("\n");
}

function loadActorFiles() {
  const files = new Map();
  for (const name of readdirSync(actorsDir).filter((file) => file.endsWith(".yaml"))) {
    const data = parse(readFileSync(join(actorsDir, name), "utf8"));
    files.set(data.id, data);
  }
  return files;
}

const actorFiles = loadActorFiles();
const known = knownActorIds();
const files = readdirSync(attacksDir).filter((name) => name.endsWith(".yaml")).sort();
const rows = [];
const stats = {
  total: 0,
  named: 0,
  withActors: 0,
  nation: {},
  language: 0,
  unattributed: 0,
  tags: 0,
  notes: [],
  missingBy: [],
};
const links = new Map();

for (const name of files) {
  const path = join(attacksDir, name);
  const raw = readFileSync(path, "utf8");
  const entry = parse(raw);
  const { attribution, tag, notes } = draft(entry, actorFiles);
  stats.total++;
  stats.nation[attribution.nation] = (stats.nation[attribution.nation] || 0) + 1;
  if (attribution.nation === "Language hint") stats.language++;
  if (attribution.nation === "Unattributed") stats.unattributed++;
  if (attribution.actors?.length) stats.withActors++;
  if (attribution.basis === "named-actor") stats.named++;
  if (!attribution.attributed_by) stats.missingBy.push(entry.id);
  for (const actor of attribution.actors || []) {
    if (actor.id && !known.has(actor.id))
      throw new Error(`${entry.id} actor id ${actor.id} has no file`);
    if (actor.id) {
      if (!links.has(actor.id)) links.set(actor.id, new Set());
      links.get(actor.id).add(entry.id);
    }
  }
  if (notes.length) stats.notes.push(`${entry.id}: ${notes.join(" | ")}`);
  rows.push(
    [
      attribution.nation,
      attribution.basis,
      (attribution.actors || []).map((actor) => actor.name).join(" / ") || "-",
      attribution.country || "-",
      entry.id,
    ].join("\t"),
  );
  let next = replaceTopLevel(raw, "attribution", attribution);
  if (tag) {
    stats.tags++;
    const tags = [...(entry.tags || []), tag];
    next = replaceTopLevel(next, "tags", tags);
  }
  if (entry.linked_actors?.length || attribution.actors?.some((actor) => actor.id)) {
    const linked = [
      ...new Set([
        ...(entry.linked_actors || []),
        ...(attribution.actors || []).map((actor) => actor.id).filter(Boolean),
      ]),
    ];
    if (linked.length) next = replaceTopLevel(next, "linked_actors", linked);
  }
  const options = await prettier.resolveConfig(path);
  const formatted = await prettier.format(next, { ...options, filepath: path });
  if (write && formatted !== raw) writeFileSync(path, formatted);
}

if (write) {
  for (const [id, nation] of Object.entries(ACTOR_NATION)) {
    const path = join(actorsDir, `${id}.yaml`);
    let raw = readFileSync(path, "utf8");
    if (/^nation:/m.test(raw)) raw = raw.replace(/^nation:.*$/m, `nation: ${nation}`);
    else raw = raw.replace(/^country:.*$/m, (line) => `${line}\nnation: ${nation}`);
    const extra = [...(links.get(id) || [])];
    if (extra.length) {
      const data = parse(raw);
      const merged = [...new Set([...(data.linked_attacks || []), ...extra])].sort();
      raw = replaceTopLevel(raw, "linked_attacks", merged);
    }
    const options = await prettier.resolveConfig(join(attacksDir, "x.yaml"));
    const formatted = await prettier.format(raw, {
      ...options,
      filepath: path,
    });
    writeFileSync(path, formatted.endsWith("\n") ? formatted : `${formatted}\n`);
  }
}

writeFileSync("/tmp/backfill-rows.tsv", `${rows.join("\n")}\n`);
console.log(JSON.stringify({ ...stats, notes: stats.notes.length }, null, 2));
console.log("\n# notes");
for (const note of stats.notes) console.log(note);
if (!write) console.log("\nDry run. Re-run with --write to update YAML.");
