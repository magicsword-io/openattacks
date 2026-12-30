/**
 * Logo fetch / verify helpers.
 * Prefer multi-color brand SVGs; otherwise Simple Icons tinted with brand hex.
 */

import { mkdirSync, writeFileSync, readFileSync, existsSync } from "node:fs";
import { join } from "node:path";
import {
  LOGO_DIR,
  logoFileExists,
  inferLogoSlug,
} from "../../src/lib/last-30-days-core.mjs";
import {
  MULTICOLOR_SVGS,
  BRAND_COLORS,
  colorizeSimpleIcon,
} from "./brand-logos.mjs";

/** Prefer a pinned Simple Icons release that still ships common brand marks. */
const SIMPLE_ICONS_SOURCES = [
  "https://cdn.jsdelivr.net/npm/simple-icons@11.14.0/icons",
  "https://cdn.jsdelivr.net/npm/simple-icons@13.21.0/icons",
  "https://raw.githubusercontent.com/simple-icons/simple-icons/develop/icons",
];

/** Ecosystem fallbacks we always try to keep on hand. */
export const CORE_LOGO_SLUGS = [
  "github",
  "npm",
  "pypi",
  "huggingface",
  "microsoft",
  "openai",
  "anthropic",
  "amazonaws",
  "googlegemini",
  "elasticsearch",
  "docker",
  "python",
  "nodedotjs",
  "vite",
  "paloaltonetworks",
  "kaspersky",
  "jfrog",
  "posthog",
  "perplexity",
  "cisco",
  "bitdefender",
  "deepseek",
  "windows",
  "citrix",
  "ivanti",
  "julia",
  "litellm",
];

export function ensureLogoDir() {
  mkdirSync(LOGO_DIR, { recursive: true });
}

export async function fetchSimpleIcon(slug, { timeoutMs = 15000 } = {}) {
  const errors = [];
  for (const base of SIMPLE_ICONS_SOURCES) {
    const url = `${base}/${slug}.svg`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, {
        signal: controller.signal,
        headers: { "user-agent": "openattacks-logo-fetcher/1.0" },
      });
      if (!response.ok) {
        errors.push(`${base}: HTTP ${response.status}`);
        continue;
      }
      const svg = await response.text();
      if (!svg.includes("<svg")) {
        errors.push(`${base}: not an SVG`);
        continue;
      }
      return colorizeSimpleIcon(svg, BRAND_COLORS[slug]);
    } catch (error) {
      errors.push(`${base}: ${error.message}`);
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`No source for ${slug} (${errors.join("; ")})`);
}

/** @deprecated kept for callers; brand colorization replaces white tinting. */
export function tintLogoSvg(svg, hex = "#ffffff") {
  return colorizeSimpleIcon(svg, hex);
}

export async function writeLogo(slug, { force = false } = {}) {
  ensureLogoDir();
  const dest = join(LOGO_DIR, `${slug}.svg`);
  if (!force && existsSync(dest)) return { slug, path: dest, skipped: true };

  if (MULTICOLOR_SVGS[slug]) {
    writeFileSync(dest, `${MULTICOLOR_SVGS[slug].trim()}\n`);
    return { slug, path: dest, skipped: false, source: "multicolor" };
  }

  const svg = await fetchSimpleIcon(slug);
  writeFileSync(dest, `${svg.trim()}\n`);
  return { slug, path: dest, skipped: false, source: "simple-icons" };
}

export function readPresentation(id, directory) {
  const file = join(directory, `${id}.json`);
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, "utf8"));
}

export function writePresentation(id, data, directory) {
  const file = join(directory, `${id}.json`);
  writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`);
}

/**
 * Suggest impact / card_title when absent. Conservative: short, factual.
 * Pass { refresh: true } to replace prior auto-style card fields.
 */
export function suggestCardFields(
  attack,
  presentation = {},
  { refresh = false } = {},
) {
  const next = { ...presentation };
  if (!Object.hasOwn(next, "logo") || next.logo === undefined) {
    const slug = inferLogoSlug(attack, presentation);
    if (slug) next.logo = slug;
  }
  if (refresh || !next.card_title?.trim()) {
    next.card_title = (presentation.title || attack.name || "")
      .replace(/^[^:]{2,48}:\s+/, "")
      .split(/\s+/)
      .slice(0, 4)
      .join(" ");
  }
  if (refresh || !next.impact?.trim()) {
    next.impact = presentation.evidence === "vulnerability"
      ? "Vulnerability"
      : presentation.evidence === "research"
        ? "Research"
        : "AI-enabled attack";
  }
  if (refresh || !next.card_kind) {
    next.card_kind = inferCardKind(attack, presentation);
  }
  return next;
}

export function inferCardKind(attack, presentation = {}) {
  if (presentation.card_kind) return presentation.card_kind;
  const text = [
    presentation.title,
    attack.name,
    attack.technique_summary,
    attack.victims_and_sectors,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
  if (presentation.evidence === "research" || presentation.evidence === "finding")
    return "research";
  if (presentation.evidence === "provider" || presentation.evidence === "analysis")
    return "research";
  if (/supply.?chain|typosquat|rotsquat|slopsquat|pypi|npm|hugging\s*face|skills\.sh/.test(text))
    return "ecosystem";
  if (/\baof\b|artex|cyberstrike|oktos|hermes|agentic offensive|mcp gateway|mooncrack/.test(text))
    return "tooling";
  if (/breach|suspend|webshell|compromis|incident|victim/.test(text))
    return "incident";
  if (presentation.evidence === "vulnerability") return "research";
  if (presentation.evidence === "campaign") return "tooling";
  return "research";
}

export function verifyBundledLogos(slugs) {
  const ok = [];
  const missing = [];
  for (const slug of slugs) {
    if (logoFileExists(slug)) ok.push(slug);
    else missing.push(slug);
  }
  return { ok, missing };
}
