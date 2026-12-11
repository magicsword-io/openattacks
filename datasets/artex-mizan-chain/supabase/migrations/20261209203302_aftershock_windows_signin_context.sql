-- Minute-level counts from the Azure/Sentinel SecurityEvent feed, never raw
-- logon records or a correlation between feeds. Keep outside the Data API.
create function aftershock_curated.valid_signin_counts(bins jsonb, allowed_keys text[], observation_count integer)
returns boolean
language sql immutable strict
set search_path = pg_catalog
as $$
  select case when jsonb_typeof(bins) <> 'object' then false else (
    select coalesce(bool_and(key = any(allowed_keys) and hits between 1 and observation_count), true)
      and coalesce(sum(hits), 0) <= observation_count
    from (
      select key, case when jsonb_typeof(value) = 'number' and value::text ~ '^[1-9][0-9]{0,4}$'
        then value::text::integer else 0 end as hits
      from jsonb_each(bins)
    ) as counts
  ) end;
$$;
revoke all on function aftershock_curated.valid_signin_counts(jsonb,text[],integer)
  from public, anon, authenticated, service_role, aftershock_curated_writer, aftershock_vercel_reader;

create table aftershock_curated.windows_signin_context (
  observed_at timestamptz(3) not null,
  host text not null,
  event_code text not null,
  observation_count integer not null,
  logon_types jsonb not null,
  logon_processes jsonb not null,
  authentication_packages jsonb not null,
  elevated_tokens jsonb not null,
  primary key (observed_at, host, event_code),
  constraint signin_context_run_minute check (
    observed_at >= timestamptz '2026-12-06 18:42:00+00' and observed_at < timestamptz '2026-12-07 00:06:00+00'
    and date_trunc('minute', observed_at, 'UTC') = observed_at
  ),
  constraint signin_context_published_cohort check (
    host in ('ca01','dc01','fs01','web01','ws01','ws02','ws03','ws04','ws05','ws06','ws07')
    and event_code in ('4624','4625') and observation_count between 1 and 65535
  ),
  constraint signin_context_metrics check (
    aftershock_curated.valid_signin_counts(logon_types, array['0','2','3','4','5','7','8','9','10','11','12','13'], observation_count)
    and aftershock_curated.valid_signin_counts(logon_processes, array['kerberos','advapi','ntlmssp','user32','seclogo'], observation_count)
    and aftershock_curated.valid_signin_counts(authentication_packages, array['kerberos','ntlm','negotiate'], observation_count)
    and aftershock_curated.valid_signin_counts(elevated_tokens, array['yes','no'], observation_count)
    and (logon_types <> '{}'::jsonb or logon_processes <> '{}'::jsonb
      or authentication_packages <> '{}'::jsonb or elevated_tokens <> '{}'::jsonb)
  )
);

alter table aftershock_curated.windows_signin_context enable row level security;
alter table aftershock_curated.windows_signin_context force row level security;
revoke all on aftershock_curated.windows_signin_context
  from public, anon, authenticated, service_role, aftershock_curated_writer, aftershock_vercel_reader;
grant select on aftershock_curated.windows_signin_context to aftershock_vercel_reader;
create policy curated_windows_signin_reader on aftershock_curated.windows_signin_context
  for select to aftershock_vercel_reader using (true);
