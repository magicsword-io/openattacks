import type { LogFamily } from "./log-family.ts";

export type SearchFacet = {
  value: string;
  count: number;
  source?: string;
  dataset?: string;
  family?: LogFamily;
};

// GROUPING sets one bit for each absent key. The counts query groups by
// bucket, host, process, source, catalog names, type, dataset, code, family in
// that order.
export const aggregateKind = {
  bucket: 255,
  host: 383,
  process: 447,
  source: 479,
  catalog: 495,
  type: 503,
  dataset: 475,
  code: 473,
  family: 510,
  total: 511,
};
