#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
container="aftershock-windows-process-context-test-$$"
trap 'docker rm -f "$container" >/dev/null 2>&1 || true' EXIT

docker run --pull never --detach --name "$container" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine >/dev/null
psql() { docker exec -i "$container" psql -qAt --username postgres --dbname postgres --set ON_ERROR_STOP=1 "$@"; }
for attempt in {1..20}; do
  if psql -c 'select 1' >/dev/null 2>&1; then break; fi
  if [[ $attempt = 20 ]]; then printf 'Fixture Postgres did not start\n' >&2; exit 1; fi
  sleep 1
done
psql <<'SQL'
create role anon;
create role authenticated;
create role service_role;
create schema law_mizan_soc;
create table law_mizan_soc.securityevent(id bigint primary key, ts timestamptz not null, doc jsonb not null);
SQL
psql < "$root/supabase/migrations/20261209193348_aftershock_curated_observations.sql"
psql < "$root/supabase/migrations/20261209203302_aftershock_windows_signin_context.sql"
for migration in "$root"/supabase/migrations/*_aftershock_windows_process_context.sql; do psql < "$migration"; done
psql <<'SQL'
insert into aftershock_curated.observations
  (event_id,observed_at,source,dataset,host,process,event_type,event_code,event_action,platform,catalog_matches)
select lpad(id::text,64,'0'), at::timestamptz, source, 'windows-security', 'ws04', process,
  'process-start', '4688', 'process_start', 'windows', '[]'::jsonb
from (values
  (1,'2026-12-07T00:05:00Z','azure','msedge.exe'),
  (2,'2026-12-07T00:05:00Z','elastic','msedge.exe'),
  (3,'2026-12-07T00:04:00Z','azure','msedge.exe'),
  (4,'2026-12-07T00:04:00Z','azure','msedge.exe'),
  (5,'2026-12-07T00:03:00Z','azure','msedge.exe'),
  (6,'2026-12-07T00:03:00Z','azure','cmd.exe'),
  (7,'2026-12-07T00:02:00Z','azure','msedge.exe'),
  (8,'2026-12-07T00:01:00Z','azure','msedge.exe'),
  (9,'2026-12-07T00:00:00Z','elastic','msedge.exe')
) v(id,at,source,process);

insert into law_mizan_soc.securityevent
select id, at::timestamptz, jsonb_build_object(
  'EventID','4688','EventSourceName','Microsoft-Windows-Security-Auditing','Computer','WS04.corp.mizanchain.com',
  'TimeGenerated', source_at,'EventRecordId',native_id,'NewProcessName',concat('C:',chr(92),'approved',chr(92),process),
  'ParentProcessName',concat('C:',chr(92),'private-path-canary',chr(92),creator),
  'CommandLine',command,'MandatoryLabel',integrity,'TokenElevationType',elevation,'TargetUserName','private-account-canary')
from (values
  (1,'2026-12-07T00:05:12Z','2026-12-07T00:05:12Z',1,'MSEDGE.EXE','msedge.exe','"private-command-canary"'::jsonb,'S-1-16-8192','%%1936'),
  (2,'2026-12-07T00:04:12Z','2026-12-07T00:04:12Z',2,'msedge.exe','msedge.exe','"-"','S-1-16-8192','%%1936'),
  (3,'2026-12-07T00:03:12Z','2026-12-07T00:03:12Z',3,'msedge.exe','msedge.exe','"-"','S-1-16-8192','%%1936'),
  (4,'2026-12-07T00:03:13Z','2026-12-07T00:03:13Z',3,'cmd.exe','msedge.exe','"-"','S-1-16-8192','%%1936'),
  (5,'2026-12-07T00:02:12Z','2026-12-07T00:02:13Z',5,'msedge.exe','msedge.exe','"-"','S-1-16-8192','%%1936'),
  (6,'2026-12-07T00:01:12Z','2026-12-07T00:01:12Z',6,'msedge.exe','private-binary.exe','["bad"]','private-label-canary','private-elevation-canary'),
  (7,'2026-12-07T00:00:12Z','2026-12-07T00:00:12Z',7,'msedge.exe','msedge.exe','"-"','S-1-16-8192','%%1936')
) v(id,at,source_at,native_id,process,creator,command,integrity,elevation);
SQL
refresh() { psql < "$root/supabase/refresh-windows-process-context.sql"; }
refresh
[[ $(psql -c 'select count(*) from aftershock_curated.windows_process_context') = 2 ]]
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.windows_process_context
  where observed_at='2026-12-07T00:05:00Z' and host='ws04' and process_name='msedge.exe' and observation_count=1
  and parent_processes='{\"msedge.exe\":1}'::jsonb and integrity_levels='{\"medium\":1}'::jsonb
  and token_elevations='{\"default\":1}'::jsonb and command_line_count=1") = 1 ]]
[[ $(psql -c "select count(*) from aftershock_curated.windows_process_context where observed_at='2026-12-07T00:01:00Z'
  and parent_processes='{}' and integrity_levels='{}' and token_elevations='{}' and command_line_count=0") = 1 ]]
before=$(psql -c 'select jsonb_agg(to_jsonb(c) order by observed_at) from aftershock_curated.windows_process_context c')
[[ $before != *private-* ]]
refresh
[[ $(psql -c 'select jsonb_agg(to_jsonb(c) order by observed_at) from aftershock_curated.windows_process_context c') = "$before" ]]
deny() {
  local result
  if result=$(psql -c "$1" 2>&1); then printf 'A required database denial did not occur\n' >&2; return 1; fi
  [[ $result == *"$2"* ]]
}
for role in anon authenticated service_role aftershock_curated_writer; do
  deny "set role $role; select * from aftershock_curated.windows_process_context" 'permission denied'
done
deny "set role aftershock_vercel_reader; select * from law_mizan_soc.securityevent" 'permission denied'
deny "set role aftershock_vercel_reader; update aftershock_curated.windows_process_context set command_line_count=0" 'permission denied'
deny "update aftershock_curated.windows_process_context set parent_processes='{\"unknown.exe\":1}'" 'windows_process_context_metrics'
deny "update aftershock_curated.windows_process_context set command_line_count=2" 'windows_process_context_cohort'
psql -c 'delete from law_mizan_soc.securityevent where id=1'
refresh
[[ $(psql -c 'select count(*) from aftershock_curated.windows_process_context') = 1 ]]
printf 'Windows Security 4688 fixture passed, including same-cohort checks, stale removal and role isolation.\n'
