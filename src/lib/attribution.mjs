// Publisher tiers, nation buckets, and actor ids. Shared by validation, the
// catalog filters, and the attack page. Reads the curated publisher file and
// the country names already listed for regions in schema.yaml.
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import publisherData from "../data/publishers.json" with { type: "json" };

export const NATIONS = [
  "China",
  "North Korea",
  "Russia",
  "Iran",
  "Other",
  "Language hint",
  "Unattributed",
];

export const BASES = [
  "named-actor",
  "cluster",
  "language-or-timezone-hint",
  "no-attribution",
  "no-human-adversary",
];

export const TIER_LABELS = {
  1: "Government",
  2: "Foundation lab",
  3: "AI / AI-security startup",
  4: "Cyber vendor",
  5: "Researcher / News",
};

// Tags that describe the attack category. `notion-import` is a workflow mark.
export const CATEGORY_TAGS = {
  "agentic-operations": "Agentic operations",
  "ai-supply-chain": "AI supply chain",
  "phishing-social-eng": "Phishing / social eng",
  "vuln-discovery-exploit": "Vuln discovery / exploit",
  "malware-tooling-dev": "Malware / tooling dev",
  "deepfake-voice": "Deepfake / voice",
  "influence-ops": "Influence ops",
  "fraud-it-worker-schemes": "Fraud / IT-worker schemes",
  "api-key-account-abuse": "API key / account abuse",
  "recon-osint": "Recon / OSINT",
  "jailbreak-misuse": "Jailbreak / misuse",
  "ai-infra-intrusion": "AI infra intrusion",
  "prompt-injection": "Prompt injection",
  "model-theft-distillation": "Model theft / distillation",
  "autonomous-agent": "Autonomous agent",
  "cloud-credentials": "Cloud credentials",
  honeypot: "Honeypot",
  mcp: "MCP",
  "tool-poisoning": "Tool poisoning",
};

export const AGGREGATE_REGIONS = new Set([
  "Africa",
  "Antarctica",
  "Asia",
  "Europe",
  "North America",
  "Oceania",
  "South America",
  "Multiple regions",
  "Not applicable",
  "unknown",
]);

// Spellings that mean one map country. Kept aligned with country-refs.mjs.
export const COUNTRY_ALIASES = {
  DPRK: "North Korea",
  "Democratic People's Republic of Korea": "North Korea",
  PRC: "China",
  "People's Republic of China": "China",
  "United States of America": "United States",
  USA: "United States",
  "U.S.": "United States",
  "U.S.A.": "United States",
  US: "United States",
  UK: "United Kingdom",
  "U.K.": "United Kingdom",
  Britain: "United Kingdom",
  "Great Britain": "United Kingdom",
  "Republic of Korea": "South Korea",
  "Czech Republic": "Czechia",
  Türkiye: "Turkey",
  "Russian Federation": "Russia",
};

const NATION_BY_COUNTRY = {
  China: "China",
  "North Korea": "North Korea",
  Russia: "Russia",
  Iran: "Iran",
};

const schemaPath = fileURLToPath(new URL("../../schema.yaml", import.meta.url));
const actorsDirectory = fileURLToPath(new URL("../../actors/", import.meta.url));

let publisherLabels;
let countrySet;

function loadPublisherLabels() {
  if (publisherLabels) return publisherLabels;
  const { publishers } = publisherData;
  publisherLabels = [];
  for (const publisher of publishers) {
    if (!publisher || typeof publisher.name !== "string" || !publisher.tier)
      continue;
    const labels = [publisher.name, ...(publisher.aliases || [])];
    for (const label of labels) {
      publisherLabels.push({
        norm: label.toLowerCase(),
        publisher,
        exact: Boolean(publisher.exact),
      });
    }
  }
  return publisherLabels;
}

function boundary(text, at, length) {
  const before = at === 0 || !/[a-z0-9]/i.test(text[at - 1]);
  const after = at + length >= text.length || !/[a-z0-9]/i.test(text[at + length]);
  return before && after;
}

/**
 * Publishers named by a free-text org or attributed_by string.
 * The first match is the one the source tier uses.
 * `unknown` is a sentinel with no tier.
 */
export function resolvePublishers(value) {
  if (value == null) return [];
  const raw = String(value).trim();
  if (!raw) return [];
  if (/^(unknown|n\/a|na)$/i.test(raw))
    return [{ name: "unknown", tier: null, sentinel: true }];
  const text = raw.toLowerCase();
  const hits = [];
  for (const item of loadPublisherLabels()) {
    if (item.exact) {
      if (text === item.norm)
        hits.push({ at: 0, len: item.norm.length, publisher: item.publisher });
      continue;
    }
    let from = 0;
    while (from < text.length) {
      const at = text.indexOf(item.norm, from);
      if (at < 0) break;
      if (boundary(text, at, item.norm.length))
        hits.push({ at, len: item.norm.length, publisher: item.publisher });
      from = at + Math.max(1, item.norm.length);
    }
  }
  // A longer label wins over a name it contains ("Microsoft Threat Intelligence"
  // rather than "Microsoft").
  const kept = hits.filter(
    (hit) =>
      !hits.some(
        (other) =>
          other.len > hit.len &&
          other.at <= hit.at &&
          other.at + other.len >= hit.at + hit.len,
      ),
  );
  const found = [];
  const seen = new Set();
  for (const hit of kept.sort((a, b) => a.at - b.at || b.len - a.len)) {
    if (seen.has(hit.publisher.name)) continue;
    seen.add(hit.publisher.name);
    found.push({
      name: hit.publisher.name,
      tier: hit.publisher.tier,
      sentinel: false,
    });
  }
  return found;
}

export function canonicalPublisherList(value) {
  return resolvePublishers(value)
    .filter((publisher) => !publisher.sentinel)
    .map((publisher) => publisher.name)
    .join("; ");
}

