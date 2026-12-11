#!/usr/bin/env bash
# Runs the database-backed search and inspector tests in tests/datasets/supabase-search.test.ts
# against a disposable Postgres with the genuine roles and migrations.
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
repo=$(cd "$root/../.." && pwd)
container="aftershock-event-search-test-$$"
trap 'docker rm -f "$container" >/dev/null 2>&1 || true' EXIT

docker run --pull never --detach --name "$container" -e POSTGRES_HOST_AUTH_METHOD=trust \
  -e POSTGRES_DB=aftershock_fixture -p 127.0.0.1::5432 postgres:17-alpine >/dev/null
for attempt in {1..45}; do
  if docker exec "$container" pg_isready -h 127.0.0.1 -q; then break; fi
  if [[ $attempt = 45 ]]; then printf 'Fixture Postgres did not start\n' >&2; exit 1; fi
  sleep 1
done
docker exec -i "$container" psql -q --username=postgres --dbname=aftershock_fixture --set=ON_ERROR_STOP=1 <<'SQL'
create role anon;
create role authenticated;
create role service_role;
SQL
port=$(docker port "$container" 5432/tcp | cut -d: -f2)
# The migrations create the reader role; the test enables its login after them.
ARTEX_TEST_POSTGRES_URL="postgresql://postgres:fixture@127.0.0.1:$port/aftershock_fixture" \
ARTEX_TEST_POSTGRES_READER_URL="postgresql://aftershock_vercel_reader:fixture@127.0.0.1:$port/aftershock_fixture" \
  node --test "$repo/tests/datasets/supabase-search.test.ts"
