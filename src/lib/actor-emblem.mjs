// Deterministic actor emblems. Colors follow the chart nation palette,
// except Other shares the Unattributed grey. No external images.

const NEUTRAL = "#8b939e";

const NATION_COLORS = {
  China: "#0072B2",
  "North Korea": "#E69F00",
  Russia: "#56B4E9",
  Iran: "#CC79A7",
  Other: NEUTRAL,
  "Language hint": "#D55E00",
  Unattributed: NEUTRAL,
};

const SHAPES = ["circle", "squircle", "hex", "diamond", "shield"];
const PATTERNS = ["bands", "dots", "chevron", "ring", "cross"];

export function emblemColor(nation) {
  return NATION_COLORS[nation] || NEUTRAL;
}

function hash(value) {
  let h = 2166136261;
  for (const char of String(value)) {
    h ^= char.codePointAt(0);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

function luminance(hex) {
  const n = Number.parseInt(hex.slice(1), 16);
  const channel = (shift) => {
    const c = ((n >> shift) & 255) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(16) + 0.7152 * channel(8) + 0.0722 * channel(0);
}

export function monogram(name) {
  const words = String(name || "")
    .replace(/[^A-Za-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "•";
  if (words.length === 1) {
    const letters = words[0].replace(/[^A-Za-z]/g, "");
    const digits = words[0].replace(/[^0-9]/g, "");
    if (letters && digits) return `${letters[0]}${digits[0]}`.toUpperCase();
    return (letters || words[0]).slice(0, 2).toUpperCase();
  }
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

export function emblemSpec(id, name, nation) {
  const h = hash(id || name || "actor");
  const color = emblemColor(nation);
  return {
    initials: monogram(name),
    shape: SHAPES[h % SHAPES.length],
    pattern: PATTERNS[Math.floor(h / SHAPES.length) % PATTERNS.length],
    color,
    ink: luminance(color) > 0.45 ? "#1c1c1f" : "#f4f4f5",
  };
}

function shape(kind) {
  if (kind === "squircle")
    return `<rect x="2" y="2" width="60" height="60" rx="16"/>`;
  if (kind === "hex")
    return `<polygon points="32,2 58,17 58,47 32,62 6,47 6,17"/>`;
  if (kind === "diamond")
    return `<polygon points="32,2 62,32 32,62 2,32"/>`;
  if (kind === "shield")
    return `<path d="M32 2 58 12 V34 C58 48 46 58 32 62 18 58 6 48 6 34 V12 Z"/>`;
  return `<circle cx="32" cy="32" r="30"/>`;
}

function pattern(kind, ink) {
  const stroke = ink === "#1c1c1f" ? "rgba(0,0,0,.28)" : "rgba(255,255,255,.35)";
  if (kind === "dots") {
    const dots = [];
    for (let y = 14; y <= 50; y += 12)
      for (let x = 14; x <= 50; x += 12)
        dots.push(`<circle cx="${x}" cy="${y}" r="1.6" fill="${stroke}"/>`);
    return dots.join("");
  }
  if (kind === "chevron")
    return `<path d="M8 24 32 40 56 24 M8 38 32 54 56 38" fill="none" stroke="${stroke}" stroke-width="3"/>`;
  if (kind === "ring")
    return `<circle cx="32" cy="32" r="16" fill="none" stroke="${stroke}" stroke-width="4"/>`;
  if (kind === "cross")
    return `<path d="M32 10 V54 M10 32 H54" stroke="${stroke}" stroke-width="4"/>`;
  return `<path d="M2 16 H62 M2 32 H62 M2 48 H62" stroke="${stroke}" stroke-width="4"/>`;
}

function esc(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/** Same id, name, and nation always return the same SVG. */
export function emblemSVG(id, name, nation, { title } = {}) {
  const spec = emblemSpec(id, name, nation);
  const clip = `emblem-${String(id || "actor").replace(/[^a-z0-9-]/gi, "")}`;
  const label = title || `${name || id} emblem`;
  return `<svg class="actor-emblem-svg" viewBox="0 0 64 64" role="img" aria-label="${esc(label)}"><title>${esc(label)}</title><defs><clipPath id="${clip}">${shape(spec.shape)}</clipPath></defs><g clip-path="url(#${clip})" fill="${spec.color}">${shape(spec.shape)}${pattern(spec.pattern, spec.ink)}</g><text x="32" y="33" text-anchor="middle" dominant-baseline="middle" fill="${spec.ink}" font-family="ui-sans-serif,system-ui,sans-serif" font-size="18" font-weight="650">${esc(spec.initials)}</text></svg>`;
}
