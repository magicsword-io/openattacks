#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
container="aftershock-defender-process-test-$$"
trap 'docker rm -f "$container" >/dev/null 2>&1 || true' EXIT

docker run --pull never --detach --name "$container" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine >/dev/null
psql() { docker exec -i "$container" psql -qAt --username postgres --dbname postgres --set ON_ERROR_STOP=1 "$@"; }
for attempt in {1..45}; do
  if psql -c 'select 1' >/dev/null 2>&1; then break; fi
  if [[ $attempt = 45 ]]; then printf 'Fixture Postgres did not start\n' >&2; exit 1; fi
  sleep 1
done
psql <<'SQL'
create role anon;
create role authenticated;
create role service_role;
create schema defender_xdr;
create table defender_xdr.deviceprocessevents(id bigint primary key, ts timestamptz not null, doc jsonb not null);
SQL
psql < "$root/supabase/migrations/20261209193348_aftershock_curated_observations.sql"
for migration in "$root"/supabase/migrations/*_aftershock_defender_process_observations.sql; do
  psql < "$migration"
done
psql <<'SQL'
insert into aftershock_curated.observations
  (event_id,observed_at,source,dataset,host,process,event_type,event_code,event_action,platform,catalog_matches)
values (repeat('c',64),'2026-12-06 18:42:00+00','azure','defender-device-process','ws01','test-published.exe','process-start','','process_start','windows','[]');

with example as (
  select '2026-12-05 10:22:08.5186705+00'::timestamptz as ts,
    $sample$
    {
      "Type":"DeviceProcessEvents","DeviceName":"WS01.corp.mizanchain.com",
      "Timestamp":"2026-12-05T10:22:08.5186705Z","TimeGenerated":"2026-12-05T10:22:08.5186705Z",
      "ActionType":"ProcessCreated","FileName":"SenseNdr.exe","InitiatingProcessFileName":"MsSense.exe",
      "InitiatingProcessParentFileName":"services.exe","FileSize":22048800,"InitiatingProcessFileSize":"914752",
      "ProcessIntegrityLevel":"Low","InitiatingProcessIntegrityLevel":"System",
      "ProcessTokenElevation":"TokenElevationTypeDefault","InitiatingProcessTokenElevation":"TokenElevationTypeDefault",
      "InitiatingProcessSignerType":"OsVendor","InitiatingProcessSignatureStatus":"Valid",
      "IsProcessRemoteSession":0,"IsInitiatingProcessRemoteSession":false,
      "ProcessCommandLine":"\"SenseNdr.exe\" -","InitiatingProcessCommandLine":"\"MsSense.exe\"",
      "MD5":"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa","SHA1":"bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb",
      "SHA256":"cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc",
      "InitiatingProcessSHA256":"not-a-hash",
      "DeviceId":"private-device-canary","ProcessId":12345,"ProcessUniqueId":"private-process-canary",
      "ReportId":9007199254740993,"FolderPath":"private-folder-canary","AccountName":"private-account-canary"
    }
    $sample$::jsonb as doc
)
insert into defender_xdr.deviceprocessevents
select 1, ts, doc from example
union all select 2, ts, doc || '{"ProcessUniqueId":"private-other-instance","ReportId":9007199254740994}'::jsonb from example
union all select 3, ts, doc || '{
  "FileName":"test-published.exe","InitiatingProcessFileName":"unreviewed.exe","InitiatingProcessParentFileName":"bad/path.exe",
  "ProcessCommandLine":"private-command-canary","InitiatingProcessCommandLine":" \t ",
  "FileSize":"9007199254740992","InitiatingProcessFileSize":"-1","ActionType":"arbitrary",
  "ProcessIntegrityLevel":"invalid","ProcessTokenElevation":"invalid",
  "InitiatingProcessSignerType":"invalid","InitiatingProcessSignatureStatus":"unknown",
  "IsProcessRemoteSession":1,"IsInitiatingProcessRemoteSession":"invalid"
}'::jsonb from example
union all select 4, ts, doc || '{"DeviceName":"ws01.unapproved.invalid"}'::jsonb from example
union all select 5, ts, doc || '{"Type":"Unapproved"}'::jsonb from example
union all select 6, ts, doc || '{"Timestamp":"2026-12-05T10:22:07Z"}'::jsonb from example
union all select 7, '2026-12-08 00:00:00+00', doc || '{"Timestamp":"2026-12-08T00:00:00Z","TimeGenerated":"2026-12-08T00:00:00Z"}'::jsonb from example
union all select 8, ts, doc || '{"FileName":"test-published.exe","DeviceName":"lnx01.corp.mizanchain.com","ProcessCommandLine":null}'::jsonb from example
union all select 9, ts, doc || '{"Timestamp":"2026-02-30T13:00:00Z"}'::jsonb from example;
SQL
psql < "$root/supabase/refresh-defender-process-observations.sql"

[[ $(psql -c "select count(*) from aftershock_curated.defender_process_observations") = 4 ]]
[[ $(psql -c "select count(*) from aftershock_curated.defender_process_observations
 where observed_at='2026-12-05T10:22:00Z' and host='ws01'
 and process_name='sensendr.exe' and initiator_name='mssense.exe' and initiator_parent_name='services.exe'
 and action='process_created' and file_size=22048800 and initiator_file_size=914752
 and integrity='low' and initiator_integrity='system' and elevation='default' and initiator_elevation='default'
 and signer_type='os_vendor' and signature_status='valid'
 and remote_session is false and initiator_remote_session is false and command_captured is true and initiator_command_captured is true
 and verified_command_line is not null and verified_initiator_command_line is not null
 and hash_types=array['md5','sha1','sha256'] and initiator_hash_types=array[]::text[]") = 2 ]]
[[ $(psql -c "select count(*) from aftershock_curated.defender_process_observations where host='ws01'
 and process_name='test-published.exe' and initiator_name is null and initiator_parent_name is null and action='other'
 and file_size is null and initiator_file_size is null and integrity is null and elevation is null
 and signer_type is null and signature_status='unknown' and remote_session is true and initiator_remote_session is null
 and command_captured is true and initiator_command_captured is false
 and verified_command_line is null and verified_initiator_command_line is null") = 1 ]]
[[ $(psql -c "select count(*) from aftershock_curated.defender_process_observations where host='lnx01' and process_name is null and initiator_name is null and command_captured is null") = 1 ]]
[[ $(psql -c "select count(*) from aftershock_curated.defender_process_observations p where to_jsonb(p)::text like '%private-%'") = 0 ]]

before=$(psql -c "select string_agg(id,',' order by id) from aftershock_curated.defender_process_observations")
psql -c "update defender_xdr.deviceprocessevents set doc=doc || '{\"DeviceId\":\"another-private-canary\"}'::jsonb"
{ printf "set timezone to 'America/Denver';\n"; cat "$root/supabase/refresh-defender-process-observations.sql"; } | psql
[[ $(psql -c "select string_agg(id,',' order by id) from aftershock_curated.defender_process_observations") = "$before" ]]

# Live access contracts and hard input checks on the publishing relation.
deny() {
  local result
  if result=$(psql -c "$1" 2>&1); then
    printf 'A required database denial did not occur\n' >&2
    return 1
  fi
  [[ "$result" == *"$2"* ]]
}
for role in anon authenticated service_role aftershock_curated_writer; do
  deny "set role $role; select * from aftershock_curated.defender_process_observations" 'permission denied'
done
deny "set role aftershock_vercel_reader; select * from defender_xdr.deviceprocessevents" 'permission denied'
deny "set role aftershock_vercel_reader; delete from aftershock_curated.defender_process_observations" 'permission denied'
deny "update aftershock_curated.defender_process_observations set verified_command_line='private-command-canary'" 'violates check constraint'
deny "update aftershock_curated.defender_process_observations set verified_command_line='\"SenseNdr.exe\" -' where process_name is null" 'violates check constraint'
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.defender_process_observations") = 4 ]]

psql -c 'delete from defender_xdr.deviceprocessevents where id=2'
psql < "$root/supabase/refresh-defender-process-observations.sql"
[[ $(psql -c "select count(*) from aftershock_curated.defender_process_observations") = 3 ]]
printf 'Defender process catalog, safe exact commands, cohort replay, stale removal and role isolation verified in local Postgres\n'
