#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
container="aftershock-stream-catalog-test-$$"
trap 'docker rm -f "$container" >/dev/null 2>&1 || true' EXIT

docker run --pull never --detach --name "$container" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine >/dev/null
psql() { docker exec -i "$container" psql -qAt --username postgres --dbname postgres --set ON_ERROR_STOP=1 "$@"; }
for attempt in {1..30}; do
  if psql -c 'select 1' >/dev/null 2>&1; then break; fi
  if [[ $attempt = 30 ]]; then printf 'Fixture Postgres did not start\n' >&2; exit 1; fi
  sleep 1
done

psql <<'SQL'
create role anon;
create role authenticated;
create role service_role;
create role aftershock_curated_writer;
create role aftershock_vercel_reader;
create schema aftershock_curated;
create schema defender_xdr;
grant usage on schema aftershock_curated to anon, authenticated, service_role, aftershock_curated_writer, aftershock_vercel_reader;
SQL

refresh="$root/supabase/refresh-defender-stream-catalog.sql"
while IFS= read -r dataset; do
  [[ $dataset =~ ^[a-z]+$ ]]
  psql -c "create table defender_xdr.$dataset (ts timestamptz, doc jsonb)" </dev/null
done < <(sed -nE 's/^  from bounds left join defender_xdr\.([a-z]+) as source .*/\1/p' "$refresh")

psql < "$root/supabase/migrations/20261209204406_aftershock_defender_stream_catalog.sql"
psql <<'SQL'
insert into defender_xdr.deviceprocessevents values
  ('2026-12-04T23:59:59Z', '{}'),
  ('2026-12-05T00:00:00Z', '{}'),
  ('2026-12-05T00:59:59.999999Z', '{}'),
  ('2026-12-07T22:15:27.123456Z', '{}'),
  ('2026-12-08T00:00:00Z', '{}'),
  (null, '{}');
insert into defender_xdr.identityinfo values ('2026-12-05T16:33:44Z', '{"Type":"OtherSourceLabel"}');
SQL
psql < "$refresh"
psql < "$refresh"

[[ $(psql -c 'set role aftershock_vercel_reader; select count(*) from aftershock_curated.defender_stream_catalog') = 28 ]]
[[ $(psql -c "set role aftershock_vercel_reader; select observation_count,first_at,last_at from aftershock_curated.defender_stream_catalog where dataset='deviceprocessevents'") = '3|2026-12-05 00:00:00+00|2026-12-07 22:15:00+00' ]]
[[ $(psql -c "set role aftershock_vercel_reader; select cardinality(hourly_counts), hourly_counts[1], hourly_counts[2], hourly_counts[71], hourly_counts[72] from aftershock_curated.defender_stream_catalog where dataset='deviceprocessevents'") = '72|2|0|1|0' ]]
[[ $(psql -c "set role aftershock_vercel_reader; select observation_count from aftershock_curated.defender_stream_catalog where dataset='identityinfo'") = 1 ]]
[[ $(psql -c "select count(*) from aftershock_curated.defender_stream_catalog where observation_count=0 and first_at is null and last_at is null and hourly_counts=array_fill(0,array[72])") = 26 ]]
[[ $(psql -c "select relrowsecurity and relforcerowsecurity from pg_class where oid='aftershock_curated.defender_stream_catalog'::regclass") = t ]]

deny() {
  local statements=$1 expected=$2 result
  if result=$(psql -c "$statements" 2>&1); then
    printf 'A required database denial did not occur\n' >&2
    return 1
  fi
  [[ "$result" == *"$expected"* ]]
}
for role in anon authenticated service_role aftershock_curated_writer; do
  deny "set role $role; select * from aftershock_curated.defender_stream_catalog" 'permission denied'
done
deny 'set role aftershock_vercel_reader; select * from defender_xdr.deviceprocessevents' 'permission denied'
deny 'set role aftershock_vercel_reader; update aftershock_curated.defender_stream_catalog set observation_count=0' 'permission denied'
deny 'set role aftershock_vercel_reader; delete from aftershock_curated.defender_stream_catalog' 'permission denied'
deny "insert into aftershock_curated.defender_stream_catalog values ('unknown', 0, null, null, array_fill(0,array[72]))" 'defender_stream_known_dataset'
deny "update aftershock_curated.defender_stream_catalog set first_at=null where dataset='deviceprocessevents'" 'defender_stream_coverage_bounds'
deny "update aftershock_curated.defender_stream_catalog set first_at='2026-12-05 00:00:01+00' where dataset='deviceprocessevents'" 'defender_stream_coverage_bounds'
deny "update aftershock_curated.defender_stream_catalog set hourly_counts=array_fill(0,array[72]) where dataset='deviceprocessevents'" 'defender_stream_hourly_coverage'
deny "update aftershock_curated.defender_stream_catalog set hourly_counts=array_fill(0,array[71]) where dataset='deviceevents'" 'defender_stream_hourly_coverage'
deny "update aftershock_curated.defender_stream_catalog set hourly_counts[1]=-1 where dataset='deviceevents'" 'defender_stream_hourly_coverage'
deny "update aftershock_curated.defender_stream_catalog set hourly_counts[1]=null where dataset='deviceevents'" 'defender_stream_hourly_coverage'
deny "update aftershock_curated.defender_stream_catalog set hourly_counts=array_fill(0,array[8,9]) where dataset='deviceevents'" 'defender_stream_hourly_coverage'
deny "update aftershock_curated.defender_stream_catalog set hourly_counts=array_fill(0,array[72],array[0]) where dataset='deviceevents'" 'defender_stream_hourly_coverage'

psql -c 'delete from defender_xdr.deviceprocessevents'
psql < "$refresh"
[[ $(psql -c "set role aftershock_vercel_reader; select observation_count,first_at,last_at from aftershock_curated.defender_stream_catalog where dataset='deviceprocessevents'") = '0||' ]]
[[ $(psql -c "set role aftershock_vercel_reader; select hourly_counts=array_fill(0,array[72]) from aftershock_curated.defender_stream_catalog where dataset='deviceprocessevents'") = t ]]
printf '%s\n' 'Defender stream catalog verified for all 28 tables, 72 UTC bins, bounds, refresh and reader-only access.'
