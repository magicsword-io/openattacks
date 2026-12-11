import test from "node:test";
import assert from "node:assert/strict";
import { prepareIndex, searchIndex, tokenize } from "../src/lib/site-search.mjs";

const index = prepareIndex([
  { type: "attack", title: "ARTEX campaign against financial firms", url: "/a/", date: "2026-12-02", alt: ["artex-sophos"], text: "Azure AI key proxy" },
  { type: "attack", title: "Older ARTEX benchmark escape", url: "/b/", date: "2026-01-02", alt: [], text: "" },
  { type: "actor", title: "Sapphire Sleet", url: "/s/", alt: ["BlueNoroff", "APT38"], text: "North Korea" },
  { type: "tool", title: "ARTEX", url: "/t/", alt: ["artex"], text: "agentic offensive framework" },
  { type: "doc", title: "Install the openattacks skill", url: "/use/", alt: ["install claude cursor"], text: "" },
]);

test("every token must match and title hits rank first", () => {
  const { groups, order } = searchIndex(index, "artex");
  assert.equal(order[0], "tool");
  assert.deepEqual(groups.attack.map((entry) => entry.url), ["/a/", "/b/"]);
  assert.equal(searchIndex(index, "artex nothing-here").order.length, 0);
});

test("aliases find actors and keywords find docs", () => {
  assert.equal(searchIndex(index, "bluenoroff").groups.actor[0].title, "Sapphire Sleet");
  const docs = searchIndex(index, "cursor");
  assert.deepEqual(docs.order, ["doc"]);
});

test("totals count past the per-group limit", () => {
  const { groups, totals } = searchIndex(index, "artex", { limit: 1 });
  assert.equal(groups.attack.length, 1);
  assert.equal(totals.attack, 2);
});

test("tokenize keeps dotted technique ids and drops punctuation", () => {
  assert.deepEqual(tokenize("AML.T0016, Sapphire!"), ["aml.t0016", "sapphire"]);
});

test("a profile outranks an attack whose title starts the same way", () => {
  const ranked = prepareIndex([
    { type: "attack", title: "Sapphire Sleet backdoors npm packages", url: "/a/", date: "2026-06-17", alt: [], text: "" },
    { type: "actor", title: "Sapphire Sleet", url: "/s/", alt: [], text: "" },
  ]);
  assert.deepEqual(searchIndex(ranked, "sapphire").order, ["actor", "attack"]);
});
