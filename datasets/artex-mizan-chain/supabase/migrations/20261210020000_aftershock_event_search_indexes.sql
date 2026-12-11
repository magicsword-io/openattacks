-- Filter indexes for the event search. An exact host, process, type or code
-- filter otherwise walks the time index until it finds a page of matches,
-- which outlasts the search time limit when the newest events belong to other
-- hosts. Plain CREATE INDEX blocks the refresh's inserts, not searches, while
-- it runs; on a live table, build them as supabase/README.md describes.
create index if not exists events_host_time_idx on aftershock_curated.events (host, observed_at desc, source_id desc, raw_id desc)
  where host <> '';
create index if not exists events_process_time_idx on aftershock_curated.events (process, observed_at desc, source_id desc, raw_id desc)
  where process <> '';
create index if not exists events_type_time_idx on aftershock_curated.events (event_type, observed_at desc, source_id desc, raw_id desc);
-- Search compares lower(event_code), so the index and its predicate use the
-- same expression.
create index if not exists events_code_time_idx on aftershock_curated.events (lower(event_code), observed_at desc, source_id desc, raw_id desc)
  where lower(event_code) <> '';
analyze aftershock_curated.events;
analyze aftershock_curated.event_counts;
analyze aftershock_curated.event_counts_hourly;
