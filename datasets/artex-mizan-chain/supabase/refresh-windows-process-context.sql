-- Operator-only 4688 extract. Source evidence and exact values stay in the
-- raw Azure/Sentinel SecurityEvent feed. Match only minute/host/basename
-- cohort multiplicity. Equal counts never establish one-to-one linkage.
with source_fields as (
  select date_trunc('minute', ts, 'UTC') as observed_at,
    regexp_replace(lower(doc->>'Computer'), '[.]corp[.]mizanchain[.]com$', '') as host,
    regexp_replace(replace(lower(doc->>'NewProcessName'), chr(92), '/'), '^.*/', '') as process_name,
    regexp_replace(replace(lower(doc->>'ParentProcessName'), chr(92), '/'), '^.*/', '') as creator_basename,
    case when doc->>'EventRecordId' ~ '^[0-9]{1,20}$' then (doc->>'EventRecordId')::numeric end as native_record_id,
    case when doc->>'TimeGenerated' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,9})?(Z|[+]00:00)$'
      and pg_input_is_valid(doc->>'TimeGenerated', 'timestamp with time zone')
      then (doc->>'TimeGenerated')::timestamptz = ts else false end as exact_source_time,
    case doc->>'MandatoryLabel'
      when 'S-1-16-0' then 'untrusted'
      when 'S-1-16-4096' then 'low'
      when 'S-1-16-8192' then 'medium'
      when 'S-1-16-8448' then 'medium_plus'
      when 'S-1-16-12288' then 'high'
      when 'S-1-16-16384' then 'system'
      when 'S-1-16-20480' then 'protected'
    end as integrity,
    case doc->>'TokenElevationType'
      when '%%1936' then 'default'
      when '%%1937' then 'full'
      when '%%1938' then 'limited'
    end as elevation,
    jsonb_typeof(doc->'CommandLine') = 'string'
      and (doc->>'CommandLine') !~ '^[[:space:]]*(-)?[[:space:]]*$' as command_present
  from law_mizan_soc.securityevent
  where ts >= timestamptz '2026-12-06 18:42:00+00' and ts < timestamptz '2026-12-07 00:06:00+00'
    and doc->>'EventID' = '4688'
    and lower(doc->>'EventSourceName') = 'microsoft-windows-security-auditing'
), checked as (
  select observed_at, host, process_name, integrity, elevation, command_present,
    case when creator_basename in
      ('services.exe','svchost.exe','explorer.exe','msedge.exe','mssense.exe','lsass.exe','wininit.exe',
       'winlogon.exe','smss.exe','csrss.exe','taskhostw.exe','conhost.exe','cmd.exe','powershell.exe',
       'powershell_ise.exe','pwsh.exe','taskmgr.exe','wmiprvse.exe','msmpeng.exe','rundll32.exe','wsmprovhost.exe')
      then creator_basename end as parent_process,
    exact_source_time and coalesce(native_record_id between 0 and 18446744073709551615, false)
      and count(*) over (partition by host, native_record_id) = 1 as source_row_matches
  from source_fields
  where host in ('ca01','dc01','fs01','web01','ws01','ws02','ws03','ws04','ws05','ws06','ws07')
), published as (
  select observed_at, host, process as process_name, count(*) as observation_count
  from aftershock_curated.observations
  where source='azure' and dataset='windows-security' and platform='windows'
    and event_type='process-start' and event_code='4688' and process <> ''
    and observed_at >= timestamptz '2026-12-06 18:42:00+00' and observed_at < timestamptz '2026-12-07 00:06:00+00'
  group by observed_at, host, process
), bins as (
  select observed_at, host, process_name, parent_process, integrity, elevation,
    grouping(parent_process, integrity, elevation) as metric, count(*) as hits,
    count(*) filter (where command_present) as command_hits, bool_and(source_row_matches) as source_matches
  from checked join published using (observed_at, host, process_name)
  group by observed_at, host, process_name, grouping sets ((), (parent_process), (integrity), (elevation))
), scoped as (
  select observed_at, host, process_name,
    max(hits) filter (where metric = 7) as observation_count,
    max(command_hits) filter (where metric = 7) as command_line_count,
    bool_and(source_matches) filter (where metric = 7) as source_matches,
    coalesce(jsonb_object_agg(parent_process, hits) filter (where metric = 3 and parent_process is not null), '{}'::jsonb) as parent_processes,
    coalesce(jsonb_object_agg(integrity, hits) filter (where metric = 5 and integrity is not null), '{}'::jsonb) as integrity_levels,
    coalesce(jsonb_object_agg(elevation, hits) filter (where metric = 6 and elevation is not null), '{}'::jsonb) as token_elevations
  from bins
  group by observed_at, host, process_name
), corroborated as materialized (
  select scoped.* from scoped join published using (observed_at, host, process_name, observation_count)
  where scoped.source_matches and scoped.observation_count between 1 and 65535
), unpublish_stale as (
  delete from aftershock_curated.windows_process_context as context
  where not exists (
    select from corroborated where (observed_at, host, process_name) = (context.observed_at, context.host, context.process_name)
  )
)
insert into aftershock_curated.windows_process_context as context
  (observed_at, host, process_name, observation_count, parent_processes, integrity_levels, token_elevations, command_line_count)
select observed_at, host, process_name, observation_count::integer, parent_processes, integrity_levels, token_elevations, command_line_count::integer
from corroborated
on conflict (observed_at, host, process_name) do update set
  observation_count = excluded.observation_count,
  parent_processes = excluded.parent_processes,
  integrity_levels = excluded.integrity_levels,
  token_elevations = excluded.token_elevations,
  command_line_count = excluded.command_line_count
where (context.observation_count, context.parent_processes, context.integrity_levels, context.token_elevations, context.command_line_count)
   is distinct from (excluded.observation_count, excluded.parent_processes, excluded.integrity_levels, excluded.token_elevations, excluded.command_line_count);
