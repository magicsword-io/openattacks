// Live search for the case studies under /datasets/. Vercel runs this file as
// one Node function. vercel.json rewrites /api/datasets/<id>/<endpoint> to
// /api/datasets?route=<id>/<endpoint>, and `astro dev` mounts the same handler
// (astro.config.mjs). Pages stay static; only these JSON and download
// responses are dynamic.
import {
  datasetLicense,
  getDataset,
  type DatasetConfig,
} from "../src/lib/datasets/registry.ts";
import {
  eventExportResponse,
  eventPageResponse,
  EXPORT_MAX_ROWS,
  exportSearchInput,
  versionedSearchInput,
  withLicenseHeaders,
} from "../src/lib/datasets/export.ts";
import {
  inspectorEventId,
  readInspectorDetails,
} from "../src/lib/datasets/inspector-details.ts";
import { openingMoves } from "../src/lib/datasets/opening-move.ts";
import { InputError } from "../src/lib/datasets/query.ts";
import { searchInput } from "../src/lib/datasets/search.ts";
import {
  datasetConfigured,
  searchSupabase,
  searchSupabasePage,
  slowSearch,
  supabaseSearchState,
  SupabaseSearchUnavailable,
} from "../src/lib/datasets/supabase-search.ts";

type Handler = (
  dataset: DatasetConfig,
  url: URL,
  signal: AbortSignal,
) => Promise<Response>;
type HeaderSet = Record<string, string>;

const noStore: HeaderSet = {
  "Cache-Control": "no-store",
  "Content-Type": "application/json; charset=utf-8",
};
// Same as the versioned events API and exports (export.ts).
const privateNoStore: HeaderSet = {
  "Cache-Control": "private, no-store",
  "X-Content-Type-Options": "nosniff",
};

// Per function instance, like the middleware this replaces. A search holds up
// to two database connections, and an export reads a sample of up to 500 rows.
const concurrency = { queries: 6, exports: 1 } as const;
let activeQueries = 0;
let activeExports = 0;

const json = (body: unknown, status: number, headers: HeaderSet) =>
  Response.json(body, { status, headers });

const stateMessages = {
  "not-configured": "Live search is not configured for this deployment.",
  "awaiting-curated-dataset":
    "The search index for this dataset is not ready yet.",
} as const;

// Database errors can contain event values, queries or infrastructure
// details. Log a short code only and answer with a fixed message.
function failure(
  error: unknown,
  label: string,
  message: string,
  headers: HeaderSet,
  { slow = true } = {},
) {
  if (error instanceof InputError)
    return json({ error: error.message }, 400, headers);
  if (
    error instanceof SupabaseSearchUnavailable &&
    (error.state === "awaiting-curated-dataset" ||
      error.state === "not-configured")
  ) {
    return json(
      { dataState: error.state, error: stateMessages[error.state] },
      503,
      headers,
    );
  }
  if (
    slow &&
    error instanceof SupabaseSearchUnavailable &&
    error.code === "57014"
  )
    return json({ error: slowSearch }, 400, headers);
  const code =
    typeof error === "object" && error !== null && "code" in error
      ? String(error.code)
      : "";
  console.error(label, /^[A-Z0-9_]{1,40}$/.test(code) ? code : "UNCLASSIFIED");
  return json({ error: message }, 503, headers);
}

