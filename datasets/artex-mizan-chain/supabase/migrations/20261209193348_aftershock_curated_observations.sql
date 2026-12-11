-- ASH-SUP-01: Published metadata lives apart from raw import tables. Do not add
-- this schema to Data API exposed schemas or bind it to browser/REST roles.
create schema aftershock_curated;
revoke all on schema aftershock_curated from public, anon, authenticated, service_role;

-- Validate the exact shape of the Azure public export's existing catalog entries.
create function aftershock_curated.safe_catalog_matches(entries jsonb, process_name text, event_platform text)
returns boolean
language sql immutable strict
set search_path = pg_catalog
as $$
  select case when jsonb_typeof(entries) <> 'array' then false
    when jsonb_array_length(entries) > 12 then false
    else not exists (
      select from jsonb_array_elements(entries) as e(entry)
      where case when jsonb_typeof(entry) <> 'object' then true else not coalesce(
        entry - array['catalog', 'name', 'revision', 'matchedField'] = '{}'::jsonb
        and jsonb_typeof(entry->'catalog') = 'string'
        and jsonb_typeof(entry->'name') = 'string'
        and jsonb_typeof(entry->'revision') = 'string'
        and jsonb_typeof(entry->'matchedField') = 'string'
        and entry->>'matchedField' = 'process'
        and process_name <> '' and entry->>'name' = process_name
        and entry->>'revision' ~ '^(sha256:[a-f0-9]{64}|git-tree:[a-f0-9]{40})$'
        and (entry->>'catalog' = 'lolrmm'
          or (event_platform = 'windows' and entry->>'catalog' = 'lolbas')
          or (event_platform = 'linux' and entry->>'catalog' = 'gtfobins')),
        false
      ) end
    ) end;
$$;
revoke all on function aftershock_curated.safe_catalog_matches(jsonb,text,text) from public, anon, authenticated, service_role;

create table aftershock_curated.observations (
  event_id text primary key constraint observation_published_id check (event_id ~ '^[a-f0-9]{64}$'),
  observed_at timestamptz(3) not null constraint observation_run_minute check (
    observed_at >= timestamptz '2026-12-06 18:42:00+00' and observed_at < timestamptz '2026-12-07 00:06:00+00'
    and date_trunc('minute', observed_at, 'UTC') = observed_at
  ),
  source text not null,
  dataset text not null,
  host text not null,
  process text not null,
  event_type text not null,
  event_code text not null,
  event_action text not null,
  platform text not null,
  catalog_matches jsonb not null,
  constraint observation_lab_host check (
    (platform = 'windows' and host in ('ca01','dc01','fs01','web01','ws01','ws02','ws03','ws04','ws05','ws06','ws07'))
    or (platform = 'linux' and host in ('lnx01','egress01','k8s01','k8s02'))
  ),
  constraint observation_process_basename check (
    process ~ '^[a-z0-9][a-z0-9._+-]{0,79}$' or (event_type = 'powershell' and process = '')
  ),
  constraint observation_published_metadata check (
    event_action = replace(event_type, '-', '_') and (
      (event_type = 'process-start' and (
        (source = 'azure' and dataset = 'defender-device-process' and event_code = '')
        or (source = 'elastic' and dataset = 'windows-sysmon' and platform = 'windows' and event_code = '1')
        or (source in ('azure','elastic') and dataset = 'windows-security' and platform = 'windows' and event_code = '4688')
      ))
      or (source = 'elastic' and dataset = 'windows-powershell' and platform = 'windows' and event_type = 'powershell' and event_code in ('4103','4104'))
      or (source in ('azure','elastic') and dataset = 'process-observations' and event_type = 'process-observation' and event_code = '')
    )
  ),
  constraint observation_catalog_shape check (aftershock_curated.safe_catalog_matches(catalog_matches, process, platform))
);
create index observations_time_idx on aftershock_curated.observations (observed_at desc, event_id desc);
create index observations_process_time_idx on aftershock_curated.observations (process, observed_at desc, event_id desc);

alter table aftershock_curated.observations enable row level security;
alter table aftershock_curated.observations force row level security;
revoke all on aftershock_curated.observations from public, anon, authenticated, service_role;

-- Role passwords and LOGIN are set separately through protected operator inputs.
create role aftershock_vercel_reader nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
create role aftershock_curated_writer nologin nosuperuser nocreatedb nocreaterole noinherit noreplication nobypassrls;
grant usage on schema aftershock_curated to aftershock_vercel_reader, aftershock_curated_writer;
grant select on aftershock_curated.observations to aftershock_vercel_reader;
grant insert on aftershock_curated.observations to aftershock_curated_writer;
grant execute on function aftershock_curated.safe_catalog_matches(jsonb,text,text) to aftershock_curated_writer;
create policy curated_observation_reader on aftershock_curated.observations
  for select to aftershock_vercel_reader using (true);
create policy curated_defender_seed on aftershock_curated.observations
  for insert to aftershock_curated_writer with check (
    source = 'azure' and dataset = 'defender-device-process' and event_type = 'process-start'
  );
