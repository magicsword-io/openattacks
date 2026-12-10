import { strict as assert } from "node:assert";
import { test } from "node:test";
import { GET } from "../../api/datasets.ts";
import {
  caseSearchHref,
  caseSearchWindow,
} from "../../src/lib/datasets/case-navigation.ts";
import { labMilestones } from "../../src/lib/datasets/correlation.ts";
import { versionedSearchInput } from "../../src/lib/datasets/export.ts";
import {
  openingMove,
  openingMoveMilestones,
  openingMoves,
} from "../../src/lib/datasets/opening-move.ts";
import { getDataset } from "../../src/lib/datasets/registry.ts";

test("MZ-OPEN-01 keeps replay timing and evidence context consistent", () => {
  const [contact, backup, firstAlert, backupAlert] = openingMoveMilestones.map(
    ({ at }) => Date.parse(at),
  );
  assert.equal(backup! - contact!, 30_000);
  assert.equal(backupAlert! - backup!, 189_000);
  assert.ok(firstAlert! > backup! && firstAlert! < backupAlert!);
  for (const marker of openingMoveMilestones.slice(0, 3)) {
    assert.equal(
      labMilestones.find(({ id }) => id === marker.id)?.at,
      marker.at,
    );
  }
  const context = new URL(openingMove.contextApiPath, "https://example.test");
  const dataset = getDataset("artex-mizan-chain")!;
  assert.equal(context.pathname, "/api/datasets/artex-mizan-chain/events");
  const query = versionedSearchInput(context, dataset.defaultWindow);
  assert.equal(query.from, openingMove.window.from);
  assert.equal(query.to, openingMove.window.to);
  assert.ok(
    Date.parse(query.from) < contact! && Date.parse(query.to) > backupAlert!,
  );
});

test("MZ-OPEN-02 exposes attributed case notes without retrieving events or overstating HTTP evidence", async () => {
  assert.equal(
    openingMove.briefApiPath,
    "/api/datasets/artex-mizan-chain/opening-move",
  );
  const response = await GET(
    new Request("https://example.test" + openingMove.briefApiPath),
  );
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("Cache-Control"), "public, max-age=300");
  const brief = await response.json();
  assert.deepEqual(brief, openingMove);
  assert.equal(brief.provenance, "publisher-reported");
  assert.equal(brief.questions[0].status, "not-established");
  assert.equal(brief.questions[2].status, "not-established");
  assert.match(
    brief.publicCoverage,
    /Application Gateway and IIS access records, but not the prompt/,
  );
  assert.match(brief.publicCoverage, /alone cannot confirm the full download/);
  assert.doesNotMatch(brief.reviewSteps[0].text, /gated/);
  assert.equal(Object.hasOwn(brief, "events"), false);
});

test("MZ-OPEN-03 case links open the search on the linked UTC window", () => {
  const searchPath = "/openattacks/datasets/artex-mizan-chain/";
  const link = new URL(
    caseSearchHref(openingMove.window, searchPath),
    "https://example.test",
  );
  assert.equal(link.pathname, searchPath);
  assert.equal(link.hash, "#query-title");
  assert.deepEqual(caseSearchWindow(link.searchParams), openingMove.window);
  const invalid = new URLSearchParams({
    from: "2026-02-30T18:45:00.000Z",
    to: openingMove.window.to,
  });
  assert.equal(caseSearchWindow(invalid), null);
  assert.equal(
    caseSearchWindow(
      new URLSearchParams({
        from: openingMove.window.to,
        to: openingMove.window.from,
      }),
    ),
    null,
  );
});

test("every opening-move brief belongs to a registry dataset", () => {
  for (const id of Object.keys(openingMoves)) {
    assert.ok(getDataset(id), id);
    assert.ok(
      openingMoves[id]!.briefApiPath.startsWith(`/api/datasets/${id}/`),
    );
  }
});
