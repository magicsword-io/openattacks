#!/usr/bin/env node
/**
 * Generate a social-ready PNG for the rolling last-30-days AI attacks graphic.
 *
 * Usage:
 *   node scripts/generate-last-30-days.mjs [--as-of YYYY-MM-DD] [--limit 30] [--out path]
 *
 * Default output: public/last-30-days.png
 */

import {
  mkdirSync,
  writeFileSync,
  readFileSync,
  existsSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { readCatalog } from "./lib/catalog.mjs";
import { readAnnotations } from "../src/lib/annotations.mjs";
import {
  selectLast30Days,
  buildCards,
  formatRangeLabel,
  formatRangeFooter,
  gridColumns,
  LOGO_DIR,
} from "../src/lib/last-30-days-core.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DEFAULT_OUT = join(ROOT, "public", "last-30-days.png");

const ROLE_SHORT = {
  ai_agent_or_mcp_as_target: "Agent as target",
  attacker_uses_ai_as_operator: "AI as operator",
  ai_tool_as_lure: "AI tool as lure",
  llm_generated_malware: "Generated malware",
  ai_credential_theft: "Credential theft",
  other: "Other",
  ai_infra_as_c2: "AI as C2",
};

function parseArgs(argv) {
  const opts = {
    asOf: undefined,
    limit: 30,
    out: DEFAULT_OUT,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--as-of") opts.asOf = argv[++i];
    else if (arg === "--limit") opts.limit = Number(argv[++i]);
    else if (arg === "--out") opts.out = resolve(argv[++i]);
    else if (arg === "--help" || arg === "-h") {
      console.log(
        "Usage: node scripts/generate-last-30-days.mjs [--as-of YYYY-MM-DD] [--limit 30] [--out path]",
      );
      process.exit(0);
    } else throw new Error(`Unknown argument: ${arg}`);
  }
  return opts;
}

function esc(value) {
  return String(value)
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function logoDataUri(slug) {
  if (!slug) return null;
  for (const ext of [".svg", ".png", ".webp"]) {
    const path = join(LOGO_DIR, `${slug}${ext}`);
    if (!existsSync(path)) continue;
    if (ext === ".svg") {
      const svg = readFileSync(path, "utf8");
      return `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
    }
    const mime = ext === ".png" ? "image/png" : "image/webp";
    return `data:${mime};base64,${readFileSync(path).toString("base64")}`;
  }
  return null;
}

function renderHtml({ cards, range, count }) {
  const cols = gridColumns(count);
  const label = formatRangeLabel(range);
  const footerRange = formatRangeFooter(range);
  const cardHtml = cards
    .map((card) => {
      const num = String(card.index).padStart(2, "0");
      const kindId = card.kind?.id || "research";
      const uri = logoDataUri(card.logo.slug);
      const mark =
        uri ?
          `<img class="logo-img" src="${uri}" alt="" />`
        : `<span class="monogram">${esc(card.monogram)}</span>`;
      return `<article class="card" data-kind="${esc(kindId)}">
  <div class="tile">
    <span class="badge">${num}</span>
    <span class="kind kind-${esc(kindId)}">${esc(card.kind?.short || "Research")}</span>
    ${mark}
  </div>
  <h3>${esc(card.title)}</h3>
  <p>${esc(card.subtitle || card.impact)}</p>
</article>`;
    })
    .join("\n");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  @font-face {
    font-family: "Inter Tight";
    src: local("Inter Tight"), local("InterTight"), local("Arial");
    font-weight: 400 700;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body {
    width: 2400px;
    background: #f4f4f5;
    color: #18181b;
    font-family: "Inter Tight", "Helvetica Neue", Arial, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .poster {
    padding: 0 0 48px;
  }
  .brand-strip {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 32px;
    padding: 34px 72px;
    background: #101013;
    color: #f4f4f5;
  }
  .brand-lockup {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 20px 26px;
    min-width: 0;
  }
  .wordmark {
    font-size: 52px;
    font-weight: 700;
    letter-spacing: -0.06em;
    line-height: 1;
    white-space: nowrap;
  }
  .wordmark .open { color: #10b981; }
  .wordmark .attacks { color: #f4f4f5; }
  .url-pill {
    display: inline-flex;
    align-items: center;
    padding: 12px 22px;
    border-radius: 999px;
    background: #10b981;
    color: #042f2e;
    font-size: 26px;
    font-weight: 700;
    letter-spacing: -0.02em;
    line-height: 1;
    white-space: nowrap;
  }
  .credit {
    display: flex;
    align-items: baseline;
    gap: 10px;
    color: #a1a1aa;
    font-size: 20px;
    font-weight: 500;
    letter-spacing: 0.02em;
    white-space: nowrap;
  }
  .credit strong {
    color: #e4e4e7;
    font-weight: 700;
    letter-spacing: -0.02em;
  }
  .header {
    display: grid;
    grid-template-columns: 1fr auto;
    gap: 40px;
    align-items: end;
    margin: 0 72px 48px;
    padding: 40px 0 36px;
    border-bottom: 1px solid #d4d4d8;
  }
  .title {
    font-size: 64px;
    line-height: 0.95;
    font-weight: 700;
    letter-spacing: -0.04em;
    text-transform: uppercase;
  }
  .title .hl {
    display: inline-block;
    background: #10b981;
    color: #042f2e;
    padding: 4px 14px 8px;
    margin: 8px 0;
  }
  .subtitle {
    margin-top: 16px;
    font-size: 20px;
    color: #71717a;
    font-weight: 500;
    max-width: 52rem;
  }
  .legend {
    margin-top: 18px;
    display: flex;
    flex-wrap: wrap;
    gap: 10px 22px;
    font-size: 15px;
    color: #52525b;
    font-weight: 600;
  }
  .legend span::before {
    content: "";
    display: inline-block;
    width: 9px;
    height: 9px;
    border-radius: 50%;
    margin-right: 8px;
    vertical-align: middle;
  }
  .legend .l-incident::before { background: #f97316; }
  .legend .l-ecosystem::before { background: #38bdf8; }
  .legend .l-tooling::before { background: #a78bfa; }
  .legend .l-research::before { background: #94a3b8; }
  .meta {
    display: flex;
    align-items: center;
    gap: 28px;
    padding-left: 28px;
    border-left: 1px solid #d4d4d8;
    align-self: center;
  }
  .date-box {
    display: flex;
    flex-direction: column;
    gap: 6px;
    font-size: 18px;
    font-weight: 600;
    letter-spacing: 0.02em;
    white-space: nowrap;
  }
  .date-box small {
    font-size: 13px;
    font-weight: 500;
    color: #71717a;
    text-transform: uppercase;
    letter-spacing: 0.08em;
  }
  .grid,
  .footer {
    margin-left: 72px;
    margin-right: 72px;
  }
  .grid {
    display: grid;
    grid-template-columns: repeat(${cols}, minmax(0, 1fr));
    gap: 28px 24px;
  }
  .card h3 {
    margin-top: 12px;
    font-size: 22px;
    line-height: 1.2;
    letter-spacing: -0.03em;
    font-weight: 700;
  }
  .card p {
    margin-top: 4px;
    font-size: 15px;
    color: #52525b;
    font-weight: 500;
    line-height: 1.25;
  }
  .tile {
    position: relative;
    aspect-ratio: 1.55 / 1;
    background: #0c1220;
    border-radius: 4px;
    display: grid;
    place-items: center;
    overflow: hidden;
  }
  .badge {
    position: absolute;
    top: 0;
    left: 0;
    min-width: 42px;
    height: 28px;
    padding: 0 8px;
    background: #10b981;
    color: #042f2e;
    font-size: 14px;
    font-weight: 700;
    display: grid;
    place-items: center;
    letter-spacing: 0.02em;
  }
  .kind {
    position: absolute;
    top: 8px;
    right: 10px;
    font-size: 12px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
  }
  .kind-incident { color: #f97316; }
  .kind-ecosystem { color: #38bdf8; }
  .kind-tooling { color: #a78bfa; }
  .kind-research { color: #94a3b8; }
  .logo-img {
    width: 46%;
    height: 46%;
    object-fit: contain;
  }
  .monogram {
    font-size: 42px;
    font-weight: 700;
    color: #e4e4e7;
    letter-spacing: -0.04em;
  }
  .footer {
    margin-top: 40px;
    padding-top: 20px;
    border-top: 1px solid #d4d4d8;
    display: flex;
    justify-content: space-between;
    gap: 24px;
    font-size: 15px;
    color: #52525b;
  }
</style>
</head>
<body>
  <div class="poster">
    <div class="brand-strip" aria-label="OpenAttacks">
      <div class="brand-lockup">
        <div class="wordmark"><span class="open">Open</span><span class="attacks">Attacks</span></div>
        <span class="url-pill">openattacks.ai</span>
      </div>
      <div class="credit">by <strong>MagicSword</strong></div>
    </div>
    <header class="header">
      <div>
        <h1 class="title">
          ${count} Confirmed<br />
          <span class="hl">AI Incidents</span><br />
          &amp; Affected Orgs
        </h1>
        <p class="subtitle">Last 30 days · org / SaaS breaches and live ecosystem / supply-chain compromises only. Research blogs and unexploited tooling filtered out.</p>
        <div class="legend">
          <span class="l-incident">Org incident</span>
          <span class="l-ecosystem">Ecosystem / supply chain</span>
        </div>
      </div>
      <div class="meta">
        <div class="date-box">
          <small>Report window</small>
          <span>${esc(label)}</span>
        </div>
      </div>
    </header>
    <section class="grid">
      ${cardHtml}
    </section>
    <footer class="footer">
      <span>${count} confirmed incidents · Rolling 30-day window · Not a severity ranking</span>
      <span>Reports ${esc(footerRange)}</span>
    </footer>
  </div>
</body>
</html>`;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { entries, errors } = readCatalog();
  if (errors.length) {
    console.error(errors.join("\n"));
    process.exitCode = 1;
    return;
  }
  const presentations = readAnnotations("presentation");
  const roles = Object.fromEntries(
    Object.entries(ROLE_SHORT).map(([id, short]) => [id, { short }]),
  );
  const { selected, range, totalInWindow, totalQualified } = selectLast30Days(
    entries.map((e) => e.data),
    {
      asOf: opts.asOf,
      limit: opts.limit,
      presentations,
      confirmedOnly: true,
    },
  );
  const cards = buildCards(selected, presentations, roles, "/");
  const html = renderHtml({
    cards,
    range,
    count: cards.length,
  });

  const tmpHtml = join(ROOT, ".cache", "last-30-days-poster.html");
  mkdirSync(dirname(tmpHtml), { recursive: true });
  writeFileSync(tmpHtml, html);

  // Tall enough for the brand strip plus dynamic card counts.
  const rows = Math.max(1, Math.ceil(cards.length / gridColumns(cards.length)));
  const viewportHeight = Math.min(3800, 1000 + rows * 280);

  const browser = await chromium.launch({ headless: true });
  try {
    const page = await browser.newPage({
      viewport: { width: 2400, height: viewportHeight },
      deviceScaleFactor: 1,
    });
    await page.goto(pathToFileURL(tmpHtml).href, {
      waitUntil: "networkidle",
    });
    const poster = page.locator(".poster");
    await poster.waitFor();
    mkdirSync(dirname(opts.out), { recursive: true });
    await poster.screenshot({ path: opts.out, type: "png" });
  } finally {
    await browser.close();
  }

  console.log(
    `Wrote ${opts.out} (${cards.length} confirmed of ${totalQualified} qualified / ${totalInWindow} in ${formatRangeFooter(range)})`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
