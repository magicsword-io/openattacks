import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { readCatalog } from "../scripts/lib/catalog.mjs";
import { readAnnotations } from "../src/lib/annotations.mjs";
import {
  selectLast30Days,
  gridColumns,
  buildCards,
  cardTitle,
  cardImpact,
  cardKind,
  qualifiesForGraphic,
  inferLogoSlug,
  monogram,
  LOGO_DIR,
  CARD_KINDS,
  GRAPHIC_INCLUDE_KINDS,
} from "../src/lib/last-30-days-core.mjs";

const { entries } = readCatalog();
const attacks = entries.map((entry) => entry.data);
const presentations = readAnnotations("presentation");

test("rolling window selects confirmed incidents only (dynamic count)", () => {
  const { selected, range, totalInWindow, totalQualified } = selectLast30Days(
    attacks,
    {
      asOf: "2026-12-26",
      presentations,
      confirmedOnly: true,
    },
  );
  assert.ok(selected.length > 0);
  assert.ok(selected.length <= totalQualified);
  assert.ok(totalQualified <= totalInWindow);
  assert.equal(range.start.toISOString().slice(0, 10), "2026-11-27");
  assert.equal(range.end.toISOString().slice(0, 10), "2026-12-26");
  for (const attack of selected) {
    const kind = cardKind(attack, presentations[attack.id] || {});
    assert.ok(
      GRAPHIC_INCLUDE_KINDS.has(kind.id),
      `${attack.id} kind ${kind.id} should not be on the graphic`,
    );
  }
  for (let i = 1; i < selected.length; i++) {
    const newer = selected[i - 1].date_reported;
    const older = selected[i].date_reported;
    assert.ok(
      newer >= older ||
        (newer === older && selected[i - 1].name <= selected[i].name),
    );
  }
});

test("graphic membership requires curated incident/ecosystem card_kind", () => {
  assert.equal(
    qualifiesForGraphic(
      { name: "Microsoft observes ARTEX" },
      { card_kind: "research" },
    ),
    false,
  );
  assert.equal(
    qualifiesForGraphic(
      { name: "Mooncrack honeypot" },
      { card_kind: "tooling" },
    ),
    false,
  );
  assert.equal(
    qualifiesForGraphic({ name: "Uncurated breach text" }, {}),
    false,
  );
  assert.equal(
    qualifiesForGraphic(
      { name: "Ivanti ITSM breach" },
      { card_kind: "incident" },
    ),
    true,
  );
  assert.equal(
    qualifiesForGraphic(
      { name: "PyPI supply chain" },
      { card_kind: "ecosystem" },
    ),
    true,
  );
});

test("grid columns adapt for dynamic card counts without orphans", () => {
  assert.equal(gridColumns(1), 1);
  assert.equal(gridColumns(3), 3);
  assert.equal(gridColumns(4), 4);
  assert.equal(gridColumns(6), 3);
  assert.equal(gridColumns(8), 4);
  assert.equal(gridColumns(12), 4);
  assert.equal(gridColumns(15), 5);
  assert.equal(gridColumns(21), 3);
  assert.equal(21 % gridColumns(21), 0);
});

test("optional presentation logo fields stay optional for validation", () => {
  for (const [id, presentation] of Object.entries(presentations)) {
    assert.ok(presentation.title);
    assert.ok(presentation.summary);
    assert.ok(Array.isArray(presentation.environments));
    assert.ok(presentation.evidence);
    if (presentation.logo != null) {
      assert.equal(typeof presentation.logo, "string");
      assert.ok(presentation.logo.length);
    }
    if (presentation.card_title != null) {
      assert.equal(typeof presentation.card_title, "string");
    }
    if (presentation.impact != null) {
      assert.equal(typeof presentation.impact, "string");
    }
    if (presentation.card_kind != null) {
      assert.ok(CARD_KINDS[presentation.card_kind], id);
    }
    void id;
  }
});

test("card builders produce numbered cards with titles, kinds, and impacts", () => {
  const { selected } = selectLast30Days(attacks, {
    asOf: "2026-12-26",
    presentations,
    confirmedOnly: true,
  });
  const cards = buildCards(selected, presentations, {
    ai_agent_or_mcp_as_target: { short: "Agent as target" },
  });
  assert.equal(cards.length, selected.length);
  assert.ok(cards.length > 0);
  assert.equal(cards[0].index, 1);
  assert.ok(cards[0].title.trim());
  assert.ok(cards[0].impact.trim());
  assert.ok(cards[0].kind?.id);
  assert.ok(GRAPHIC_INCLUDE_KINDS.has(cards[0].kind.id));
  assert.ok(cards[0].subtitle.includes("·"));
  assert.ok(cards[0].monogram);
  assert.ok(cards.every((card) => card.title.length <= 28));
});

test("cardKind honors curated framing over publisher logos", () => {
  assert.equal(
    cardKind(
      { name: "Microsoft observes ARTEX" },
      { card_kind: "research", evidence: "provider" },
    ).id,
    "research",
  );
  assert.equal(
    cardKind(
      { name: "PyPI supply chain" },
      { card_kind: "ecosystem", evidence: "campaign" },
    ).id,
    "ecosystem",
  );
});

test("monogram prefers org initials over product suffixes", () => {
  assert.equal(monogram("Hugging Face"), "HF");
  assert.equal(monogram("npm"), "NP");
  assert.equal(monogram("Ivanti ITSM"), "IV");
  assert.equal(monogram("NetScaler SVM"), "NE");
  assert.equal(monogram("PostHog MCP"), "PO");
  assert.equal(monogram("DEUTZ SerDia"), "DE");
  assert.equal(monogram("NemesIIS IIS"), "NE");
  assert.equal(monogram("NemesIIS gov IIS"), "NE");
  const title = cardTitle(
    { name: "Long name" },
    { card_title: "Short Target" },
  );
  assert.equal(title, "Short Target");
  assert.equal(
    cardImpact(
      { ai_role: "ai_tool_as_lure" },
      { impact: "ClickFix lure" },
      { ai_tool_as_lure: { short: "AI tool as lure" } },
    ),
    "ClickFix lure",
  );
});

test("logo inference prefers explicit presentation.logo", () => {
  assert.equal(
    inferLogoSlug(
      { id: "x", name: "Example", org: "Example" },
      { logo: "github" },
    ),
    "github",
  );
});

test("bundled logos directory only contains supported assets when present", () => {
  if (!existsSync(LOGO_DIR)) return;
  for (const name of readdirSync(LOGO_DIR)) {
    if (name === "README.md" || name.startsWith(".")) continue;
    assert.match(name, /\.(svg|png|webp)$/i, name);
  }
  const readme = fileURLToPath(
    new URL("../public/logos/README.md", import.meta.url),
  );
  assert.ok(existsSync(readme));
});
