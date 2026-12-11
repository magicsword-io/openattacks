import { caseStudyLabel, datasets, type DatasetConfig } from "./registry.ts";

const compact = new Intl.NumberFormat("en-US", {
  notation: "compact",
  maximumFractionDigits: 1,
});
const full = new Intl.NumberFormat("en-US");
const monthDay = new Intl.DateTimeFormat("en-US", {
  month: "short",
  day: "numeric",
  timeZone: "UTC",
});
const year = new Intl.DateTimeFormat("en-US", {
  year: "numeric",
  timeZone: "UTC",
});

/** 34,799,926 -> "34.8M". */
export const compactCount = (value: number) => compact.format(value);
/** 34,799,926 -> "34,799,926". */
export const fullCount = (value: number) => full.format(value);

/** "Nov 30 – Dec 7, 2026", in UTC; both years appear when they differ. */
export function periodLabel({ start, end }: DatasetConfig["period"]) {
  const from = new Date(start);
  const to = new Date(end);
  const fromYear = year.format(from);
  const toYear = year.format(to);
  const first = monthDay.format(from);
  const last = monthDay.format(to);
  return fromYear === toYear
    ? `${first} – ${last}, ${toYear}`
    : `${first}, ${fromYear} – ${last}, ${toYear}`;
}

/** Key figures shown on dataset cards and the dataset summary. */
export function datasetStats(dataset: DatasetConfig) {
  return [
    {
      value: compactCount(dataset.stats.events),
      label: "events",
      title: `${fullCount(dataset.stats.events)} indexed events`,
    },
    {
      value: fullCount(dataset.stats.streams),
      label: "log streams",
      title: `${fullCount(dataset.stats.streams)} log streams`,
    },
    {
      value: periodLabel(dataset.period),
      label: "UTC",
      title: `First and last indexed event, ${dataset.period.start} to ${dataset.period.end}`,
    },
  ];
}

/** The slot after the last published case study, shown as "coming soon". */
export const nextCaseStudyLabel = caseStudyLabel({
  caseStudy: Math.max(0, ...datasets.map((dataset) => dataset.caseStudy)) + 1,
});
