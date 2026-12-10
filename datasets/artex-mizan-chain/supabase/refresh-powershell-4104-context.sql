-- Operator-only projection. Reuse the imported Elastic stream, not a runtime
-- lookup. A count match supports context for the minute, not row identity or
-- reconstruction. Never publish script contents, paths, or raw identifiers.
-- Optional operator transaction settings aftershock.powershell_4104_from and
-- aftershock.powershell_4104_to partition the pinned run into UTC minutes.
-- They frame reads AND stale removal. Unset settings refresh the entire run.
with limits as (
  select greatest(timestamptz '2026-12-06 18:42:00+00',
      nullif(current_setting('aftershock.powershell_4104_from', true), '')::timestamptz) as start_at,
    least(timestamptz '2026-12-07 00:06:00+00',
      nullif(current_setting('aftershock.powershell_4104_to', true), '')::timestamptz) as end_at
), bounds as materialized (
  select start_at, end_at from limits where start_at < end_at
    and date_trunc('minute', start_at, 'UTC') = start_at and date_trunc('minute', end_at, 'UTC') = end_at
), candidates as materialized (
  select d.ts, d.es_index, d.es_id, d.doc
  from elastic.windows_powershell_operational d
  where d.ts >= (select start_at from bounds) and d.ts < (select end_at from bounds)
    and d.doc#>>'{event,code}' = '4104'
), source_fields as (
  select date_trunc('minute', d.ts, 'UTC') as observed_at,
    regexp_replace(lower(j.host->>'name'), '[.]corp[.]mizanchain[.]com$', '') as host,
    regexp_replace(lower(j.winlog->>'computer_name'), '[.]corp[.]mizanchain[.]com$', '') as computer,
    d.es_index, d.es_id,
    case when j."@timestamp" ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,9})?(Z|[+]00:00)$'
      and pg_input_is_valid(j."@timestamp", 'timestamp with time zone')
      then j."@timestamp"::timestamptz = d.ts else false end as source_time_matches,
    jsonb_typeof(j.powershell#>'{file,script_block_text}') = 'string'
      and nullif(btrim(j.powershell#>>'{file,script_block_text}'), '') is not null as text_present,
    jsonb_typeof(j.file->'path') = 'string'
      and nullif(btrim(j.file->>'path'), '') is not null as path_present,
    case when j.powershell->>'total' ~ '^[1-9][0-9]{0,3}$'
      then (j.powershell->>'total')::integer end as total,
    case when j.powershell->>'sequence' ~ '^[1-9][0-9]{0,3}$'
      then (j.powershell->>'sequence')::integer end as sequence
  from candidates d
  cross join lateral jsonb_to_record(case when jsonb_typeof(d.doc) = 'object' then d.doc else '{}'::jsonb end)
    as j("@timestamp" text, event jsonb, host jsonb, winlog jsonb, file jsonb, powershell jsonb)
  where j.event->>'dataset' = 'windows.powershell_operational'
    and j.winlog->>'event_id' = '4104'
    and j.winlog->>'provider_name' = 'Microsoft-Windows-PowerShell'
    and j.winlog->>'channel' = 'Microsoft-Windows-PowerShell/Operational'
), checked as (
  select observed_at, host, text_present, path_present,
    case when sequence between 1 and total then total end as valid_fragment_total,
    source_time_matches and coalesce(computer = host, false)
      and nullif(btrim(es_index), '') is not null and nullif(btrim(es_id), '') is not null
      and count(*) over (partition by es_index, es_id) = 1 as source_row_matches
  from source_fields
  where host in ('ca01','dc01','fs01','web01','ws01','ws02','ws03','ws04','ws05','ws06','ws07')
), raw_counts as (
  select observed_at, host, count(*) as observation_count,
    count(*) filter (where text_present) as script_text_present,
    count(*) filter (where path_present) as named_path_present,
    count(valid_fragment_total) as fragment_metadata_count,
    count(*) filter (where valid_fragment_total > 1) as fragmented_count,
    max(valid_fragment_total) as max_fragments,
    bool_and(source_row_matches) as source_matches
  from checked
  group by observed_at, host
), published as (
  select observed_at, host, count(*) as observation_count
  from bounds b cross join aftershock_curated.observations
  where source = 'elastic' and dataset = 'windows-powershell' and platform = 'windows'
    and event_type = 'powershell' and event_code = '4104'
    and observed_at >= b.start_at and observed_at < b.end_at
  group by observed_at, host
), corroborated as materialized (
  select raw_counts.* from raw_counts join published using (observed_at, host, observation_count)
  where source_matches and observation_count between 1 and 65535
), unpublish_stale as (
  delete from aftershock_curated.powershell_4104_context as context using bounds b
  where context.observed_at >= b.start_at and context.observed_at < b.end_at
    and not exists (select from corroborated where (observed_at, host) = (context.observed_at, context.host))
)
insert into aftershock_curated.powershell_4104_context as context
  (observed_at, host, observation_count, script_text_present, named_path_present, fragment_metadata_count, fragmented_count, max_fragments)
select observed_at, host, observation_count::integer, script_text_present::integer, named_path_present::integer,
  fragment_metadata_count::integer, fragmented_count::integer, max_fragments
from corroborated
on conflict (observed_at, host) do update set
  observation_count = excluded.observation_count,
  script_text_present = excluded.script_text_present,
  named_path_present = excluded.named_path_present,
  fragment_metadata_count = excluded.fragment_metadata_count,
  fragmented_count = excluded.fragmented_count,
  max_fragments = excluded.max_fragments
where (context.observation_count, context.script_text_present, context.named_path_present,
  context.fragment_metadata_count, context.fragmented_count, context.max_fragments)
is distinct from (excluded.observation_count, excluded.script_text_present, excluded.named_path_present,
  excluded.fragment_metadata_count, excluded.fragmented_count, excluded.max_fragments);
