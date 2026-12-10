import { compilePostgresQuery, InputError } from "./query.ts";

const DAY = 86_400_000;
const isoPattern =
  /^(\d{4})-(\d{2})-(\d{2})T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,3})?)?(?:Z|[+-]\d{2}:\d{2})$/;

type Anchor = { timestamp: string; id: string };
export type SearchWindow = Readonly<{ from: string; to: string }>;
export const catalogs = ["lolbas", "lolrmm", "gtfobins"] as const;
export type Catalog = (typeof catalogs)[number];

function utc(value: string): string {
  const match = isoPattern.exec(value);
  const millis = Date.parse(value);
  if (!match || !Number.isFinite(millis))
    throw new InputError("Use ISO dates with an explicit timezone.");
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (
    year < 2000 ||
    year > 2099 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > new Date(Date.UTC(year, month, 0)).getUTCDate()
  ) {
    throw new InputError("Search date is not valid.");
  }
  return new Date(millis).toISOString();
}

// `defaults` is the dataset's opening window (registry defaultWindow), used
// when the request names no `from` or `to`.
export function searchInput(url: URL, defaults: SearchWindow) {
  const q = url.searchParams.get("q") ?? "";
  const from = utc(url.searchParams.get("from") ?? defaults.from);
  const to = utc(url.searchParams.get("to") ?? defaults.to);
  const span = Date.parse(to) - Date.parse(from);
  if (span <= 0 || span > 31 * DAY)
    throw new InputError("Choose a positive time window of 31 days or less.");
  const rawLimit = url.searchParams.get("limit") ?? "50";
  if (
    !/^\d{1,3}$/.test(rawLimit) ||
    Number(rawLimit) < 1 ||
    Number(rawLimit) > 100
  )
    throw new InputError("Page size must be between 1 and 100.");
  const limit = Number(rawLimit);
  const encoded = url.searchParams.get("cursor");
  let anchor: Anchor | undefined;
  if (encoded !== null) {
    try {
      if (!/^[\w-]{1,256}$/.test(encoded)) throw new Error();
      const decoded = JSON.parse(
        Buffer.from(encoded, "base64url").toString("utf8"),
      );
      if (
        typeof decoded.timestamp !== "string" ||
        typeof decoded.id !== "string" ||
        !/^[1-9][0-9]{0,4}-[1-9][0-9]{0,18}$/.test(decoded.id)
      )
        throw new Error();
      anchor = { timestamp: utc(decoded.timestamp), id: decoded.id };
      if (anchor.timestamp < from || anchor.timestamp >= to) throw new Error();
    } catch {
      throw new InputError(
        "Pagination cursor is invalid for this time window.",
      );
    }
  }
  const bucketSeconds =
    [60, 120, 300, 600, 900, 1800, 3600, 7200, 21600, 43200, 86400].find(
      (b) => span / (b * 1000) <= 100,
    ) ?? 86400;
  // Reject malformed queries here so every route answers them with 400. The
  // engine compiles the same text again into its own bound SQL.
  compilePostgresQuery(q);
  const processName = url.searchParams.get("process_name");
  if (processName !== null) {
    if (
      !processName.trim() ||
      processName.length > 512 ||
      /[\u0000-\u001f\u007f]/.test(processName)
    )
      throw new InputError("Provide a valid process name.");
  }
  const catalog = url.searchParams.get("catalog");
  if (catalog !== null && !catalogs.includes(catalog as Catalog))
    throw new InputError("Choose a supported enrichment catalog.");
  return {
    rawQuery: q,
    processName: processName?.trim() ?? null,
    from,
    to,
    limit,
    anchor,
    bucketSeconds,
    catalog: catalog as Catalog | null,
  };
}

export type SearchArgs = ReturnType<typeof searchInput>;
