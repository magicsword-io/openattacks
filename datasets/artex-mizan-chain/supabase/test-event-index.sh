#!/usr/bin/env bash
# Applies every migration to a disposable Postgres, loads real sample records
# into replica raw tables, runs the event index refresh and checks the
# normalized fields, rollups, replay, document lookup and reader grants.
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
repo=$(cd "$root/../.." && pwd)
container="aftershock-event-index-test-$$"
trap 'docker rm -f "$container" >/dev/null 2>&1 || true' EXIT

docker run --pull never --detach --name "$container" -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17-alpine >/dev/null
psql() { docker exec -i -e PGOPTIONS='-c client_min_messages=warning' "$container" psql -qAt --username postgres --dbname postgres --set ON_ERROR_STOP=1 "$@"; }
reader() { docker exec -i "$container" psql -qAt --username aftershock_vercel_reader --dbname postgres --set ON_ERROR_STOP=1 "$@"; }
for attempt in {1..45}; do
  if psql -c 'select 1' >/dev/null 2>&1; then break; fi
  if [[ $attempt = 45 ]]; then printf 'Fixture Postgres did not start\n' >&2; exit 1; fi
  sleep 1
done

psql <<'SQL'
create role anon;
create role authenticated;
create role service_role;
SQL
for migration in "$root"/supabase/migrations/*.sql; do psql < "$migration"; done
psql -c 'alter role aftershock_vercel_reader login'

# Replica raw tables with the production column shape, then the samples.
psql <<'SQL'
do $$
declare source record;
begin
  for source in select raw_schema, raw_table from aftershock_curated.event_sources loop
    execute format('create schema if not exists %I', source.raw_schema);
    execute format('create table if not exists %I.%I (id bigint primary key, ts timestamptz, doc jsonb)', source.raw_schema, source.raw_table);
  end loop;
end $$;
create table fixture (name text, raw_table text, id bigint, ts timestamptz, doc jsonb);
SQL
node -e '
  const literal = value => "'\''" + String(value).replace(/'\''/g, "'\'''\''") + "'\''";
  const rows = process.argv.slice(1).flatMap(file => JSON.parse(require("fs").readFileSync(file, "utf8")));
  for (const row of rows) {
    console.log(`insert into fixture values (${literal(row.name)}, ${literal(row.table)}, ${Number(row.id)}, ${literal(row.ts)}, ${literal(JSON.stringify(row.doc))}::jsonb);`);
  }
' "$repo/tests/datasets/fixtures/raw-events.json" "$repo/tests/datasets/fixtures/network-events.json" | psql
psql <<'SQL'
do $$
declare row fixture;
begin
  if (select count(*) from fixture) = 0 then raise exception 'fixture did not load'; end if;
  for row in select * from fixture loop
    execute format('insert into %s (id, ts, doc) values ($1, $2, $3)', row.raw_table) using row.id, row.ts, row.doc;
  end loop;
  -- A record without a usable time is skipped, not indexed at the epoch.
  insert into law_mizan_soc.event (id, ts, doc) values (999999, null, '{"Computer":"dc01"}');
end $$;
-- An ordered 3,000-row table spanning 18 hours exercises window sampling.
insert into law_mizan_soc.heartbeat (id, ts, doc)
select g, timestamptz '2026-12-06 12:00:00+00' + (g - 1) * interval '21.6 seconds', jsonb_build_object('Computer', 'ws01', 'Category', 'Direct Agent')
from generate_series(1, 3000) as g;
-- A sampled table entirely outside the window.
insert into elastic.mizan_dc_wmi (id, ts, doc)
select g, timestamptz '2026-12-05 06:00:00+00' + g * interval '1 second', jsonb_build_object('message', 'wmi ' || g)
from generate_series(1, 300) as g;
SQL
fixture_rows=$(( $(psql -c 'select count(*) from fixture') + 3300 ))

check() {
  local label=$1 expected=$2 actual
  actual=$(psql -c "$3")
  if [[ "$actual" != "$expected" ]]; then
    printf 'FAIL %s\n  expected: %s\n  actual:   %s\n' "$label" "$expected" "$actual" >&2
    exit 1
  fi
  printf 'ok   %s\n' "$label"
}
field() { printf "select %s from aftershock_curated.events where (source_id, raw_id) in (select s.source_id, f.id from fixture f join aftershock_curated.event_sources s on f.raw_table = s.raw_schema || '.' || s.raw_table where f.name = '%s')" "$2" "$1"; }

# The incident window is queued first. Small tables are queued whole; the
# ordered heartbeat table is sampled, so only its overlapping blocks queue.
check 'window queue completes' 0 "select aftershock_curated.queue_event_window('2026-12-06 18:42+00', '2026-12-07 00:06+00', 'incident window', 10::smallint, 20::smallint, 90, 30, 100)"
check 'window sampling skips most of an ordered table' 't' \
  "select sum(hi_id - lo_id + 1) between 900 and 1600 from aftershock_curated.event_index_ranges r join aftershock_curated.event_sources s using (source_id) where s.raw_table = 'heartbeat' and r.label = 'incident window'"
check 'empty tables get no marker' 0 "select count(*) from aftershock_curated.event_index_ranges r join aftershock_curated.event_sources s using (source_id) where s.raw_table = 'usage'"
check 'a table outside the window queues raw id 1 pending' '1|1|1|' \
  "select lo_id || '|' || hi_id || '|' || next_id || '|' || coalesce(done_at::text, '') from aftershock_curated.event_index_ranges r join aftershock_curated.event_sources s using (source_id) where s.raw_table = 'mizan_dc_wmi'"
check 'window resume queues nothing twice' 0 "select aftershock_curated.queue_event_window('2026-12-06 18:42+00', '2026-12-07 00:06+00', 'incident window', 10::smallint, 20::smallint, 90, 30, 100)"
# A zero-second budget still commits exactly one chunk, then resumes.
psql -c 'call aftershock_curated.refresh_event_index(0, 100000)'
check 'one chunk per exhausted budget' 1 'select count(*) from aftershock_curated.event_index_ranges where next_id > lo_id'
psql -c 'call aftershock_curated.refresh_event_index(120, 100000)'
check 'window rows indexed before the rest' 't' \
  "select count(*) between 900 and 1600 from aftershock_curated.events e join aftershock_curated.event_sources s using (source_id) where s.raw_table = 'heartbeat'"
# A held lock makes a run exit without work; it proceeds once released.
docker exec -d "$container" psql -U postgres -d postgres -c "begin; select pg_advisory_xact_lock(hashtext('aftershock_curated.refresh_event_index')); select pg_sleep(4); commit;"
sleep 1
before=$(psql -c 'select count(*) from aftershock_curated.events')
psql -c 'call aftershock_curated.refresh_event_index(60, 100000)'
check 'a held lock blocks the refresh' "$before" 'select count(*) from aftershock_curated.events'
sleep 4
# An empty table that receives its first rows after the window is queued.
psql -c "insert into law_mizan_soc.usage (id, ts, doc) select g, timestamptz '2026-12-06 20:00:00+00', jsonb_build_object('Computer', 'dc01') from generate_series(1, 3) g" >/dev/null
fixture_rows=$(( fixture_rows + 3 ))
# Everything else, and any later import, is the id gap after the window.
psql -c "select aftershock_curated.queue_event_gaps()" >/dev/null
psql -c 'call aftershock_curated.refresh_event_index(120, 100000)'
check 'every timed record indexed once' "$fixture_rows" 'select count(*) from aftershock_curated.events'
check 'untimed record skipped' 0 "select count(*) from aftershock_curated.events where raw_id = 999999"
check 'queue drained' 0 'select count(*) from aftershock_curated.event_index_ranges where done_at is null'
check 'minute rollup equals events' "$fixture_rows" 'select sum(weight) from aftershock_curated.event_counts'
check 'hour rollup equals events' "$fixture_rows" 'select sum(weight) from aftershock_curated.event_counts_hourly'
check 'Sentinel 4688' 'dc01|appidcertstorecheck.exe|process-start|4688|4128|2448' \
  "$(field sentinel-4688 "host, process, event_type, event_code, process_id, parent_process_id")"
check 'Sentinel 4688 command line' '"C:\Windows\system32\appidcertstorecheck.exe"' "$(field sentinel-4688 command_line)"
check 'Sentinel 4624 is a sign-in' 'sign-in|4624' "$(field sentinel-4624 "event_type, event_code")"
check 'Elastic 4688' 'ca01|process-start|4688' "$(field elastic-4688 "host, event_type, event_code")"
check 'Elastic WFP 5156 is network' 'network|5156' "$(field elastic-5156 "event_type, event_code")"
check 'Sysmon types' 'process-start registry dns network' \
  "select string_agg(e.event_type, ' ' order by f.name) from aftershock_curated.events e join fixture f on f.id = e.raw_id and f.name in ('sysmon-1','sysmon-3','sysmon-13','sysmon-22') join aftershock_curated.event_sources s using (source_id) where s.dataset = 'windows-sysmon'"
check 'PowerShell 4104' 'ws07|powershell|4104|1644' "$(field ps-4104 "host, event_type, event_code, process_id")"
check 'Defender process start' 'k8s01|bash|process-start|30066|root' "$(field dpe "host, process, event_type, process_id, user_name")"
check 'Defender file actor is the initiating process' 'file' "$(field dfe "event_type")"
check 'LAW syslog' 'lnx01|audisp-syslog|syslog' "$(field law-syslog "host, process, event_type")"
check 'auditd args become the command line' 'egress01|grep -v grep|audit' "$(field auditd "host, command_line, event_type")"
check 'Defender {} placeholders fall through' '9136|908' "$(field dev "process_id, parent_process_id")"
check 'first rows of a once-empty table indexed' 3 "select count(*) from aftershock_curated.events e join aftershock_curated.event_sources s using (source_id) where s.raw_table = 'usage'"
check 'Defender network addresses' 't' "$(field dne "source_ip <> '' and destination_ip <> ''")"
check 'Elastic proxy addresses' 't' "$(field proxy "source_ip <> '' and destination_ip <> '' and event_type = 'network'")"

# Zeek and Suricata records (20261210180000), one real sample per shape.
net() { printf "select %s from aftershock_curated.events e join aftershock_curated.event_sources s using (source_id) join fixture f on f.raw_table = s.raw_schema || '.' || s.raw_table and f.id = e.raw_id where f.name = '%s'" "$2" "$1"; }
cols='e.host, e.user_name, e.source_ip, e.destination_ip, e.trace_id, e.event_type, e.event_code, e.event_action, e.message'
check 'network sources registered' '32|network|network-sensors' "select count(*) || '|' || min(source) || '|' || min(family) from aftershock_curated.event_sources where source_id >= 150"
check 'network samples all indexed' "$(node -e 'console.log(JSON.parse(require("fs").readFileSync(process.argv[1],"utf8")).length)' "$repo/tests/datasets/fixtures/network-events.json")" \
  "select count(*) from aftershock_curated.events e join aftershock_curated.event_sources s using (source_id) where s.source = 'network'"
check 'Zeek conn' 'lnx01||10.10.1.30|10.10.3.11|CZrswv1h1S2E0qn5K2|network|SF|ssl|TCP ssl 10.10.1.30:37738 (lnx01) -> 10.10.3.11:10250 (k8s02) SF' "$(net zeek-conn "$cols")"
check 'Zeek DNS with answers' 'ws06||10.10.2.15|10.10.1.10|CoCKX6D1Hvo2DJKjc|dns|NOERROR|A|DNS A array806.prod.do.dsp.mp.microsoft.com -> 72.154.7.99' "$(net zeek-dns-answer "$cols")"
check 'Zeek DNS NXDOMAIN' 'dc01||10.10.1.10|168.63.129.16|CEgORi2HU3YYl0KJ62|dns|NXDOMAIN|AAAA|DNS AAAA lnx01.reddog.microsoft.com NXDOMAIN' "$(net zeek-dns-nxdomain "$cols")"
check 'Zeek HTTP' 'web01||10.10.1.20|10.10.1.30|C8MM8M3aOOrrAGSSId|web|401|POST|HTTP POST 10.10.1.30/api/login 401' "$(net zeek-http "$cols")"
check 'Zeek TLS' 'ws01||10.10.2.10|74.243.77.184|CrqlMY11cabIdYHK2k|tls|TLSv12|established|TLS edr-aec0a.aea.endpoint.security.microsoft.com TLSv12 [self-signed certificate in certificate chain]' "$(net zeek-ssl "$cols")"
check 'Zeek file hash in the message' 'web01||10.10.4.4|10.10.1.20|CQeePF4FQirmPoX6lc|file|text/html|HTTP|File HTTP text/html 1081 bytes sha256:e3bee9e739f611aeaaa5d33e8f0025805e6e3f47d23df6bf9657a6eca0ee1edc' "$(net zeek-files "$cols")"
check 'Zeek Kerberos user and error' 'web01|adm.r.cruz|10.10.1.20|10.10.1.10|CtMSHcqwIe1LkKuTe|kerberos|KDC_ERR_PREAUTH_REQUIRED|AS|Kerberos AS adm.r.cruz/MIZAN -> krbtgt/MIZAN FAILED KDC_ERR_PREAUTH_REQUIRED' "$(net zeek-kerberos-user "$cols")"
check 'Zeek Kerberos without a client name' 'ws02||10.10.2.11|10.10.1.10|CgiO4B4sLfZGHgkH47|kerberos||AP|Kerberos AP /CORP.MIZANCHAIN.COM -> LDAP/dc01.corp.mizanchain.com/corp.mizanchain.com' "$(net zeek-kerberos "$cols")"
check 'Zeek NTLM account' 'web01|web01$|10.10.1.20|10.10.1.10|Cuo4IBv1bznc4rW0l|sign-in||success|NTLM MIZAN\web01$ from web01 to dc01.corp.mizanchain.com' "$(net zeek-ntlm-user "$cols")"
check 'Zeek DCE-RPC' 'ws04||10.10.2.13|10.10.1.10|CtP3b31gJ0EPvmsKvf|rpc|drsuapi|DRSCrackNames|DCE-RPC drsuapi DRSCrackNames' "$(net zeek-dce-rpc "$cols")"
check 'Zeek notice' 'egress01||10.10.0.4|72.154.7.106|Cjbc724GqThq9FYKFe|alert||SSL::Invalid_Server_Cert|SSL::Invalid_Server_Cert: SSL certificate validation failed with (unable to get local issuer certificate) (CN=*.prod.do.dsp.mp.microsoft.com,OU=DSP,O=Microsoft,L=Redmond,ST=WA,C=US)' "$(net zeek-notice "$cols")"
check 'Zeek PostgreSQL user, pod addresses have no lab host' '|mizanpay_v2|10.42.1.46|10.42.0.26|C8m9qakXupagEQ2Wh|database|success|simple_query|PostgreSQL simple_query BEGIN db mizanpay_v2' "$(net zeek-postgresql "$cols")"
check 'Zeek known service' 'k8s02||10.10.3.11|||network-inventory|10250|SSL|New service SSL on 10.10.3.11:10250/tcp (k8s02)' "$(net zeek-known-services "$cols")"
check 'Zeek capture loss' 'metrics|Capture loss 0.22% (21 gaps of 9588 acks)' "$(net zeek-capture-loss 'e.event_type, e.message')"
check 'Zeek X.509 has no address or host' '|||certificate' "$(net zeek-x509 "e.host, e.source_ip, e.destination_ip, e.event_type")"
check 'Suricata alert in the lab' 'k8s01||10.10.3.10|168.63.129.16|2055216021505428|alert|2035478|allowed|ET HUNTING ZIP file exfiltration over raw TCP (Misc activity)' "$(net eve-alert-lab "$cols")"
check 'Suricata alert outside the lab hosts' '||10.42.1.0|10.42.0.28|1821920091346743|alert|2260000|allowed' "$(net eve-alert "e.host, e.user_name, e.source_ip, e.destination_ip, e.trace_id, e.event_type, e.event_code, e.event_action")"
check 'Suricata DNS answer' 'dc01||10.10.1.10|10.10.3.10|1499779719493002|dns|NOERROR|response|DNS A onedscolprdaen52.uaenorth.cloudapp.azure.com -> 40.120.77.181' "$(net eve-dns "$cols")"
check 'Suricata HTTP' 'k8s01||10.10.3.10|168.63.129.16|343537416047112|web|200|GET|HTTP GET 168.63.129.16/machine/?comp=goalstate 200' "$(net eve-http "$cols")"
check 'Suricata TLS server name' 'k8s01||10.10.3.10|191.215.36.104|1710582765333473|tls|TLS 1.3|tls|TLS es.agentic-ir.com TLS 1.3' "$(net eve-tls "$cols")"
check 'Suricata flow' '||10.42.0.1|10.42.0.25|870178210845602|network|closed|flow|Flow TCP http 10.42.0.1:39724 -> 10.42.0.25:8080 (closed, timeout)' "$(net eve-flow "$cols")"
check 'Suricata Kerberos hides the empty client' 'dc01||10.10.1.10|10.10.2.11|2208936397783616|kerberos||KRB_TGS_REQ|Kerberos KRB_TGS_REQ -> LDAP/dc01.corp.mizanchain.com/corp.mizanchain.com' "$(net eve-krb5 "$cols")"
check 'Suricata fast.log line' 'web01|10.10.1.20|191.215.36.104|alert|2260001|allowed|SURICATA Applayer Wrong direction first Data (Generic Protocol Command Decode)' "$(net suricata-fast 'e.host, e.source_ip, e.destination_ip, e.event_type, e.event_code, e.event_action, e.message')"
check 'Suricata engine log level' 'sensor|Info' "$(net suricata-engine 'e.event_type, e.event_code')"
check 'network rows never carry process fields' '0' "select count(*) from aftershock_curated.events e join aftershock_curated.event_sources s using (source_id) where s.source = 'network' and (e.process <> '' or e.parent_process <> '' or e.command_line <> '' or e.process_id <> '' or e.parent_process_id <> '')"
check 'network types are the registered vocabulary' 'alert anomaly certificate database directory dns file kerberos metrics network network-inventory remote-access rpc sensor sign-in smb tls web' \
  "select string_agg(distinct e.event_type, ' ' order by e.event_type) from aftershock_curated.events e join aftershock_curated.event_sources s using (source_id) where s.source = 'network'"

# Replays add nothing and leave the rollups equal to the event count.
psql -c "insert into aftershock_curated.event_index_ranges (source_id, lo_id, hi_id, next_id, priority, label) select source_id, lo_id, hi_id, lo_id, 1, 'replay' from aftershock_curated.event_index_ranges where label <> 'replay'" >/dev/null
psql -c 'call aftershock_curated.refresh_event_index(120, 100000)'
check 'replay is idempotent' "$fixture_rows" 'select sum(weight) from aftershock_curated.event_counts'

# New raw rows from a later import are queued as a gap and indexed.
psql -c "insert into defender_xdr.deviceprocessevents select id + 1, ts, doc from defender_xdr.deviceprocessevents order by id desc limit 1"
check 'new import queued' 1 "select aftershock_curated.queue_event_gaps()"
psql -c 'call aftershock_curated.refresh_event_index(60, 1000)'
check 'incremental rows indexed' "$(( fixture_rows + 1 ))" 'select count(*) from aftershock_curated.events'

# Continuous queueing (20261210181000): new rows of a registered table are
# queued without an operator, except while a loader still has the table open.
before=$(psql -c 'select count(*) from aftershock_curated.events')
psql -c "insert into network.zeek_conn (id, ts, doc) select 1002, ts, doc from network.zeek_conn where id = 1001" >/dev/null
docker exec -d "$container" psql -U postgres -d postgres -c "begin; insert into network.zeek_conn (id, ts, doc) select 1003, ts, doc from network.zeek_conn where id = 1001; select pg_sleep(5); commit;"
sleep 2
check 'an open loader transaction defers queueing' 0 'select aftershock_curated.queue_new_event_rows()'
check 'nothing queued while the loader is open' 0 "select count(*) from aftershock_curated.event_index_ranges where label = 'new rows'"
sleep 5
check 'the committed import is queued as one gap' 2 'select aftershock_curated.queue_new_event_rows()'
check 'a second run queues nothing' 0 'select aftershock_curated.queue_new_event_rows()'
psql -c 'call aftershock_curated.refresh_event_index(60, 1000)'
check 'queued rows are indexed' "$(( before + 2 ))" 'select count(*) from aftershock_curated.events'
check 'rollups still equal events after queued rows' "$(( fixture_rows + 3 ))" 'select sum(weight) from aftershock_curated.event_counts'
psql <<'SQL'
create schema cron;
create table cron.calls (jobname text, schedule text, command text);
create function cron.schedule(jobname text, schedule text, command text) returns bigint language sql as
  $$ insert into cron.calls values (jobname, schedule, command) returning 1::bigint $$;
SQL
psql < "$root"/supabase/migrations/20261210181000_aftershock_event_gap_queue_cron.sql
check 'cron job scheduled every five minutes' 'aftershock-queue-new-rows|*/5 * * * *|select aftershock_curated.queue_new_event_rows()' \
  "select jobname || '|' || schedule || '|' || command from cron.calls"
