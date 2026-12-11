-- Fixed-source Elastic Windows PowerShell 4104 counts. No event text,
-- paths, native record identities, or per-fragment locators.
create table aftershock_curated.powershell_4104_context (
  observed_at timestamptz(3) not null,
  host text not null,
  observation_count integer not null,
  script_text_present integer not null,
  named_path_present integer not null,
  fragment_metadata_count integer not null,
  fragmented_count integer not null,
  max_fragments integer,
  primary key (observed_at, host),
  constraint powershell_4104_context_run_minute check (
    observed_at >= timestamptz '2026-12-06 18:42:00+00'
    and observed_at < timestamptz '2026-12-07 00:06:00+00'
    and date_trunc('minute', observed_at, 'UTC') = observed_at
  ),
  constraint powershell_4104_context_bounds check (
    host in ('ca01','dc01','fs01','web01','ws01','ws02','ws03','ws04','ws05','ws06','ws07')
    and observation_count between 1 and 65535
    and script_text_present between 0 and observation_count
    and named_path_present between 0 and observation_count
    and fragment_metadata_count between 0 and observation_count
    and fragmented_count between 0 and fragment_metadata_count
    and (
      (fragment_metadata_count = 0 and max_fragments is null)
      or (fragment_metadata_count > 0 and max_fragments is not null and (
        (fragmented_count = 0 and max_fragments = 1)
        or (fragmented_count > 0 and max_fragments between 2 and 9999)
      ))
    )
  )
);

alter table aftershock_curated.powershell_4104_context enable row level security;
alter table aftershock_curated.powershell_4104_context force row level security;
revoke all on aftershock_curated.powershell_4104_context
  from public, anon, authenticated, service_role, aftershock_curated_writer, aftershock_vercel_reader;
grant select on aftershock_curated.powershell_4104_context to aftershock_vercel_reader;
create policy curated_powershell_4104_reader on aftershock_curated.powershell_4104_context
  for select to aftershock_vercel_reader using (true);
