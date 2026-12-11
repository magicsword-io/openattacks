import { parseEventDocument, type ParsedEvent } from "./event-fields.ts";
import { InputError } from "./query.ts";
import type { DatasetConfig } from "./registry.ts";
import { parseEventId, selectCurated } from "./supabase-search.ts";

export type InspectedEvent = {
  id: string;
  timestamp: string;
  source: string;
  dataset: string;
  logFamily: string;
  rawTable: string;
  eventType: string;
  eventCode: string;
};
export type InspectorDetails = {
  event: InspectedEvent;
  record: ParsedEvent;
  document: unknown;
};

export function inspectorEventId(url: URL) {
  const id = url.searchParams.get("id");
  if (url.searchParams.size !== 1 || !id || !parseEventId(id))
    throw new InputError("Provide one valid event ID.");
  return id;
}

// The ID names one index row. Its stored document is read through the
// definer function, which only accepts a registered source and raw ID.
const query = `SELECT e.source_id::text || '-' || e.raw_id::text AS id,
    to_char(e.observed_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') AS timestamp,
    e.source, e.dataset, e.log_family AS "logFamily", s.raw_schema || '.' || s.raw_table AS "rawTable",
    e.event_type AS "eventType", e.event_code AS "eventCode",
    aftershock_curated.event_document(e.source_id, e.raw_id) AS document
  FROM aftershock_curated.search_events AS e
  JOIN aftershock_curated.event_sources AS s USING (source_id)
  WHERE e.source_id = $1::smallint AND e.raw_id = $2::bigint`;

export async function readInspectorDetails(
  dataset: DatasetConfig,
  id: string,
  signal?: AbortSignal,
): Promise<InspectorDetails | null> {
  const parsed = parseEventId(id);
  if (!parsed) throw new InputError("Provide one valid event ID.");
  const row = await selectCurated<InspectedEvent & { document: unknown }>(
    dataset,
    query,
    [parsed.sourceId, parsed.rawId],
    signal,
  );
  if (!row) return null;
  const { document, ...event } = row;
  return {
    event,
    record: parseEventDocument(document, event.eventType, event.logFamily),
    document,
  };
}