psql -c 'drop schema cron cascade'

# The reader sees the index and one document by pointer, never raw tables.
check 'reader search view' "$(( fixture_rows + 3 ))" "select count(*) from aftershock_curated.search_events"
check 'reader counts view' 't' "select (select sum(weight) from aftershock_curated.search_event_counts) = (select count(*) from aftershock_curated.events)"
actual=$(reader -c "select e.process || '|' || (aftershock_curated.event_document(e.source_id, e.raw_id)->>'FileName')
  from aftershock_curated.search_events e where e.dataset = 'defender-device-process' order by e.raw_id limit 1")
[[ "$actual" = 'bash|bash' ]] || { printf 'FAIL reader document lookup: %s\n' "$actual" >&2; exit 1; }
printf 'ok   reader document lookup\n'
if reader -c 'select count(*) from defender_xdr.deviceprocessevents' >/dev/null 2>&1; then
  printf 'FAIL reader can read a raw table\n' >&2; exit 1
fi
printf 'ok   reader denied raw tables\n'
if reader -c 'call aftershock_curated.refresh_event_index(1, 1)' >/dev/null 2>&1 ||
   reader -c 'select aftershock_curated.queue_event_gaps()' >/dev/null 2>&1 ||
   reader -c 'select aftershock_curated.queue_new_event_rows()' >/dev/null 2>&1; then
  printf 'FAIL reader can run the refresh\n' >&2; exit 1
fi
printf 'ok   reader cannot refresh\n'
catalog=$(reader -c "select count(*) from aftershock_curated.catalog_index where process = 'certutil.exe' and platform = 'windows'")
[[ "$catalog" = 1 ]] || { printf 'FAIL catalog index: %s\n' "$catalog" >&2; exit 1; }
printf 'ok   catalog index\n'
printf 'Event index fixture passed.\n'
