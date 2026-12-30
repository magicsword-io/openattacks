#!/usr/bin/env node
/**
 * Fetch optional logos for the rolling last-30-days window (and core ecosystem set).
 *
 * Usage:
 *   node scripts/fetch-logos.mjs [--as-of YYYY-MM-DD] [--limit 30] [--write-presentation] [--force]
 *
 * Logos land in public/logos/<slug>.svg. Presentation sidecars may gain optional
 * logo / card_title / impact fields when --write-presentation is set.
 */

import { fileURLToPath } from "node:url";
import { readCatalog } from "./lib/catalog.mjs";
import { readAnnotations } from "../src/lib/annotations.mjs";
import {
  selectLast30Days,
  formatRangeFooter,
  inferLogoSlug,
  logoFileExists,
} from "../src/lib/last-30-days-core.mjs";
import {
  CORE_LOGO_SLUGS,
  writeLogo,
  suggestCardFields,
  writePresentation,
  ensureLogoDir,
} from "./lib/logos.mjs";

function parseArgs(argv) {
  const opts = {
    asOf: undefined,
    limit: 30,
    writePresentation: false,
    refreshCards: false,
    force: false,
    quiet: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--as-of") opts.asOf = argv[++i];
    else if (arg === "--limit") opts.limit = Number(argv[++i]);
    else if (arg === "--write-presentation") opts.writePresentation = true;
    else if (arg === "--refresh-cards") opts.refreshCards = true;
    else if (arg === "--force") opts.force = true;
    else if (arg === "--quiet") opts.quiet = true;
    else if (arg === "--help" || arg === "-h") {
      console.log(`Usage: node scripts/fetch-logos.mjs [options]
  --as-of YYYY-MM-DD   End of the rolling window (default: today UTC)
  --limit N            Cap selected attacks (default: 30)
  --write-presentation Update optional logo/card fields on presentation JSON
  --refresh-cards      Rewrite card_title/impact even when already set
  --force              Re-download logos even when present
  --quiet              Less console output`);
      process.exit(0);
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  ensureLogoDir();
  const { entries, errors } = readCatalog();
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
    return;
  }
  const attacks = entries.map((entry) => entry.data);
  const presentations = readAnnotations("presentation");
  const { selected, range, totalInWindow, totalQualified } = selectLast30Days(
    attacks,
    {
      asOf: opts.asOf,
      limit: opts.limit,
      presentations,
      confirmedOnly: true,
    },
  );

  if (!opts.quiet) {
    console.log(
      `Last-30-days window ${formatRangeFooter(range)}: ${totalQualified} confirmed of ${totalInWindow} entries, selecting ${selected.length}.`,
    );
  }

  const wanted = new Set(CORE_LOGO_SLUGS);
  for (const attack of selected) {
    const presentation = presentations[attack.id] || {};
    const slug = inferLogoSlug(attack, presentation);
    if (slug) wanted.add(slug);
  }

  const fetched = [];
  const failed = [];
  for (const slug of [...wanted].sort()) {
    try {
      const result = await writeLogo(slug, { force: opts.force });
      fetched.push(result);
      if (!opts.quiet)
        console.log(
          result.skipped ? `  keep  ${slug}` : `  fetch ${slug}`,
        );
    } catch (error) {
      failed.push({ slug, error: error.message });
      if (!opts.quiet) console.warn(`  miss  ${slug}: ${error.message}`);
    }
  }

  if (opts.writePresentation) {
    const directory = fileURLToPath(
      new URL("../src/data/presentation/", import.meta.url),
    );
    for (const attack of selected) {
      const current = presentations[attack.id];
      if (!current) continue;
      const next = suggestCardFields(attack, current, {
        refresh: opts.refreshCards,
      });
      // Only persist logo when the asset is actually bundled.
      if (next.logo) {
        try {
          await writeLogo(next.logo, { force: false });
        } catch {
          delete next.logo;
        }
        if (next.logo && !logoFileExists(next.logo)) delete next.logo;
      }
      const changed =
        next.logo !== current.logo ||
        next.card_title !== current.card_title ||
        next.impact !== current.impact;
      if (changed) {
        writePresentation(attack.id, next, directory);
        presentations[attack.id] = next;
        if (!opts.quiet) console.log(`  annotate ${attack.id}`);
      }
    }
  }

  console.log(
    `Logos: ${fetched.filter((f) => !f.skipped).length} fetched, ${fetched.filter((f) => f.skipped).length} kept, ${failed.length} unavailable.`,
  );
  if (failed.length) {
    console.log(
      "Unavailable (optional): " + failed.map((f) => f.slug).join(", "),
    );
  }

  // Refresh the Astro-facing manifest whenever logos change.
  const { spawnSync } = await import("node:child_process");
  const manifest = spawnSync(
    process.execPath,
    [fileURLToPath(new URL("./build-logo-manifest.mjs", import.meta.url))],
    { stdio: "inherit" },
  );
  if (manifest.status) process.exitCode = manifest.status;
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
