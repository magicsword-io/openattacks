import test from "node:test";
import assert from "node:assert/strict";
import {
  emblemColor,
  emblemSVG,
  emblemSpec,
  monogram,
} from "../src/lib/actor-emblem.mjs";
import {
  actorMatches,
  actorQuery,
  filtersFromHeatCell,
  sortActors,
} from "../src/lib/actor-grid.mjs";
import {
  actorCard,
  relatedActors,
  techniqueRollup,
} from "../src/lib/actor-profile.mjs";

test("a profile with no nation stays blank instead of Unattributed", () => {
  const card = actorCard(
    { id: "example", name: "Example", sources: [{ url: "https://example.com/a" }] },
    [],
  );
  assert.equal(card.nation, "");
});

test("emblems are deterministic and use the nation palette", () => {
  const china = emblemSVG("apt41", "APT41", "China");
  assert.equal(china, emblemSVG("apt41", "APT41", "China"));
  assert.notEqual(china, emblemSVG("apt28", "APT28", "Russia"));
  assert.match(china, /#0072B2/i);
  assert.match(emblemSVG("3am", "3AM", "Unattributed"), /#8b939e/i);
  assert.match(emblemSVG("other-actor", "Other Actor", "Other"), /#8b939e/i);
  assert.doesNotMatch(
    emblemSVG("other-actor", "Other Actor", "Other"),
    /#009E73/i,
  );
  assert.match(emblemSVG("hint", "Language Hint", "Language hint"), /#D55E00/i);
  assert.equal(emblemColor("Russia"), "#56B4E9");
  assert.equal(monogram("APT28"), "A2");
  assert.equal(monogram("VAPOR PANDA"), "VP");
  const spec = emblemSpec("apt28", "APT28", "Russia");
  assert.equal(emblemSpec("apt28", "APT28", "Russia").shape, spec.shape);
  assert.equal(emblemSpec("apt28", "APT28", "Russia").pattern, spec.pattern);
});

test("actor grid filters, sort, and heatmap cells share one URL state", () => {
  const cards = [
    {
      id: "apt28",
      name: "APT28",
      aliases: ["Fancy Bear"],
      nation: "Russia",
      motivation: "nation-state",
      roles: ["llm_generated_malware"],
      tiers: ["4"],
      categories: ["malware-tooling-dev"],
      count: 2,
      last: "2025-07-01",
    },
    {
      id: "3am",
      name: "3AM",
      aliases: [],
      nation: "Unattributed",
      motivation: "cybercrime",
      roles: ["llm_generated_malware"],
      tiers: ["1"],
      categories: [],
      count: 1,
      last: "2026-01-01",
    },
  ];
  assert.equal(
    actorMatches(cards[0], { q: "fancy", nation: "Russia", role: "" }),
    true,
  );
  assert.equal(actorMatches(cards[0], { q: "fancy", nation: "China" }), false);
  assert.equal(
    actorMatches(cards[1], { role: "llm_generated_malware", tier: "1" }),
    true,
  );
  assert.equal(actorMatches(cards[1], { category: "malware-tooling-dev" }), false);
  assert.deepEqual(
    sortActors(cards, "attacks").map((card) => card.id),
    ["apt28", "3am"],
  );
  assert.deepEqual(
    sortActors(cards, "name").map((card) => card.id),
    ["3am", "apt28"],
  );
  assert.deepEqual(
    sortActors(cards, "recent").map((card) => card.id),
    ["3am", "apt28"],
  );
  const params = actorQuery({
    q: "bear",
    nation: "Russia",
    role: "llm_generated_malware",
    sort: "attacks",
  });
  assert.equal(params.get("sort"), null);
  assert.equal(params.get("nation"), "Russia");
  assert.deepEqual(filtersFromHeatCell("China", "ai_agent_or_mcp_as_target"), {
    nation: "China",
    role: "ai_agent_or_mcp_as_target",
  });
});

test("actor profiles roll up attacks, techniques, and related actors", () => {
  const apt28 = {
    id: "apt28",
    name: "APT28",
    aliases: ["Fancy Bear"],
    nation: "Russia",
    motivation: "nation-state",
    sources: [{ url: "https://example.com/a", publisher: "CERT-UA" }],
    linked_attacks: ["one"],
  };
  const muddy = {
    id: "temp-zagros",
    name: "TEMP.Zagros",
    nation: "Iran",
    sources: [],
    linked_attacks: ["one"],
  };
  const attacks = [
    {
      id: "one",
      name: "Shared report",
      date_reported: "2025-07-18",
      ai_role: "llm_generated_malware",
      tags: ["malware-tooling-dev", "notion-import"],
      attribution: {
        nation: "Russia",
        nation_hint: "Russian-language prompts",
        actors: [
          { id: "apt28", name: "APT28" },
          { id: "temp-zagros", name: "TEMP.Zagros" },
        ],
      },
      atlas_techniques: [{ id: "AML.T0102" }, { id: "AML.T0102" }],
      technique_summary: "Notes mention AML.T0016 and also T1059.001.",
      frameworks: ["cairn"],
      detections: [{ notes: "T1059.001 again, plus T1059.001" }],
    },
  ];
  const card = actorCard(apt28, attacks);
  assert.equal(card.count, 1);
  assert.equal(card.first, "2025-07-18");
  assert.deepEqual(card.categories, ["malware-tooling-dev"]);
  assert.deepEqual(card.hints, ["Russian-language prompts"]);
  assert.match(card.spark, /2025-07/);
  const techniques = techniqueRollup(attacks);
  assert.deepEqual(techniques.atlas, [{ id: "AML.T0102", count: 1 }]);
  assert.deepEqual(techniques.attck, [{ id: "T1059.001", count: 1 }]);
  const related = relatedActors(apt28, [apt28, muddy], attacks);
  assert.equal(related[0].id, "temp-zagros");
  assert.match(related[0].reasons.join(" "), /same attack/);
  assert.match(related[0].reasons.join(" "), /cairn/);
});
