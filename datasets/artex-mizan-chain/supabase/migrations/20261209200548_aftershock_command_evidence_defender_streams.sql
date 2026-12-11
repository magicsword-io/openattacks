-- Add a categorical evidence indicator only. No command text, payloads,
-- raw role grants, corpus scope changes or materialized-count changes.
alter table aftershock_curated.observations
  add column command_evidence text not null default '',
  add constraint observation_safe_command_evidence check (
    command_evidence = '' or (command_evidence in ('recorded','mixed') and event_type = 'process-start')
  ),
  drop constraint observation_process_basename,
  drop constraint observation_published_metadata,
  add constraint observation_process_basename check (
    process ~ '^[a-z0-9][a-z0-9._+-]{0,79}$' or (
      process = '' and event_type in ('powershell','network','process-exit','module-load','file','registry','dns','sign-in','kerberos','endpoint-event')
    )
  ),
  add constraint observation_published_metadata check (
    event_action = replace(event_type, '-', '_') and (
      (source = 'azure' and dataset = 'defender-device-process' and event_type = 'process-start' and event_code = '')
      or (source = 'azure' and event_code = '' and (
        (dataset = 'defender-device-network' and event_type = 'network')
        or (dataset = 'defender-device-file' and event_type = 'file')
        or (dataset = 'defender-device-logon' and event_type = 'sign-in')
        or (dataset = 'defender-device-registry' and event_type = 'registry')
        or (dataset = 'defender-device-image-load' and event_type = 'module-load')
      ))
      or (event_type = 'endpoint-event' and event_code = '' and (
        (source = 'azure' and dataset = 'defender-device-events')
        or (source = 'elastic' and dataset in ('defender-xdr-events','defender-endpoint-events'))
      ))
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
alter policy curated_stream_seed on aftershock_curated.observations
  with check (
    (source = 'azure' and dataset in ('defender-device-process','windows-security',
       'defender-device-network','defender-device-file','defender-device-logon','defender-device-registry','defender-device-image-load','defender-device-events'))
    or (source = 'elastic' and dataset in ('windows-sysmon','windows-security','windows-powershell','defender-xdr-events','defender-endpoint-events'))
  );

-- These policies grant no privileges. The temporary deployment writer
-- must receive only the column grants documented in the rollout runbook.
-- The existing table check confines process-start to its three vetted streams.
create policy curated_command_annotation_read on aftershock_curated.observations
  for select to aftershock_curated_writer using (event_type = 'process-start');

create policy curated_command_annotation_update on aftershock_curated.observations
  for update to aftershock_curated_writer using (event_type = 'process-start')
  with check (event_type = 'process-start' and command_evidence in ('recorded','mixed'));
