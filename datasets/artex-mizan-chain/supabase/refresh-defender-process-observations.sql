-- Operator-only projection. Source evidence remains in the raw Defender schema;
-- never grant the web reader SELECT on it or install this as a callable function.
-- The loader timestamp and both UTC fields on the pinned record must agree.
-- Blank and unrecognized values remain NULL instead of getting an invented value.
-- Decode the explicitly named fields once per raw row. Keeping command inputs
-- as JSONB preserves missing/null/nonstring handling and exact string comparison.
with source as (
  select d.ts, properties.*,
    regexp_replace(lower(properties."DeviceName"), '[.]corp[.]mizanchain[.]com$', '') as host
  from defender_xdr.deviceprocessevents d
  cross join lateral jsonb_to_record(
    case when jsonb_typeof(d.doc) = 'object' then d.doc else '{}'::jsonb end
  ) as properties (
    "ActionType" text, "DeviceName" text, "FileName" text,
    "FileSize" text, "InitiatingProcessCommandLine" jsonb, "InitiatingProcessFileName" text,
    "InitiatingProcessFileSize" text, "InitiatingProcessIntegrityLevel" text, "InitiatingProcessMD5" text,
    "InitiatingProcessParentFileName" text, "InitiatingProcessSHA1" text, "InitiatingProcessSHA256" text,
    "InitiatingProcessSignatureStatus" text, "InitiatingProcessSignerType" text, "InitiatingProcessTokenElevation" text,
    "IsInitiatingProcessRemoteSession" text, "IsProcessRemoteSession" text, "MD5" text,
    "ProcessCommandLine" jsonb, "ProcessIntegrityLevel" text, "ProcessTokenElevation" text,
    "SHA1" text, "SHA256" text, "TimeGenerated" text,
    "Timestamp" text, "Type" text
  )
  where d.ts >= timestamptz '2026-12-05 00:00:00+00' and d.ts < timestamptz '2026-12-08 00:00:00+00'
    and properties."Type" = 'DeviceProcessEvents'
), checked as (
  select * from source
  where host in ('ca01','dc01','fs01','web01','ws01','ws02','ws03','ws04','ws05','ws06','ws07','lnx01','egress01','k8s01','k8s02')
    and 2 = (
      select count(*) from (values ("Timestamp"), ("TimeGenerated")) as stamp(value)
      where case when value ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,9})?(Z|[+]00:00)$'
          and pg_input_is_valid(value, 'timestamp with time zone')
        then value::timestamptz = ts else false end
    )
), reviewed_names as materialized (
  select process as name, platform from aftershock_curated.observations
    where platform in ('windows','linux') and process ~ '^[a-z0-9][a-z0-9._+-]{0,79}$'
  union
  values ('sensendr.exe','windows'),('mssense.exe','windows'),('services.exe','windows'),
    ('svchost.exe','windows'),('system','windows'),
    ('lsass.exe','windows'),('wininit.exe','windows'),('winlogon.exe','windows'),('explorer.exe','windows'),
    ('smss.exe','windows'),('csrss.exe','windows'),('taskhostw.exe','windows'),('conhost.exe','windows'),
    ('senseir.exe','windows'),('msmpeng.exe','windows'),('mpcmdrun.exe','windows'),
    ('powershell.exe','windows'),('powershell_ise.exe','windows'),('pwsh.exe','windows'),
    ('systemd','linux'),('systemd-journal','linux'),('systemd-network','linux'),('init','linux')
), approved_names as (
  select name, platform from reviewed_names where name ~ '^[a-z0-9][a-z0-9._+-]{0,79}$'
), token_map(raw_value, label) as (
  values ('tokenelevationtypedefault','default'),('tokenelevationtypefull','full'),('tokenelevationtypelimited','limited'),('unknown','unknown')
), signer_map(raw_value, label) as (
  values ('osvendor','os_vendor'), ('thirdparty','third_party'), ('developer','developer'), ('enterprise','enterprise'),
    ('antimalwarevendor','antimalware_vendor'), ('authenticode','authenticode'), ('whql','whql'),
    ('store','store'), ('unknown','unknown'), ('unsigned','unsigned')
), projected as materialized (
  select
    date_trunc('minute', c.ts, 'UTC') as observed_at,
    c.host,
    child.name as process_name,
    initiator.name as initiator_name,
    parent.name as initiator_parent_name,
    case when lower(c."ActionType") = 'processcreated' then 'process_created' else 'other' end as action,
    case when size.file_bytes between 0 and 9007199254740991 then size.file_bytes::bigint end as file_size,
    case when size.initiator_bytes between 0 and 9007199254740991 then size.initiator_bytes::bigint end as initiator_file_size,
    case when levels.child in ('untrusted','low','medium','medium_plus','high','system','protected','unknown') then levels.child end as integrity,
    case when levels.initiator in ('untrusted','low','medium','medium_plus','high','system','protected','unknown') then levels.initiator end as initiator_integrity,
    child_token.label as elevation,
    initiator_token.label as initiator_elevation,
    case when lower(c."InitiatingProcessSignatureStatus") in ('valid','invalid','unsigned','unknown','untrusted','revoked','expired','error')
      then lower(c."InitiatingProcessSignatureStatus") end as signature_status,
    signer.label as signer_type,
    case lower(c."IsProcessRemoteSession") when 'true' then true when '1' then true when 'false' then false when '0' then false end as remote_session,
    case lower(c."IsInitiatingProcessRemoteSession") when 'true' then true when '1' then true when 'false' then false when '0' then false end as initiator_remote_session,
    case when jsonb_typeof(c."ProcessCommandLine") = 'string' then (c."ProcessCommandLine" #>> '{}') !~ '^[[:space:]]*$' end as command_captured,
    case when jsonb_typeof(c."InitiatingProcessCommandLine") = 'string' then (c."InitiatingProcessCommandLine" #>> '{}') !~ '^[[:space:]]*$' end as initiator_command_captured,
    case when child.name = 'sensendr.exe' and (c."ProcessCommandLine" #>> '{}') = '"SenseNdr.exe" -' then '"SenseNdr.exe" -' end as verified_command_line,
    case when initiator.name = 'mssense.exe' and (c."InitiatingProcessCommandLine" #>> '{}') = '"MsSense.exe"' then '"MsSense.exe"' end as verified_initiator_command_line,
    array_remove(array[
      case when c."MD5" ~ '^[A-Fa-f0-9]{32}$' then 'md5' end,
      case when c."SHA1" ~ '^[A-Fa-f0-9]{40}$' then 'sha1' end,
      case when c."SHA256" ~ '^[A-Fa-f0-9]{64}$' then 'sha256' end
    ], null) as hash_types,
    array_remove(array[
      case when c."InitiatingProcessMD5" ~ '^[A-Fa-f0-9]{32}$' then 'md5' end,
      case when c."InitiatingProcessSHA1" ~ '^[A-Fa-f0-9]{40}$' then 'sha1' end,
      case when c."InitiatingProcessSHA256" ~ '^[A-Fa-f0-9]{64}$' then 'sha256' end
    ], null) as initiator_hash_types
  from checked c
  cross join lateral (
    select case when c.host in ('lnx01','egress01','k8s01','k8s02') then 'linux' else 'windows' end as platform
  ) host_type
  cross join lateral (
    select case when c."FileSize" ~ '^[0-9]{1,16}$' then (c."FileSize")::bigint end as file_bytes,
      case when c."InitiatingProcessFileSize" ~ '^[0-9]{1,16}$' then (c."InitiatingProcessFileSize")::bigint end as initiator_bytes
  ) size
  cross join lateral (
    select replace(lower(c."ProcessIntegrityLevel"), '+', '_plus') as child,
      replace(lower(c."InitiatingProcessIntegrityLevel"), '+', '_plus') as initiator
  ) levels
  left join approved_names child on child.name = lower(c."FileName") and child.platform = host_type.platform
  left join approved_names initiator on initiator.name = lower(c."InitiatingProcessFileName") and initiator.platform = host_type.platform
  left join approved_names parent on parent.name = lower(c."InitiatingProcessParentFileName") and parent.platform = host_type.platform
  left join token_map child_token on child_token.raw_value = lower(c."ProcessTokenElevation")
  left join token_map initiator_token on initiator_token.raw_value = lower(c."InitiatingProcessTokenElevation")
  left join signer_map signer on signer.raw_value = lower(c."InitiatingProcessSignerType")
), digests as (
  -- The fingerprint includes only exposed attributes. Never hash a raw source
  -- ID, device ID, exact timestamp, address, path, unreviewed command, or byte payload.
  select p.*,
    encode(sha256(convert_to(
      'aftershock-defender-process-v1:' || extract(epoch from p.observed_at)::bigint::text || ':' ||
      (to_jsonb(p) - 'observed_at')::text, 'UTF8'
    )), 'hex') as projected_hash
  from projected p
), ranked as (
  select *, row_number() over (partition by projected_hash) as multiplicity from digests
), snapshot as materialized (
  -- Distinct source records may have identical published values. Preserve their
  -- count with an ordinal, not by exposing hidden tie-breakers within the cohort.
  select encode(sha256(convert_to(projected_hash || ':' || multiplicity::text, 'UTF8')), 'hex') as id,
    observed_at, host, process_name, initiator_name, initiator_parent_name, action, file_size, initiator_file_size,
    integrity, initiator_integrity, elevation, initiator_elevation, signature_status, signer_type,
    remote_session, initiator_remote_session, command_captured, initiator_command_captured,
    verified_command_line, verified_initiator_command_line, hash_types, initiator_hash_types
  from ranked
), unpublish_stale as (
  delete from aftershock_curated.defender_process_observations as published
  where not exists (select from snapshot where snapshot.id = published.id)
)
insert into aftershock_curated.defender_process_observations (
  id, observed_at, host, process_name, initiator_name, initiator_parent_name, action, file_size, initiator_file_size,
  integrity, initiator_integrity, elevation, initiator_elevation, signature_status, signer_type,
  remote_session, initiator_remote_session, command_captured, initiator_command_captured,
  verified_command_line, verified_initiator_command_line, hash_types, initiator_hash_types
)
select * from snapshot
on conflict (id) do nothing;
