-- Safe Azure/Sentinel Windows Security 4688 minute-cohort metadata only.
-- Reuse the existing validated enum-count shape. No raw feed grants.
create table aftershock_curated.windows_process_context (
  observed_at timestamptz(3) not null,
  host text not null,
  process_name text not null,
  observation_count integer not null,
  parent_processes jsonb not null,
  integrity_levels jsonb not null,
  token_elevations jsonb not null,
  command_line_count integer not null,
  primary key (observed_at, host, process_name),
  constraint windows_process_context_run_minute check (
    observed_at >= timestamptz '2026-12-06 18:42:00+00' and observed_at < timestamptz '2026-12-07 00:06:00+00'
    and date_trunc('minute', observed_at, 'UTC') = observed_at
  ),
  constraint windows_process_context_cohort check (
    host in ('ca01','dc01','fs01','web01','ws01','ws02','ws03','ws04','ws05','ws06','ws07')
    and process_name ~ '^[a-z0-9][a-z0-9._+-]{0,79}$'
    and observation_count between 1 and 65535
    and command_line_count between 0 and observation_count
  ),
  constraint windows_process_context_metrics check (
    aftershock_curated.valid_signin_counts(parent_processes,
      array['services.exe','svchost.exe','explorer.exe','msedge.exe','mssense.exe','lsass.exe','wininit.exe',
        'winlogon.exe','smss.exe','csrss.exe','taskhostw.exe','conhost.exe','cmd.exe','powershell.exe',
        'powershell_ise.exe','pwsh.exe','taskmgr.exe','wmiprvse.exe','msmpeng.exe','rundll32.exe','wsmprovhost.exe'], observation_count)
    and aftershock_curated.valid_signin_counts(integrity_levels,
      array['untrusted','low','medium','medium_plus','high','system','protected'], observation_count)
    and aftershock_curated.valid_signin_counts(token_elevations, array['default','full','limited'], observation_count)
  )
);

alter table aftershock_curated.windows_process_context enable row level security;
alter table aftershock_curated.windows_process_context force row level security;
revoke all on aftershock_curated.windows_process_context
  from public, anon, authenticated, service_role, aftershock_curated_writer, aftershock_vercel_reader;
grant select on aftershock_curated.windows_process_context to aftershock_vercel_reader;
create policy curated_windows_process_reader on aftershock_curated.windows_process_context
  for select to aftershock_vercel_reader using (true);
