-- Window-bounded typed Defender process metadata. The runtime reader never
-- receives any grant on the raw Defender schema or executes the refresh.
create table aftershock_curated.defender_process_observations (
  id text primary key check (id ~ '^[a-f0-9]{64}$'),
  observed_at timestamptz(3) not null check (
    observed_at >= timestamptz '2026-12-05 00:00:00+00' and observed_at < timestamptz '2026-12-08 00:00:00+00'
    and date_trunc('minute', observed_at, 'UTC') = observed_at
  ),
  host text not null check (host in ('ca01','dc01','fs01','web01','ws01','ws02','ws03','ws04','ws05','ws06','ws07','lnx01','egress01','k8s01','k8s02')),
  process_name text check (process_name ~ '^[a-z0-9][a-z0-9._+-]{0,79}$'),
  initiator_name text check (initiator_name ~ '^[a-z0-9][a-z0-9._+-]{0,79}$'),
  initiator_parent_name text check (initiator_parent_name ~ '^[a-z0-9][a-z0-9._+-]{0,79}$'),
  action text not null check (action in ('process_created', 'other')),
  file_size bigint check (file_size between 0 and 9007199254740991),
  initiator_file_size bigint check (initiator_file_size between 0 and 9007199254740991),
  integrity text check (integrity in ('untrusted','low','medium','medium_plus','high','system','protected','unknown')),
  initiator_integrity text check (initiator_integrity in ('untrusted','low','medium','medium_plus','high','system','protected','unknown')),
  elevation text check (elevation in ('default','full','limited','unknown')),
  initiator_elevation text check (initiator_elevation in ('default','full','limited','unknown')),
  signature_status text check (signature_status in ('valid','invalid','unsigned','unknown','untrusted','revoked','expired','error')),
  signer_type text check (signer_type in ('os_vendor','third_party','developer','enterprise','antimalware_vendor','authenticode','whql','store','unknown','unsigned')),
  remote_session boolean,
  initiator_remote_session boolean,
  command_captured boolean,
  initiator_command_captured boolean,
  verified_command_line text check (
    verified_command_line is null or
    (process_name is not distinct from 'sensendr.exe' and command_captured is true and verified_command_line = '"SenseNdr.exe" -')
  ),
  verified_initiator_command_line text check (
    verified_initiator_command_line is null or
    (initiator_name is not distinct from 'mssense.exe' and initiator_command_captured is true and verified_initiator_command_line = '"MsSense.exe"')
  ),
  hash_types text[] not null check (
    cardinality(hash_types) <= 3 and array_position(hash_types, null) is null and hash_types <@ array['md5','sha1','sha256']
  ),
  initiator_hash_types text[] not null check (
    cardinality(initiator_hash_types) <= 3 and array_position(initiator_hash_types, null) is null and initiator_hash_types <@ array['md5','sha1','sha256']
  )
);

create index defender_process_observations_time on aftershock_curated.defender_process_observations (observed_at desc, id desc);
create index defender_process_observations_host_time on aftershock_curated.defender_process_observations (host, observed_at desc, id desc);
create index defender_process_observations_name_time on aftershock_curated.defender_process_observations (process_name, observed_at desc, id desc);

alter table aftershock_curated.defender_process_observations enable row level security;
alter table aftershock_curated.defender_process_observations force row level security;
revoke all on aftershock_curated.defender_process_observations
  from public, anon, authenticated, service_role, aftershock_curated_writer, aftershock_vercel_reader;
grant select on aftershock_curated.defender_process_observations to aftershock_vercel_reader;
create policy curated_defender_process_reader on aftershock_curated.defender_process_observations
  for select to aftershock_vercel_reader using (true);
