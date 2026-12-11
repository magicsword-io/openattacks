-- Extend only the pre-existing published projection. Do not change raw tables,
-- the corpus window, host or catalog gates, role grants or Data API visibility.
alter table aftershock_curated.observations
  drop constraint observation_process_basename,
  drop constraint observation_published_metadata,
  add constraint observation_process_basename check (
    process ~ '^[a-z0-9][a-z0-9._+-]{0,79}$' or (
      process = '' and event_type in ('powershell','network','process-exit','module-load','file','registry','dns','sign-in','kerberos')
    )
  ),
  add constraint observation_published_metadata check (
    event_action = replace(event_type, '-', '_') and (
      (source = 'azure' and dataset = 'defender-device-process' and event_type = 'process-start' and event_code = '')
      or (source = 'elastic' and platform = 'windows' and dataset = 'windows-powershell'
        and event_type = 'powershell' and event_code in ('4103','4104'))
      or (source = 'elastic' and platform = 'windows' and dataset = 'windows-sysmon' and (
        (event_code = '1' and event_type = 'process-start')
        or (event_code = '3' and event_type = 'network')
        or (event_code = '5' and event_type = 'process-exit')
        or (event_code = '7' and event_type = 'module-load')
        or (event_code = '11' and event_type = 'file')
        or (event_code in ('12','13','14') and event_type = 'registry')
        or (event_code = '22' and event_type = 'dns')
      ))
      or (source in ('azure','elastic') and platform = 'windows' and dataset = 'windows-security' and (
        (event_code in ('4624','4625') and event_type = 'sign-in')
        or (event_code = '4688' and event_type = 'process-start')
        or (event_code = '4689' and event_type = 'process-exit')
        or (event_code in ('4768','4769') and event_type = 'kerberos')
      ))
      or (source in ('azure','elastic') and dataset = 'process-observations' and event_type = 'process-observation' and event_code = '')
    )
  );

-- The table check enforces each scoped event code/type. The writer can insert
-- only the approved source streams, never the generic fallback.
drop policy curated_defender_seed on aftershock_curated.observations;
create policy curated_stream_seed on aftershock_curated.observations
  for insert to aftershock_curated_writer with check (
    (source = 'azure' and dataset in ('defender-device-process','windows-security'))
    or (source = 'elastic' and dataset in ('windows-sysmon','windows-security','windows-powershell'))
  );

-- CompilePostgresQuery compares event type case-insensitively. Keep the
-- existing run-time keyset index for all-source queries.
create index observations_type_time_idx
  on aftershock_curated.observations ((lower(event_type)), observed_at desc, event_id desc);