const endpoints: Record<string, Handler> = {
  // The explorer's search: a page of events plus counts, histogram and facets.
  async search(dataset, url, signal) {
    try {
      const result = await searchSupabase(
        dataset,
        searchInput(url, dataset.defaultWindow),
        signal,
      );
      return json(
        {
          ...result,
          license: datasetLicense(dataset),
          capabilities: {
            export: datasetConfigured(dataset),
            exportMaxRows: EXPORT_MAX_ROWS,
            mode: "public",
            catalog: true,
          },
        },
        200,
        noStore,
      );
    } catch (error) {
      return failure(
        error,
        "Dataset search unavailable",
        "Evidence search is unavailable. If the archive just started importing, try again shortly.",
        noStore,
      );
    }
  },

  // Versioned page of events (schemaVersion 2) for API clients.
  async events(dataset, url, signal) {
    try {
      const args = versionedSearchInput(url, dataset.defaultWindow);
      return eventPageResponse(
        await searchSupabasePage(dataset, args, signal),
        args,
        dataset,
      );
    } catch (error) {
      return failure(
        error,
        "Dataset events unavailable",
        "Evidence search is unavailable. Try again shortly.",
        privateNoStore,
      );
    }
  },

  // CSV or JSONL sample of up to 500 rows of the current view. No cursor.
  async export(dataset, url, signal) {
    try {
      const { args, format } = exportSearchInput(url, dataset.defaultWindow);
      return eventExportResponse(
        await searchSupabasePage(dataset, args, signal),
        args,
        format,
        dataset,
      );
    } catch (error) {
      return failure(
        error,
        "Dataset export unavailable",
        "Evidence export is unavailable. Try again shortly.",
        privateNoStore,
      );
    }
  },

  // The stored record behind one search result, parsed for the inspector.
  async event(dataset, url, signal) {
    const headers = { "Cache-Control": "no-store" };
    try {
      const result = await readInspectorDetails(
        dataset,
        inspectorEventId(url),
        signal,
      );
      return result
        ? json({ ...result, license: datasetLicense(dataset) }, 200, headers)
        : json({ error: "Event not found." }, 404, headers);
    } catch (error) {
      return failure(
        error,
        "Dataset event unavailable",
        "Event details are temporarily unavailable.",
        headers,
        { slow: false },
      );
    }
  },

  // Whether search can answer, from the database alone.
  async status(dataset, _url, signal) {
    const search = await supabaseSearchState(dataset, signal);
    const connection =
      search === "not-configured"
        ? "unconfigured"
        : search === "unavailable"
          ? "unavailable"
          : "connected";
    return json(
      { backend: "supabase", connection, search },
      connection === "connected" ? 200 : 503,
      { "Cache-Control": "public, max-age=0, s-maxage=60" },
    );
  },

  // Publisher-attributed case notes. No database query.
  async "opening-move"(dataset) {
    const brief = openingMoves[dataset.id];
    if (!brief) return notFound("This dataset has no opening-move notes.");
    return json(brief, 200, { "Cache-Control": "public, max-age=300" });
  },
};

function notFound(message: string) {
  return json({ error: message }, 404, noStore);
}

const routePattern = /^([a-z0-9][a-z0-9-]{0,63})\/([a-z][a-z-]{0,31})$/;
const prefix = "/api/datasets/";

// The rewrite passes `<dataset>/<endpoint>` as `route`. Without it (astro dev,
// or a direct request), the same value is read from the path.
function datasetRoute(url: URL) {
  const given = url.searchParams.getAll("route");
  if (given.some((value) => value !== given[0])) return null;
  const raw =
    given[0] ??
    (url.pathname.startsWith(prefix) ? url.pathname.slice(prefix.length) : "");
  const match = routePattern.exec(raw.replace(/^\/+|\/+$/g, ""));
  return match ? { datasetId: match[1]!, endpoint: match[2]! } : null;
}

function secure(response: Response) {
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "no-referrer");
  return response;
}

export async function GET(request: Request): Promise<Response> {
  if (request.method !== "GET") {
    return secure(
      json({ error: "Use GET." }, 405, { ...noStore, Allow: "GET" }),
    );
  }
  const url = new URL(request.url);
  const route = datasetRoute(url);
  if (!route) return secure(notFound("Unknown dataset endpoint."));
  const dataset = getDataset(route.datasetId);
  if (!dataset) return secure(notFound("Unknown dataset."));
  if (!Object.hasOwn(endpoints, route.endpoint))
    return secure(notFound("Unknown dataset endpoint."));

  const exporting = route.endpoint === "export";
  if (
    activeQueries >= concurrency.queries ||
    (exporting && activeExports >= concurrency.exports)
  ) {
    return secure(
      json({ error: "Dataset search is busy. Try again shortly." }, 429, {
        ...noStore,
        "Retry-After": "5",
      }),
    );
  }
  activeQueries++;
  if (exporting) activeExports++;
  try {
    // The route is addressing, not input: strict endpoints reject unknown
    // parameters, and the inspector takes exactly one. Vercel compiles the
    // rewrite to `?route=$1&path=$1`, so the captured `path` goes too.
    const input = new URL(url);
    input.searchParams.delete("route");
    input.searchParams.delete("path");
    return secure(
      withLicenseHeaders(
        await endpoints[route.endpoint]!(dataset, input, request.signal),
        dataset,
      ),
    );
  } finally {
    activeQueries--;
    if (exporting) activeExports--;
  }
}
