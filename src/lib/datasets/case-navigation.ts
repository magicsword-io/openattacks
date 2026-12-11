type Window = { from: string; to: string };

const DAY = 86_400_000;

/**
 * Link from case notes to a dataset's search page, opened on a UTC window.
 * `searchPath` is the dataset's search page, already resolved through href().
 */
export function caseSearchHref(range: Window, searchPath: string): string {
  return `${searchPath}?${new URLSearchParams(range)}#query-title`;
}

/** The UTC window a case link asked for, or null when it is not a valid one. */
export function caseSearchWindow(params: URLSearchParams): Window | null {
  const from = params.get("from");
  const to = params.get("to");
  if (!from || !to || !from.endsWith("Z") || !to.endsWith("Z")) return null;
  const start = Date.parse(from);
  const end = Date.parse(to);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start >= end ||
    end - start > 31 * DAY
  )
    return null;
  if (
    from !== new Date(start).toISOString() ||
    to !== new Date(end).toISOString()
  )
    return null;
  return { from, to };
}
