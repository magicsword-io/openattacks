-- Run once as the database operator, after both the source import and the
-- curated Azure Windows Security slice are loaded. No runtime role reads raw
-- tables. Unknown values are omitted, not converted into guessed categories.
-- Equal counts at this scope corroborate a cohort size, not member identity.
with source_fields as (
  select date_trunc('minute', ts, 'UTC') as observed_at,
    regexp_replace(lower(doc->>'Computer'), '[.]corp[.]mizanchain[.]com$', '') as host,
    doc->>'EventID' as event_code,
    case when doc->>'EventRecordId' ~ '^[0-9]{1,20}$' then (doc->>'EventRecordId')::numeric end as native_record_id,
    case when doc->>'TimeGenerated' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,9})?(Z|[+]00:00)$'
        and pg_input_is_valid(doc->>'TimeGenerated', 'timestamp with time zone')
      then (doc->>'TimeGenerated')::timestamptz = ts else false end as exact_source_time,
    case when doc->>'LogonType' in ('0','2','3','4','5','7','8','9','10','11','12','13')
      then doc->>'LogonType' end as logon_type,
    case when lower(btrim(doc->>'LogonProcessName')) in ('kerberos','advapi','ntlmssp','user32','seclogo')
      then lower(btrim(doc->>'LogonProcessName')) end as logon_process,
    case when lower(doc->>'AuthenticationPackageName') in ('kerberos','ntlm','negotiate')
      then lower(doc->>'AuthenticationPackageName') end as authentication_package,
    case when lower(doc->>'ElevatedToken') in ('%%1842','yes','true') then 'yes'
         when lower(doc->>'ElevatedToken') in ('%%1843','no','false') then 'no' end as elevated_token
  from law_mizan_soc.securityevent
  where ts >= timestamptz '2026-12-06 18:42:00+00' and ts < timestamptz '2026-12-07 00:06:00+00'
    and doc->>'EventID' in ('4624','4625')
    and lower(doc->>'EventSourceName') = 'microsoft-windows-security-auditing'
), checked as (
  select observed_at, host, event_code, logon_type, logon_process, authentication_package, elevated_token,
    exact_source_time and coalesce(native_record_id between 0 and 18446744073709551615, false)
      and count(*) over (partition by host, native_record_id) = 1 as source_row_matches
  from source_fields
  where host in ('ca01','dc01','fs01','web01','ws01','ws02','ws03','ws04','ws05','ws06','ws07')
), bins as (
  select observed_at, host, event_code, logon_type, logon_process, authentication_package, elevated_token,
    grouping(logon_type, logon_process, authentication_package, elevated_token) as metric, count(*) as hits,
    bool_and(source_row_matches) as source_matches
  from checked
  group by observed_at, host, event_code, grouping sets ((), (logon_type), (logon_process), (authentication_package), (elevated_token))
), scoped as (
  select observed_at, host, event_code,
    max(hits) filter (where metric = 15) as observation_count,
    bool_and(source_matches) filter (where metric = 15) as source_matches,
    coalesce(jsonb_object_agg(logon_type, hits) filter (where metric = 7 and logon_type is not null), '{}'::jsonb) as logon_types,
    coalesce(jsonb_object_agg(logon_process, hits) filter (where metric = 11 and logon_process is not null), '{}'::jsonb) as logon_processes,
    coalesce(jsonb_object_agg(authentication_package, hits) filter (where metric = 13 and authentication_package is not null), '{}'::jsonb) as authentication_packages,
    coalesce(jsonb_object_agg(elevated_token, hits) filter (where metric = 14 and elevated_token is not null), '{}'::jsonb) as elevated_tokens
  from bins
  group by observed_at, host, event_code
), published as (
  select observed_at, host, event_code, count(*) as observation_count
  from aftershock_curated.observations
  where source = 'azure' and dataset = 'windows-security' and platform = 'windows'
    and event_type = 'sign-in' and event_code in ('4624','4625')
    and observed_at >= timestamptz '2026-12-06 18:42:00+00' and observed_at < timestamptz '2026-12-07 00:06:00+00'
  group by observed_at, host, event_code
), corroborated as materialized (
  select scoped.* from scoped join published using (observed_at, host, event_code, observation_count)
  where scoped.source_matches and scoped.observation_count between 1 and 65535
    and (logon_types <> '{}'::jsonb or logon_processes <> '{}'::jsonb
      or authentication_packages <> '{}'::jsonb or elevated_tokens <> '{}'::jsonb)
), unpublish_stale as (
  delete from aftershock_curated.windows_signin_context as context
  where not exists (
    select from corroborated where (observed_at, host, event_code) = (context.observed_at, context.host, context.event_code)
  )
)
insert into aftershock_curated.windows_signin_context as context
  (observed_at, host, event_code, observation_count, logon_types, logon_processes, authentication_packages, elevated_tokens)
select observed_at, host, event_code, observation_count::integer, logon_types, logon_processes, authentication_packages, elevated_tokens
from corroborated
on conflict (observed_at, host, event_code) do update set
  observation_count = excluded.observation_count,
  logon_types = excluded.logon_types,
  logon_processes = excluded.logon_processes,
  authentication_packages = excluded.authentication_packages,
  elevated_tokens = excluded.elevated_tokens
where (context.observation_count, context.logon_types, context.logon_processes, context.authentication_packages, context.elevated_tokens)
   is distinct from (excluded.observation_count, excluded.logon_types, excluded.logon_processes, excluded.authentication_packages, excluded.elevated_tokens);
