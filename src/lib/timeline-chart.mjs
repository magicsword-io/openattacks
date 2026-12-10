// Month axis and color dimensions for the dot chart. Shared by the page
// and the catalog tests so the bucketing rules stay in one place.
import {
  CATEGORY_TAGS,
  NATIONS,
  categoryLabel,
  primaryCategory,
  sourceTier,
  tierBadge,
} from "./attribution.mjs";

export const CHART_NEUTRAL = "#8b939e";

const MONTH_NAMES = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
];

// Qualitative colors that stay distinct on light and dark backgrounds.
// Unattributed and "none" stay on the neutral grey.
const NATION_COLORS = {
  China: "#0072B2",
  "North Korea": "#E69F00",
  Russia: "#56B4E9",
  Iran: "#CC79A7",
  Other: "#009E73",
  "Language hint": "#D55E00",
  Unattributed: CHART_NEUTRAL,
};

const TIER_COLORS = {
  1: "#0072B2",
  2: "#009E73",
  3: "#E69F00",
  4: "#CC79A7",
  5: "#D55E00",
  none: CHART_NEUTRAL,
};

const CATEGORY_COLORS = {
  "agentic-operations": "#E69F00",
  "ai-supply-chain": "#D55E00",
  "phishing-social-eng": "#56B4E9",
  "vuln-discovery-exploit": "#C9A227",
  "malware-tooling-dev": "#CC79A7",
  "deepfake-voice": "#0072B2",
  "influence-ops": "#009E73",
  "fraud-it-worker-schemes": "#882255",
  "api-key-account-abuse": "#AA4499",
  "recon-osint": "#44AA99",
  "jailbreak-misuse": "#332288",
  "ai-infra-intrusion": "#E41A1C",
  "prompt-injection": "#6A3D9A",
  "model-theft-distillation": "#B15928",
  "autonomous-agent": "#F781BF",
  "cloud-credentials": "#1F78B4",
  honeypot: "#B2DF8A",
  mcp: "#A6761D",
  "tool-poisoning": "#33A02C",
  none: CHART_NEUTRAL,
};

export const COLOR_DIMENSIONS = ["role", "nation", "tier", "category"];

export function monthKey(date) {
  return String(date || "").slice(0, 7);
}

export function yearKey(date) {
  return String(date || "").slice(0, 4);
}

/** Years that contain at least one entry, oldest first. */
export function yearKeys(dates) {
  return [
    ...new Set([...dates].map(yearKey).filter((key) => /^\d{4}$/.test(key))),
  ].sort();
}

export function monthLabel(key) {
  const month = Number(String(key).slice(5, 7));
  return MONTH_NAMES[month - 1] || String(key);
}

/** Every YYYY-MM from the earliest key through the latest, including gaps. */
export function monthRange(keys) {
  const sorted = [...keys].filter((key) => /^\d{4}-\d{2}$/.test(key)).sort();
  if (!sorted.length) return [];
  const start = sorted[0];
  const end = sorted[sorted.length - 1];
  const out = [];
  let year = Number(start.slice(0, 4));
  let month = Number(start.slice(5, 7));
  const endYear = Number(end.slice(0, 4));
  const endMonth = Number(end.slice(5, 7));
  while (year < endYear || (year === endYear && month <= endMonth)) {
    out.push(`${year}-${String(month).padStart(2, "0")}`);
    month += 1;
    if (month === 13) {
      month = 1;
      year += 1;
    }
  }
  return out;
}

/** Year caption on the first column and at each January. */
export function showYearLabel(key, index) {
  return index === 0 || String(key).endsWith("-01");
}

export function dimensionTitle(dimension) {
  return (
    {
      role: "AI role",
      nation: "nation",
      tier: "source tier",
      category: "category",
    }[dimension] || "AI role"
  );
}

export function chartTitle(dimension, summary, groupedBy = "year") {
  const unit = groupedBy === "month" ? "month" : "year";
  return `Catalog entries by report ${unit}, colored by ${dimensionTitle(dimension)}. ${summary}. Each dot opens one catalog entry.`;
}

/** Value stored on the dot for one color dimension. */
export function chartValue(attack, dimension) {
  if (dimension === "nation")
    return attack?.attribution?.nation || "Unattributed";
  if (dimension === "tier") {
    const tier = sourceTier(attack);
    return tier ? String(tier.tier) : "none";
  }
  if (dimension === "category") return primaryCategory(attack?.tags) || "none";
  return attack?.ai_role || "none";
}

export function chartOrder(dimension, roleOrder) {
  if (dimension === "nation") return NATIONS;
  if (dimension === "tier") return ["1", "2", "3", "4", "5", "none"];
  if (dimension === "category") return [...Object.keys(CATEGORY_TAGS), "none"];
  return roleOrder;
}

export function chartPalette(dimension, roleColors) {
  if (dimension === "nation") return NATION_COLORS;
  if (dimension === "tier") return TIER_COLORS;
  if (dimension === "category") return CATEGORY_COLORS;
  return roleColors;
}

export function chartLabel(dimension, value, roleLabels) {
  if (dimension === "nation") return value;
  if (dimension === "tier")
    return value === "none" ? "None" : tierBadge(Number(value));
  if (dimension === "category")
    return value === "none" ? "None" : categoryLabel(value);
  return roleLabels[value] || value;
}
