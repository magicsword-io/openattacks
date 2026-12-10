-- Queue the backfill for the Zeek and Suricata sources registered by
-- 20261210180000 (source ids 150 and up), at priority 40: after anything
-- already queued at the incident-window priorities (10, 20) and before the
-- priority-50 gap queue that runs after every import. It does not touch any
-- other source. Run it as the database operator in the Supabase SQL editor
-- after the migration. It reads max(id) of 32 tables and inserts one range
-- each, so it takes well under a second, and it is idempotent: a second run
-- queues nothing because queue_event_range skips ids that already have a range.
-- The background job aftershock-event-index then indexes the ranges; see
-- supabase/README.md for progress queries and scaling compute first.
do $$
declare
  src record;
  newest bigint;
  queued bigint := 0;
begin
  for src in select source_id, raw_schema, raw_table from aftershock_curated.event_sources
             where source = 'network' order by priority, source_id loop
    execute format('select max(id) from %I.%I', src.raw_schema, src.raw_table) into newest;
    queued := queued + aftershock_curated.queue_event_range(src.source_id, 1, newest, 40::smallint, 'network sensors');
  end loop;
  raise notice 'Queued % raw ids for the network sensor sources.', queued;
end
$$;
