#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
container="aftershock-unified-inspector-search-test-$$"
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
create table defender_xdr.deviceprocessevents(id bigint primary key, doc jsonb not null);
insert into defender_xdr.deviceprocessevents values (99, '{"canary":"not-public"}');
SQL

# Apply the genuine schemas and reader policy so a fixture cannot give the
# reader more privileges than production needs.
for suffix in aftershock_curated_observations aftershock_curated_windows_streams optimize_curated_event_search \
              aftershock_command_evidence_defender_streams aftershock_device_network_inventory \
              aftershock_defender_process_observations aftershock_unified_inspector_search; do
  for migration in "$root"/supabase/migrations/*_"$suffix".sql; do
    psql < "$migration"
  done
done

psql <<'SQL'
insert into aftershock_curated.observations
  (event_id,observed_at,source,dataset,host,process,event_type,event_code,event_action,platform,catalog_matches,command_evidence)
values
  (repeat('1',64),'2026-12-06 18:42:00+00','azure','defender-device-process','ws01','test.exe','process-start','','process_start','windows','[]','mixed'),
  (repeat('2',64),'2026-12-07 00:05:00+00','elastic','windows-security','ws04','msedge.exe','process-start','4688','process_start','windows','[]','recorded'),
  (repeat('3',64),'2026-12-07 00:05:00+00','elastic','windows-powershell','ws01','','powershell','4104','powershell','windows','[]','');
refresh materialized view aftershock_curated.observation_counts;

insert into aftershock_curated.device_network_inventory (id,observed_at,host) values
  (repeat('a',64),'2026-12-05 10:23:00+00','ws03'),
  (repeat('b',64),'2026-12-06 18:42:00+00','lnx01');

insert into aftershock_curated.defender_process_observations
  (id,observed_at,host,process_name,action,command_captured,hash_types,initiator_hash_types)
values
  (repeat('4',64),'2026-12-06 18:41:00+00','ws01','test.exe','process_created',true,'{}','{}'),
  (repeat('5',64),'2026-12-06 18:41:00+00','ws01','test.exe','process_created',false,'{}','{}'),
  (repeat('6',64),'2026-12-06 18:42:00+00','ws01','test.exe','process_created',true,'{}','{}'),
  (repeat('7',64),'2026-12-07 00:05:00+00','ws04','msedge.exe','process_created',true,'{}','{}'),
  (repeat('8',64),'2026-12-07 00:06:00+00','lnx01',null,'process_created',null,'{}','{}'),
  (repeat('9',64),'2026-12-07 00:06:00+00','ws01','test.exe','other',true,'{}','{}');
SQL

# Compare ordered names, types and typmods, including timestamp precision.
for pair in 'observations search_observations' 'observation_counts search_observation_counts'; do
  read -r old new <<< "$pair"
  signature() {
    psql -c "select string_agg(attname || ':' || format_type(atttypid,atttypmod), ',' order by attnum)
      from pg_attribute where attrelid='aftershock_curated.$1'::regclass and attnum>0 and not attisdropped"
  }
  [[ $(signature "$old") = "$(signature "$new")" ]]
done

reader() { psql -c "set role aftershock_vercel_reader; $1"; }
[[ $(reader "select string_agg(left(event_id,1),'' order by event_id) from aftershock_curated.search_observations") = 1234589ab ]]
[[ $(reader "select count(*) from aftershock_curated.search_observations where observed_at >= '2026-12-06 18:42:00+00' and observed_at < '2026-12-07 00:06:00+00'") = 4 ]]
[[ $(reader "select dataset || '/' || platform || '/' || event_action from aftershock_curated.search_observations where event_id=repeat('b',64)") = defender-device-network-info/linux/network_inventory ]]
[[ $(reader "select count(*) from aftershock_curated.search_observations where event_id=repeat('8',64) and process='' and platform='linux' and event_type='process-start' and command_evidence=''") = 1 ]]
[[ $(reader "select count(*) from aftershock_curated.search_observations where event_id=repeat('9',64) and event_type='process-observation' and event_action='process_observation' and command_evidence=''") = 1 ]]
[[ $(reader "select sum(weight) from aftershock_curated.search_observation_counts where source='azure' and dataset='defender-device-process' and process='test.exe' and observed_at='2026-12-06 18:41:00+00'") = 2 ]]
[[ $(reader "select sum(weight) from aftershock_curated.search_observation_counts") = 9 ]]
[[ $(reader "select event_code || '/' || command_evidence from aftershock_curated.search_observations where event_id=repeat('2',64)") = 4688/recorded ]]

deny() {
  local result
  if result=$(psql -c "$1" 2>&1); then
    printf 'A required database denial did not occur\n' >&2
    return 1
  fi
  [[ "$result" == *'permission denied'* ]]
}
for role in anon authenticated service_role aftershock_curated_writer; do
  for view in search_defender_profiles search_observations search_observation_counts; do
    deny "set role $role; select * from aftershock_curated.$view"
  done
done
deny 'set role aftershock_vercel_reader; select doc from defender_xdr.deviceprocessevents'

# Confirm the view cannot use its owner to bypass an underlying read denial.
psql -c 'revoke select on aftershock_curated.device_network_inventory from aftershock_vercel_reader'
deny 'set role aftershock_vercel_reader; select * from aftershock_curated.search_observations'
deny 'set role aftershock_vercel_reader; select * from aftershock_curated.search_observation_counts'

printf 'Unified search projections verified row IDs, incident boundaries, count parity and read isolation\n'