/** Source tier prefers the first attributed_by publisher, then org. */
export function sourceTier(attack) {
  const fromAttribution = resolvePublishers(
    attack?.attribution?.attributed_by,
  ).filter((publisher) => !publisher.sentinel);
  const chosen =
    fromAttribution[0] ||
    resolvePublishers(attack?.org).find((publisher) => !publisher.sentinel);
  if (!chosen?.tier) return null;
  return {
    tier: chosen.tier,
    publisher: chosen.name,
    label: TIER_LABELS[chosen.tier],
  };
}

export function tierBadge(tier) {
  const label = TIER_LABELS[tier];
  return label ? `${tier} · ${label}` : "";
}

export function nationForCountry(country) {
  if (!country) return null;
  return NATION_BY_COUNTRY[country] || "Other";
}

export function countryNames() {
  if (countrySet) return countrySet;
  const schema = parse(readFileSync(schemaPath, "utf8"));
  countrySet = new Set(
    (schema.properties?.regions?.items?.enum || []).filter(
      (name) => !AGGREGATE_REGIONS.has(name),
    ),
  );
  return countrySet;
}

/**
 * Canonical country, or null when the value is empty or a non-country
 * ("Unknown", "Global", "Multiple ..."). `error` means the text is not a
 * known country and not one of those cleared placeholders.
 */
export function canonicalAttributionCountry(value) {
  if (value == null || String(value).trim() === "") return { country: null };
  const trimmed = String(value).trim();
  const known = countryNames();
  const aliased = COUNTRY_ALIASES[trimmed] || trimmed;
  if (known.has(aliased)) return { country: aliased };
  if (/^(unknown|global|multiple\b|n\/a|various|not applicable)/i.test(trimmed))
    return { country: null, cleared: true };
  return { country: null, error: true, raw: trimmed };
}

export function knownActorIds() {
  return new Set(
    readdirSync(actorsDirectory)
      .filter((name) => name.endsWith(".yaml"))
      .map((name) => name.slice(0, -".yaml".length)),
  );
}

export function actorSlug(name) {
  return String(name || "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/** Filter keys for one actor: file id, name slug, and alias slugs. */
export function actorKeys(actor) {
  const keys = [];
  if (actor?.id) keys.push(actor.id);
  const name = actorSlug(actor?.name);
  if (name) keys.push(name);
  for (const alias of actor?.aliases || []) {
    const slug = actorSlug(alias);
    if (slug) keys.push(slug);
  }
  return [...new Set(keys)];
}

export function isCategoryTag(tag) {
  return typeof tag === "string" && tag !== "notion-import";
}

export function categoryLabel(tag) {
  return CATEGORY_TAGS[tag] || tag;
}

export function categoryTagsOf(tags) {
  return (tags || []).filter(isCategoryTag);
}

/**
 * One category for chart color when an entry has several tags.
 * The primary tag is the first match in CATEGORY_TAGS order.
 * `notion-import` is ignored. No category tag returns null.
 */
export function primaryCategory(tags) {
  const present = new Set(categoryTagsOf(tags));
  for (const tag of Object.keys(CATEGORY_TAGS)) {
    if (present.has(tag)) return tag;
  }
  return null;
}

const PUBLISHER_HELP =
  "does not match a publisher in src/data/publishers.json. Add the canonical name and its spellings there.";

export function attributionValueErrors(data, filename) {
  const errors = [];
  const ids = knownActorIds();
  const checkId = (id, where) => {
    if (typeof id !== "string" || !id) return;
    if (!ids.has(id))
      errors.push(
        `${filename}${where}: unknown actor id ${id} (no actors/${id}.yaml)`,
      );
  };
  checkId(data?.attribution?.actor_id, "/attribution/actor_id");
  (data?.attribution?.actors || []).forEach((actor, index) =>
    checkId(actor?.id, `/attribution/actors/${index}/id`),
  );
  (data?.linked_actors || []).forEach((id, index) =>
    checkId(id, `/linked_actors/${index}`),
  );

  const country = data?.attribution?.country;
  if (country != null && country !== "") {
    const canonical = canonicalAttributionCountry(country);
    if (canonical.error || canonical.country !== country)
      errors.push(
        `${filename}/attribution/country: "${country}" is not a canonical country. Use a country name from the regions list, such as North Korea, or null.`,
      );
  }

  if (typeof data?.org === "string" && data.org.trim()) {
    if (!resolvePublishers(data.org).length)
      errors.push(`${filename}/org: "${data.org}" ${PUBLISHER_HELP}`);
  }
  const attributedBy = data?.attribution?.attributed_by;
  if (typeof attributedBy === "string" && attributedBy.trim()) {
    if (!resolvePublishers(attributedBy).length)
      errors.push(
        `${filename}/attribution/attributed_by: "${attributedBy}" ${PUBLISHER_HELP}`,
      );
  }
  return errors;
}

/**
 * Extra completeness rules for entries added or edited in a pull request.
 * Existing untouched entries are not passed through here.
 */
export function changedEntryAttributionIssues(entry) {
  const attribution = entry?.attribution;
  if (
    !attribution ||
    typeof attribution !== "object" ||
    Array.isArray(attribution)
  )
    return [];
  const issues = [];
  if (!attribution.nation)
    issues.push({
      check: "completeness",
      message: "attribution.nation is missing",
    });
  const publishers = resolvePublishers(attribution.attributed_by).filter(
    (publisher) => !publisher.sentinel,
  );
  if (!publishers.length)
    issues.push({
      check: "completeness",
      message:
        "attribution.attributed_by must name a publisher from src/data/publishers.json, including when basis is no-attribution or no-human-adversary",
    });
  return issues;
}
