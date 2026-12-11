import { strict as assert } from "node:assert";
import { existsSync } from "node:fs";
import { test } from "node:test";
import {
  caseStudyLabel,
  datasets,
  featuredDataset,
  getDataset,
} from "../../src/lib/datasets/registry.ts";
import { searchInput } from "../../src/lib/datasets/search.ts";

const iso = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
const root = new URL("../../", import.meta.url);

test("dataset IDs are unique URL slugs and case studies are numbered in order", () => {
  assert.ok(datasets.length > 0);
  assert.equal(new Set(datasets.map(({ id }) => id)).size, datasets.length);
  datasets.forEach((dataset, index) => {
    assert.match(dataset.id, /^[a-z0-9][a-z0-9-]{0,63}$/);
    assert.equal(dataset.caseStudy, index + 1, dataset.id);
    assert.equal(getDataset(dataset.id), dataset);
  });
  assert.ok(datasets.includes(featuredDataset));
  assert.equal(getDataset("unknown"), undefined);
  assert.equal(getDataset("__proto__"), undefined);
  assert.equal(caseStudyLabel(featuredDataset), "Case study 01");
  assert.equal(caseStudyLabel({ caseStudy: 12 }), "Case study 12");
});

test("each dataset opens on a valid search window inside its period", () => {
  for (const dataset of datasets) {
    const { period, defaultWindow } = dataset;
    for (const value of [
      period.start,
      period.end,
      defaultWindow.from,
      defaultWindow.to,
    ]) {
      assert.match(value, iso, dataset.id);
    }
    assert.ok(Date.parse(period.start) < Date.parse(period.end), dataset.id);
    assert.ok(
      Date.parse(defaultWindow.from) >= Date.parse(period.start),
      dataset.id,
    );
    assert.ok(
      Date.parse(defaultWindow.to) <= Date.parse(period.end),
      dataset.id,
    );
    // The explorer's first search must be accepted as is.
    const args = searchInput(new URL("http://localhost/"), defaultWindow);
    assert.equal(args.from, new Date(defaultWindow.from).toISOString());
    assert.equal(args.to, new Date(defaultWindow.to).toISOString());
  }
});

test("registry metadata is public and well formed", () => {
  for (const dataset of datasets) {
    assert.match(dataset.revision, /^[a-f0-9]{40}$/, dataset.id);
    assert.ok(
      Number.isInteger(dataset.stats.events) && dataset.stats.events > 0,
    );
    assert.match(dataset.stats.asOf, /^\d{4}-\d{2}-\d{2}$/);
    for (const url of [
      dataset.license.url,
      ...(dataset.author.url ? [dataset.author.url] : []),
      ...dataset.sources.map((source) => source.url),
    ]) {
      assert.equal(new URL(url).protocol, "https:", url);
    }
    for (const tool of dataset.tools) {
      assert.ok(
        existsSync(new URL(`tools/${tool}.yaml`, root)),
        `tools/${tool}.yaml`,
      );
    }
    for (const attack of dataset.attacks) {
      assert.ok(
        existsSync(new URL(`attacks/${attack}.yaml`, root)),
        `attacks/${attack}.yaml`,
      );
    }
    const { supabaseUrl, readerRole, urlEnv, caEnv } = dataset.database;
    assert.match(supabaseUrl, /^https:\/\/[a-z0-9]{20}\.supabase\.co$/);
    assert.match(readerRole, /^[a-z_][a-z0-9_]*$/);
    assert.match(urlEnv, /^[A-Z][A-Z0-9_]*$/);
    assert.match(caEnv, /^[A-Z][A-Z0-9_]*$/);
    assert.notEqual(urlEnv, caEnv);
    assert.ok(
      !urlEnv.startsWith("NEXT_PUBLIC_") && !urlEnv.startsWith("PUBLIC_"),
    );
  }
  // Names only: no connection strings, keys or certificates.
  assert.doesNotMatch(
    JSON.stringify(datasets),
    /postgres(?:ql)?:\/\/|sb_secret_|sb_publishable_|eyJ[A-Za-z0-9_-]{10,}|-----BEGIN/,
  );
});
