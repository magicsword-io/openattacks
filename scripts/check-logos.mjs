#!/usr/bin/env node
/**
 * Validate bundled logos and report missing optional logos for recent entries.
 *
 * Exit codes:
 *   0 — bundled logo references resolve (missing optional logos are notices only)
 *   1 — a presentation.logo points at a missing/broken asset, or invalid shape
 *
 * Usage:
 *   node scripts/check-logos.mjs [--as-of YYYY-MM-DD] [--limit 30] [--json]
 */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { readCatalog } from "./lib/catalog.mjs";
import { readAnnotations } from "../src/lib/annotations.mjs";
import {
  LOGO_DIR,
  selectLast30Days,
  formatRangeFooter,
  inferLogoSlug,
  logoFileExists,
} from "../src/lib/last-30-days-core.mjs";

function parseArgs(argv) {
  const opts = { asOf: undefined, limit: 30, json: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--as-of") opts.asOf = argv[++i];
    else if (arg === "--limit") opts.limit = Number(argv[++i]);
    else if (arg === "--json") opts.json = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/check-logos.mjs [--as-of YYYY-MM-DD] [--limit 30] [--json]",
      );
      process.exit(0);
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function presentationLogoErrors(id, presentation) {
  const errors = [];
  if (!("logo" in presentation) || presentation.logo == null) return errors;
  if (typeof presentation.logo !== "string") {
    errors.push(`${id}: logo must be a string or null`);
    return errors;
  }
  if (!presentation.logo.trim()) {
    // Empty string is allowed as an explicit monogram opt-out.
    return errors;
  }
  if (!/^[a-z0-9]+(?:[.-][a-z0-9]+)*$/.test(presentation.logo)) {
    errors.push(
      `${id}: logo slug must be lowercase alphanumeric with . or - separators`,
    );
  }
  for (const field of ["card_title", "impact"]) {
    if (!(field in presentation) || presentation[field] == null) continue;
    if (typeof presentation[field] !== "string" || !presentation[field].trim())
      errors.push(`${id}: ${field} must be a non-empty string when set`);
  }
  if (
    typeof presentation.logo === "string" &&
    presentation.logo.trim() &&
    !logoFileExists(presentation.logo.trim())
  ) {
    errors.push(
      `${id}: logo "${presentation.logo}" is set but public/logos/${presentation.logo}.{svg,png,webp} is missing`,
    );
  }
  return errors;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { entries, errors: catalogErrors } = readCatalog();
  const presentations = readAnnotations("presentation");
  const hardErrors = [...catalogErrors];

  if (existsSync(LOGO_DIR)) {
    for (const name of readdirSync(LOGO_DIR)) {
      if (name === "README.md" || name.startsWith(".")) continue;
      if (!/\.(svg|png|webp)$/i.test(name)) {
        hardErrors.push(`public/logos/${name}: unsupported logo extension`);
        continue;
      }
      const path = join(LOGO_DIR, name);
      if (!statSync(path).isFile()) continue;
      if (statSync(path).size < 32)
        hardErrors.push(`public/logos/${name}: file looks empty`);
      if (name.endsWith(".svg")) {
        const text = readFileSync(path, "utf8");
        if (!/<svg[\s>]/i.test(text))
          hardErrors.push(`public/logos/${name}: not a valid SVG`);
      }
    }
  }

  for (const [id, presentation] of Object.entries(presentations))
    hardErrors.push(...presentationLogoErrors(id, presentation));

  const attacks = entries.map((entry) => entry.data);
  const { selected, range, totalInWindow } = selectLast30Days(attacks, {
    asOf: opts.asOf,
    limit: opts.limit,
    presentations,
    confirmedOnly: true,
  });

  const missingOptional = [];
  for (const attack of selected) {
    const presentation = presentations[attack.id] || {};
    const slug = inferLogoSlug(attack, presentation);
    if (!slug) {
      missingOptional.push({
        id: attack.id,
        reason: "no logo inferred; monogram fallback will be used",
      });
      continue;
    }
    if (!logoFileExists(slug)) {
      missingOptional.push({
        id: attack.id,
        slug,
        reason: `optional logo "${slug}" not bundled`,
      });
    }
  }

  const report = {
    window: formatRangeFooter(range),
    selected: selected.length,
    totalInWindow,
    bundled:
      existsSync(LOGO_DIR) ?
        readdirSync(LOGO_DIR).filter((n) => /\.(svg|png|webp)$/i.test(n)).length
      : 0,
    hardErrors,
    missingOptional,
  };

  if (opts.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(
      `Logo check · ${report.window} · ${report.selected}/${report.totalInWindow} selected · ${report.bundled} bundled files`,
    );
    if (hardErrors.length) {
      console.error("Errors:");
      for (const error of hardErrors) console.error(`  • ${error}`);
    }
    if (missingOptional.length) {
      console.log("Missing optional logos (non-blocking):");
      for (const item of missingOptional)
        console.log(
          `  • ${item.id}${item.slug ? ` → ${item.slug}` : ""} — ${item.reason}`,
        );
    } else {
      console.log("All selected entries have a bundled logo or monogram-only fallback.");
    }
  }

  if (hardErrors.length) process.exitCode = 1;
  else process.exitCode = 0;
}

try {
  main();
} catch (error) {
  console.error(error);
  process.exitCode = 1;
}
