#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
container="aftershock-4104-test-$$"
trap 'docker rm -f "$container" >/dev/null 2>&1 || true' EXIT
docker run --pull never --detach --name "$container" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine >/dev/null
psql() { docker exec -i "$container" psql -qAt --username postgres --dbname postgres --set ON_ERROR_STOP=1 "$@"; }
for attempt in {1..30}; do
  if psql -c 'select 1' >/dev/null 2>&1; then break; fi
  if [[ $attempt = 30 ]]; then printf 'Fixture database did not start\n' >&2; exit 1; fi
  sleep 1
done
psql <<'SQL'
create role anon;
create role authenticated;
create role service_role;
create schema elastic;
create table elastic.windows_powershell_operational (
  id bigint primary key, ts timestamptz not null, es_index text, es_id text, doc jsonb not null
);
SQL
psql < "$root/supabase/migrations/20261209193348_aftershock_curated_observations.sql"
for migration in "$root"/supabase/migrations/*_aftershock_powershell_4104_context.sql; do psql < "$migration"; done
psql <<'SQL'
with samples(n, minute, host, count) as (
  values (1,5,'ws01',2),(2,3,'dc01',1),(3,2,'ws02',1),(4,1,'ws04',2),(5,4,'ws03',1),(6,4,'fs01',1)
)
insert into aftershock_curated.observations
  (event_id, observed_at, source, dataset, host, process, event_type, event_code, event_action, platform, catalog_matches)
select lpad((n * 10 + g)::text, 64, '0'), make_timestamptz(2026,12,7,0,minute,0,'UTC'),
  'elastic','windows-powershell',host,'','powershell','4104','powershell','windows','[]'
from samples cross join lateral generate_series(1,count) as g;

with samples(id, minute, host, computer, key, sequence, total, script, path, bad_time) as (
  values
    (1,5,'ws01','WS01.corp.mizanchain.com','valid-a','1','2','"fixture-source-canary"'::jsonb,'"fixture-path-canary"'::jsonb,false),
    (2,5,'ws01','ws01','valid-b','2','2','"   "'::jsonb,'null'::jsonb,false),
    (3,3,'dc01','dc01','bad-fragment','4','2','{"misleading":true}'::jsonb,'["private"]'::jsonb,false),
    (4,2,'ws02','ws02','count-a','1','1','"text"'::jsonb,'null'::jsonb,false),
    (5,2,'ws02','ws02','count-b','1','1','"text"'::jsonb,'null'::jsonb,false),
    (6,1,'ws04','ws04','duplicate-es','1','1','"text"'::jsonb,'null'::jsonb,false),
    (7,1,'ws04','ws04','duplicate-es','1','1','"text"'::jsonb,'null'::jsonb,false),
    (8,4,'ws03','ws02','incorrect-host','1','1','"text"'::jsonb,'null'::jsonb,false),
    (9,4,'fs01','fs01','invalid-time','1','1','"text"'::jsonb,'null'::jsonb,true)
)
insert into elastic.windows_powershell_operational
select id, ts, 'dataset-fixture', key,
  jsonb_build_object(
    '@timestamp', case when bad_time then '2026-12-07T00:04:31.000Z' else to_char(ts at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') end,
    'event',jsonb_build_object('code','4104','dataset','windows.powershell_operational'),
    'winlog',jsonb_build_object('computer_name', computer,'event_id',4104,'provider_name','Microsoft-Windows-PowerShell', 'channel','Microsoft-Windows-PowerShell/Operational'),
    'host',jsonb_build_object('name', host),
    'file',jsonb_build_object('path',path),
    'powershell',jsonb_build_object('sequence', sequence,'total',total,'file',jsonb_build_object('script_block_text',script))
  )
from samples cross join lateral (select make_timestamptz(2026,12,7,0,minute,30,'UTC') as ts) as clock;
SQL
refresh() { psql < "$root/supabase/refresh-powershell-4104-context.sql"; }
refresh
snapshot="set role aftershock_vercel_reader; select host,observation_count,script_text_present,named_path_present,fragment_metadata_count,fragmented_count,max_fragments from aftershock_curated.powershell_4104_context order by host;"
[[ $(psql -c "$snapshot") = $'dc01|1|0|0|0|0|\nws01|2|1|1|2|2|2' ]]
refresh
[[ $(psql -c "$snapshot") = $'dc01|1|0|0|0|0|\nws01|2|1|1|2|2|2' ]]
deny() {
  local sql=$1 reason=$2 output
  if output=$(psql -c "$sql" 2>&1); then
    printf 'Expected SQL denial did not occur\n' >&2; return 1
  fi
  [[ $output == *"$reason"* ]]
}
for role in anon authenticated service_role aftershock_curated_writer; do
  deny "set role $role; select * from aftershock_curated.powershell_4104_context;" 'permission denied'
done
deny 'set role aftershock_vercel_reader; select doc from elastic.windows_powershell_operational;' 'permission denied'
deny 'set role aftershock_vercel_reader; update aftershock_curated.powershell_4104_context set script_text_present=0;' 'permission denied'
deny "insert into aftershock_curated.powershell_4104_context values ('2026-12-07 00:00:00+00','ws03',1,0,0,1,1,1);" 'powershell_4104_context_bounds'
deny "insert into aftershock_curated.powershell_4104_context values ('2026-12-07 00:00:01+00','ws03',1,0,0,0,0,null);" 'powershell_4104_context_run_minute'
psql -c 'delete from elastic.windows_powershell_operational where id=1;'
refresh_slice() {
  {
    printf '%s\n' 'begin;' \
      "set local aftershock.powershell_4104_from = '$1';" \
      "set local aftershock.powershell_4104_to = '$2';"
    cat "$root/supabase/refresh-powershell-4104-context.sql"
    printf '%s\n' 'commit;'
  } | psql
}
refresh_slice '2026-12-07T00:03:00Z' '2026-12-07T00:04:00Z'
[[ $(psql -c "$snapshot") = $'dc01|1|0|0|0|0|\nws01|2|1|1|2|2|2' ]]
refresh_slice '2026-12-07T00:05:30Z' '2026-12-07T00:06:00Z'
[[ $(psql -c "$snapshot") = $'dc01|1|0|0|0|0|\nws01|2|1|1|2|2|2' ]]
refresh_slice '2026-12-07T00:05:00Z' '2026-12-07T00:06:00Z'
[[ $(psql -c "$snapshot") = 'dc01|1|0|0|0|0|' ]]
printf 'PowerShell 4104 cohort refresh, replay, mismatch rejection, bounds, stale removal, and privileges verified.\n'
