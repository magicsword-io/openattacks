#!/usr/bin/env bash
set -euo pipefail
root=$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)
container="aftershock-curated-test-$$"
trap 'docker rm -f "$container" >/dev/null 2>&1 || true' EXIT

docker run --pull never --detach --name "$container" -e POSTGRES_HOST_AUTH_METHOD=trust -p 127.0.0.1::5432 postgres:17-alpine >/dev/null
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
create table defender_xdr.deviceprocessevents(secret text);
insert into defender_xdr.deviceprocessevents values ('private-command-canary');
SQL
psql < "$root/supabase/migrations/20261209193348_aftershock_curated_observations.sql"

# ASH-SUP-01. Roles may use exactly their intended table operation. Nothing in
# the raw schema or the Data API roles can reach the curated projection.
psql <<'SQL'
set role aftershock_curated_writer;
insert into aftershock_curated.observations values
 (repeat('a',64),'2026-12-06 18:42:00+00','azure','defender-device-process','ws01','powershell.exe','process-start','','process_start','windows','[]'),
 (repeat('b',64),'2026-12-06 18:42:00+00','azure','defender-device-process','lnx01','curl','process-start','','process_start','linux',
 '[{"catalog":"gtfobins","name":"curl","revision":"git-tree:1111111111111111111111111111111111111111","matchedField":"process"}]');
insert into aftershock_curated.observations values
 (repeat('a',64),'2026-12-06 18:42:00+00','azure','defender-device-process','ws01','powershell.exe','process-start','','process_start','windows','[]')
on conflict do nothing;
SQL
[[ $(psql -c 'set role aftershock_vercel_reader; select count(*) from aftershock_curated.observations') = 2 ]]

deny() {
  local statements=$1 expected=$2 result
  if result=$(psql -c "$statements" 2>&1); then
    printf 'A required database denial did not occur\n' >&2
    return 1
  fi
  [[ "$result" == *"$expected"* ]]
}
for role in anon authenticated service_role aftershock_curated_writer; do
  deny "set role $role; select count(*) from aftershock_curated.observations;" 'permission denied'
done
for role in aftershock_curated_writer aftershock_vercel_reader; do
  deny "set role $role; select * from defender_xdr.deviceprocessevents;" 'permission denied'
  deny "set role $role; delete from aftershock_curated.observations;" 'permission denied'
  deny "set role $role; update aftershock_curated.observations set host = 'ws03';" 'permission denied'
done
deny 'set role aftershock_vercel_reader; insert into aftershock_curated.observations default values;' 'permission denied'

insert='set role aftershock_curated_writer; insert into aftershock_curated.observations values'
deny "$insert (repeat('c',64),'2026-12-06 18:42:00+00','elastic','windows-sysmon','ws01','powershell.exe','process-start','1','process_start','windows','[]');" 'row-level security'
deny "$insert (repeat('c',64),'2026-12-06 18:42:00+00','azure','defender-device-process','lnx01','powershell.exe','process-start','','process_start','windows','[]');" 'observation_lab_host'
deny "$insert (repeat('c',64),'2026-12-06 18:42:01+00','azure','defender-device-process','ws01','powershell.exe','process-start','','process_start','windows','[]');" 'observation_run_minute'
deny "$insert (repeat('c',64),'2026-12-06 18:42:00+00','azure','defender-device-process','ws01','c:/sensitive.exe','process-start','','process_start','windows','[]');" 'observation_process_basename'
deny "$insert (repeat('c',64),'2026-12-06 18:42:00+00','azure','defender-device-process','ws01','powershell.exe','process-start','4688','process_start','windows','[]');" 'observation_published_metadata'
deny "$insert (repeat('c',64),'2026-12-06 18:42:00+00','azure','defender-device-process','ws01','powershell.exe','process-start','','process_start','windows','[{\"command\":\"canary\"}]');" 'observation_catalog_shape'
deny "$insert (repeat('c',64),'2026-12-06 18:42:00+00','azure','defender-device-process','ws01','powershell.exe','process-start','','process_start','windows','{}');" 'observation_catalog_shape'

[[ $(psql -c 'set role aftershock_vercel_reader; select count(*) from aftershock_curated.observations') = 2 ]]
# Apply the forward migration to a populated Defender slice, as in production.
for migration in "$root"/supabase/migrations/*_aftershock_curated_windows_streams.sql; do
  psql < "$migration"
done
[[ $(psql -c 'set role aftershock_vercel_reader; select count(*) from aftershock_curated.observations') = 2 ]]
psql <<'SQL'
set role aftershock_curated_writer;
insert into aftershock_curated.observations
select lpad(to_hex(100 + ordinal::int),64,'0'), '2026-12-06 18:43:00+00', source, dataset, 'ws01',
       case when kind = 'process-start' then 'test.exe' else '' end, kind, code, replace(kind,'-','_'),'windows','[]'
from unnest(
  array['elastic','elastic','elastic','elastic','elastic','elastic','elastic','elastic','elastic','elastic','elastic','azure','elastic','azure','elastic','azure','elastic'],
  array['windows-powershell','windows-powershell','windows-sysmon','windows-sysmon','windows-sysmon','windows-sysmon','windows-sysmon','windows-sysmon','windows-sysmon','windows-sysmon','windows-sysmon',
        'windows-security','windows-security','windows-security','windows-security','windows-security','windows-security'],
  array['powershell','powershell','process-start','network','process-exit','module-load','file','registry','registry','registry','dns','sign-in','sign-in','process-start','process-exit','kerberos','kerberos'],
  array['4103','4104','1','3','5','7','11','12','13','14','22','4624','4625','4688','4689','4768','4769']
) with ordinality as t(source,dataset,kind,code,ordinal);
SQL

deny "$insert (repeat('c',64),'2026-12-06 18:42:00+00','elastic','process-observations','ws01','curl','process-observation','','process_observation','windows','[]');" 'row-level security'
deny "$insert (repeat('c',64),'2026-12-06 18:42:00+00','azure','windows-sysmon','ws01','curl','network','3','network','windows','[]');" 'row-level security'
deny "$insert (repeat('c',64),'2026-12-06 18:42:00+00','elastic','windows-sysmon','ws01','curl','dns','3','dns','windows','[]');" 'observation_published_metadata'
deny "$insert (repeat('c',64),'2026-12-06 18:42:00+00','elastic','windows-security','ws01','curl','sign-in','4104','sign_in','windows','[]');" 'observation_published_metadata'
deny "$insert (repeat('c',64),'2026-12-06 18:42:00+00','elastic','windows-powershell','ws01','curl','powershell','4104','report','windows','[]');" 'observation_published_metadata'
deny "$insert (repeat('c',64),'2026-12-06 18:42:00+00','elastic','windows-powershell','ws01','','powershell','4104','powershell','windows','[{\"script\":\"secret\"}]');" 'observation_catalog_shape'
deny "$insert (repeat('c',64),'2026-12-06 18:42:00+00','elastic','windows-sysmon','ws01','','process-start','1','process_start','windows','[]');" 'observation_process_basename'
for role in anon authenticated service_role aftershock_curated_writer; do
  deny "set role $role; select count(*) from aftershock_curated.observations;" 'permission denied'
done
for role in aftershock_curated_writer aftershock_vercel_reader; do
  deny "set role $role; select * from defender_xdr.deviceprocessevents;" 'permission denied'
done
[[ $(psql -c 'set role aftershock_vercel_reader; select count(*) from aftershock_curated.observations') = 19 ]]
printf 'Curated baseline and Windows migrations, idempotent writer, exact stream checks and isolated reader verified on local Postgres\n'

for migration in "$root"/supabase/migrations/*_optimize_curated_event_search.sql "$root"/supabase/migrations/*_aftershock_command_evidence_defender_streams.sql; do
  psql < "$migration"
done
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.observations where command_evidence <> ''") = 0 ]]
[[ $(psql -c 'set role aftershock_vercel_reader; select sum(weight) from aftershock_curated.observation_counts') = 19 ]]

psql <<'SQL'
set role aftershock_curated_writer;
insert into aftershock_curated.observations
select lpad(to_hex(200 + ordinal::int),64,'0'), '2026-12-06 18:43:00+00', source, dataset, 'lnx01','',
       kind,'',replace(kind,'-','_'),'linux','[]',''
from (values
  ('azure','defender-device-network','network',1),
  ('azure','defender-device-file','file',2),
  ('azure','defender-device-logon','sign-in',3),
  ('azure','defender-device-registry','registry',4),
  ('azure','defender-device-image-load','module-load',5),
  ('azure','defender-device-events','endpoint-event',6),
  ('elastic','defender-xdr-events','endpoint-event',7),
  ('elastic','defender-endpoint-events','endpoint-event',8)
) t(source,dataset,kind,ordinal);
SQL
deny "$insert (repeat('e',64),'2026-12-06 18:44:00+00','azure','defender-device-file','ws01','','file','','file','windows','[]','recorded');" 'observation_safe_command_evidence'
deny "$insert (repeat('e',64),'2026-12-06 18:44:00+00','azure','defender-device-process','ws01','curl','process-start','','process_start','windows','[]','command-text-canary');" 'observation_safe_command_evidence'
deny "$insert (repeat('e',64),'2026-12-06 18:44:00+00','azure','defender-device-logon','ws01','','sign-in','4624','sign_in','windows','[]','');" 'observation_published_metadata'
deny "$insert (repeat('e',64),'2026-12-06 18:44:00+00','azure','defender-xdr-events','ws01','','endpoint-event','','endpoint_event','windows','[]','');" 'row-level security'
deny 'set role aftershock_curated_writer; select event_id, command_evidence from aftershock_curated.observations;' 'permission denied'
deny "set role aftershock_curated_writer; update aftershock_curated.observations set command_evidence='recorded';" 'permission denied'

# Test the documented temporary annotation grants, separately from INSERT.
psql <<'SQL'
revoke insert on aftershock_curated.observations from aftershock_curated_writer;
grant select (event_id, observed_at, source, dataset, host, process, event_type, event_code,
  event_action, platform, command_evidence), update (command_evidence)
on aftershock_curated.observations to aftershock_curated_writer;
SQL
[[ $(psql -c 'set role aftershock_curated_writer; select count(event_id) from aftershock_curated.observations') = 4 ]]
deny "set role aftershock_curated_writer; update aftershock_curated.observations set host='ws02';" 'permission denied'
deny 'set role aftershock_curated_writer; select catalog_matches from aftershock_curated.observations;' 'permission denied'
deny 'set role aftershock_curated_writer; select * from aftershock_curated.observation_counts;' 'permission denied'
deny 'set role aftershock_curated_writer; select * from defender_xdr.deviceprocessevents;' 'permission denied'
[[ $(psql -c "set role aftershock_curated_writer; update aftershock_curated.observations set command_evidence='recorded' where event_type='file' returning event_id") = '' ]]
# The seed script that used these grants stayed in the Aftershock repository.
# Exercise the same grants directly: one annotation lands, a replay changes nothing.
annotate="set role aftershock_curated_writer; with changed as (update aftershock_curated.observations set command_evidence='mixed' where event_id=repeat('a',64) and command_evidence is distinct from 'mixed' returning 1) select count(*) from changed;"
[[ $(psql -c "$annotate") = 1 ]]
[[ $(psql -c "$annotate") = 0 ]]
deny "set role aftershock_curated_writer; update aftershock_curated.observations set command_evidence='' where event_id=repeat('a',64);" 'row-level security'
[[ $(psql -c "set role aftershock_vercel_reader; select command_evidence from aftershock_curated.observations where event_id=repeat('a',64)") = 'mixed' ]]
[[ $(psql -c 'set role aftershock_vercel_reader; select sum(weight) from aftershock_curated.observation_counts') = 19 ]]
psql <<'SQL'
revoke select (event_id, observed_at, source, dataset, host, process, event_type, event_code,
  event_action, platform, command_evidence), update (command_evidence)
on aftershock_curated.observations from aftershock_curated_writer;
refresh materialized view aftershock_curated.observation_counts;
SQL
deny 'set role aftershock_curated_writer; select event_id from aftershock_curated.observations;' 'permission denied'
[[ $(psql -c "select rolcanlogin from pg_roles where rolname = 'aftershock_curated_writer'") = f ]]
[[ $(psql -c 'set role aftershock_vercel_reader; select sum(weight) from aftershock_curated.observation_counts') = 27 ]]
[[ $(psql -c 'set role aftershock_vercel_reader; select count(*) from aftershock_curated.observations') = 27 ]]
printf 'Command-evidence column and temporary grants, eight Defender streams and exact refreshed rollup verified on local Postgres\n'

psql < "$root/supabase/migrations/20261209203302_aftershock_windows_signin_context.sql"
psql <<'SQL'
create schema law_mizan_soc;
create table law_mizan_soc.securityevent (ts timestamptz, doc jsonb);
insert into aftershock_curated.observations
  (event_id, observed_at, source, dataset, host, process, event_type, event_code, event_action, platform, catalog_matches)
values
  (lpad(to_hex(9101),64,'0'),'2026-12-06 19:04+00','azure','windows-security','dc01','','sign-in','4624','sign_in','windows','[]'),
  (lpad(to_hex(9102),64,'0'),'2026-12-06 19:04+00','azure','windows-security','dc01','winlogon.exe','sign-in','4624','sign_in','windows','[]'),
  (lpad(to_hex(9103),64,'0'),'2026-12-06 19:05+00','elastic','windows-security','dc01','','sign-in','4624','sign_in','windows','[]'),
  (lpad(to_hex(9104),64,'0'),'2026-12-06 19:06+00','azure','windows-security','dc01','','sign-in','4625','sign_in','windows','[]'),
  (lpad(to_hex(9105),64,'0'),'2026-12-06 19:07+00','azure','windows-security','dc01','','sign-in','4625','sign_in','windows','[]');
insert into law_mizan_soc.securityevent values
  ('2026-12-06 19:04:02+00','{"Computer":"DC01.corp.mizanchain.com","EventSourceName":"Microsoft-Windows-Security-Auditing","EventID":4624,"LogonType":3,"LogonProcessName":"Kerberos","AuthenticationPackageName":"Kerberos","ElevatedToken":"%%1842","Private":"synthetic-raw-canary"}'),
  ('2026-12-06 19:04:04+00','{"Computer":"dc01","EventSourceName":"Microsoft-Windows-Security-Auditing","EventID":"4624","LogonType":"5","LogonProcessName":"Advapi  ","AuthenticationPackageName":"Negotiate","ElevatedToken":"unexpected-secret"}'),
  ('2026-12-06 19:04:05+00','{"Computer":"dc01","EventSourceName":"OtherProvider","EventID":4624,"LogonType":8,"AuthenticationPackageName":"NTLM"}'),
  ('2026-12-06 19:05:02+00','{"Computer":"dc01","EventSourceName":"Microsoft-Windows-Security-Auditing","EventID":4624,"LogonType":3,"AuthenticationPackageName":"Kerberos"}'),
  ('2026-12-06 19:06:01+00','{"Computer":"dc01","EventSourceName":"Microsoft-Windows-Security-Auditing","EventID":4625,"LogonType":3,"AuthenticationPackageName":"NTLM"}'),
  ('2026-12-06 19:06:03+00','{"Computer":"dc01","EventSourceName":"Microsoft-Windows-Security-Auditing","EventID":4625,"LogonType":3,"AuthenticationPackageName":"NTLM"}'),
  ('2026-12-06 19:07:01+00','{"Computer":"dc01","EventSourceName":"Microsoft-Windows-Security-Auditing","EventID":4625,"LogonType":999,"AuthenticationPackageName":"unexpected-secret"}');
update law_mizan_soc.securityevent set doc = doc || jsonb_build_object(
  'TimeGenerated', to_char(ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 'EventRecordId', extract(epoch from ts)::bigint
);
SQL
refresh_signin() { psql < "$root/supabase/refresh-windows-signin-context.sql"; }
refresh_signin
refresh_signin
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.windows_signin_context") = 1 ]]
[[ $(psql -c "set role aftershock_vercel_reader; select observation_count = 2 and logon_types = '{\"3\":1,\"5\":1}' and logon_processes = '{\"kerberos\":1,\"advapi\":1}' and authentication_packages = '{\"kerberos\":1,\"negotiate\":1}' and elevated_tokens = '{\"yes\":1}' from aftershock_curated.windows_signin_context where observed_at='2026-12-06 19:04+00' and host='dc01' and event_code='4624'") = t ]]
for role in anon authenticated service_role aftershock_curated_writer; do
  deny "set role $role; select count(*) from aftershock_curated.windows_signin_context;" 'permission denied'
done
deny 'set role aftershock_vercel_reader; select doc from law_mizan_soc.securityevent;' 'permission denied'
deny 'set role aftershock_vercel_reader; update aftershock_curated.windows_signin_context set observation_count=1;' 'permission denied'
deny 'set role aftershock_vercel_reader; delete from aftershock_curated.windows_signin_context;' 'permission denied'
deny "update aftershock_curated.windows_signin_context set observation_count=65536;" 'signin_context_published_cohort'
deny "update aftershock_curated.windows_signin_context set event_code='4688';" 'signin_context_published_cohort'
deny "update aftershock_curated.windows_signin_context set host='dc01.corp.mizanchain.com';" 'signin_context_published_cohort'
deny "update aftershock_curated.windows_signin_context set observed_at=observed_at+interval '1 second';" 'signin_context_run_minute'
for bad_bins in '[3]' '{"3":0}' '{"3":1.0}' '{"3":-1}' '{"3":"1"}' '{"3":null}' '{"3":999999999999}' '{"3":2,"5":2}' '{"raw-canary":1}'; do
  deny "update aftershock_curated.windows_signin_context set logon_types='$bad_bins';" 'signin_context_metrics'
done
deny "update aftershock_curated.windows_signin_context set logon_processes=null;" 'null value'
deny "update aftershock_curated.windows_signin_context set logon_processes=default;" 'null value'
deny "update aftershock_curated.windows_signin_context set logon_processes='{\"unapproved\":1}';" 'signin_context_metrics'
deny "update aftershock_curated.windows_signin_context set logon_types='{}', logon_processes='{}', authentication_packages='{}', elevated_tokens='{}';" 'signin_context_metrics'
psql -c "update law_mizan_soc.securityevent set doc=jsonb_set(doc,'{EventRecordId}',to_jsonb(extract(epoch from timestamptz '2026-12-06 19:04:02+00')::bigint)) where ts='2026-12-06 19:04:04+00';"
refresh_signin
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.windows_signin_context") = 0 ]]
psql -c "update law_mizan_soc.securityevent set doc=jsonb_set(doc,'{EventRecordId}',to_jsonb(extract(epoch from ts)::bigint)) where ts='2026-12-06 19:04:04+00';"
refresh_signin
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.windows_signin_context") = 1 ]]
psql -c "update law_mizan_soc.securityevent set doc=jsonb_set(doc,'{TimeGenerated}','\"2026-13-06T19:04:04Z\"') where ts='2026-12-06 19:04:04+00';"
refresh_signin
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.windows_signin_context") = 0 ]]
psql -c "update law_mizan_soc.securityevent set doc=jsonb_set(doc,'{TimeGenerated}','\"2026-12-06T19:04:04Z\"') where ts='2026-12-06 19:04:04+00';"
refresh_signin
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.windows_signin_context") = 1 ]]
psql -c "update law_mizan_soc.securityevent set doc=doc || jsonb_build_object('LogonType', 3, 'EventRecordId', extract(epoch from timestamptz '2026-12-06 19:04:02+00')::bigint) where ts='2026-12-06 19:07:01+00';"
refresh_signin
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.windows_signin_context") = 0 ]]
psql -c "update law_mizan_soc.securityevent set doc=jsonb_set(doc,'{EventRecordId}','0') where ts='2026-12-06 19:07:01+00';"
refresh_signin
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.windows_signin_context") = 2 ]]
psql -c "update law_mizan_soc.securityevent set doc=jsonb_set(doc,'{EventRecordId}','18446744073709551616') where ts='2026-12-06 19:07:01+00';"
refresh_signin
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.windows_signin_context") = 1 ]]
psql -c "delete from law_mizan_soc.securityevent where ts = '2026-12-06 19:04:02+00';"
refresh_signin
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.windows_signin_context") = 0 ]]
printf 'Windows sign-in cohort parity, exact source time and dedup guards, strict metric validation, stale removal and reader isolation verified on local Postgres\n'

psql < "$root/supabase/migrations/20261209204247_aftershock_device_network_inventory.sql"
psql <<'SQL'
create table defender_xdr.devicenetworkinfo (id bigint primary key, ts timestamptz, doc jsonb);
insert into defender_xdr.devicenetworkinfo values
  (1,'2026-12-05 10:23:40+00','{"Type":"DeviceNetworkInfo","DeviceName":"WS03.corp.mizanchain.com","NetworkAdapterType":"Ethernet","NetworkAdapterStatus":"Up","TunnelType":"None","NetworkAdapterVendor":"Microsoft Corporation","IPv4Dhcp":"192.0.2.1","IPv6Dhcp":"::","IPAddresses":"[{\"IPAddress\":\"192.0.2.4\",\"AddressType\":\"Private\",\"SubnetPrefix\":24},{\"IPAddress\":\"2001:db8::4\",\"AddressType\":\"LinkLocal\",\"SubnetPrefix\":null}]","DnsAddresses":"[\"192.0.2.53\",\"2001:db8::53\"]","DefaultGateways":["192.0.2.1"],"ConnectedNetworks":"[{\"Category\":\"Domain\",\"IsConnectedToInternet\":true,\"Name\":\"private-network-canary\",\"Description\":\"private-description-canary\"}]","DeviceId":"private-device-canary","ReportId":"private-report-canary","MacAddress":"private-mac-canary","NetworkAdapterName":"private-adapter-canary"}'),
  (2,'2026-12-05 10:24:00+00','{"Type":"DeviceNetworkInfo","DeviceName":"lnx01","NetworkAdapterType":"raw-adapter-canary","NetworkAdapterStatus":17,"NetworkAdapterVendor":"raw-vendor-canary","TunnelType":"custom-tunnel-canary","IPv4Dhcp":"::1","IPAddresses":[],"DnsAddresses":"[]","DefaultGateways":"","ConnectedNetworks":[]}'),
  (3,'2026-12-05 10:25:00+00','{"Type":"DeviceNetworkInfo","DeviceName":"ws03","IPAddresses":[{"IPAddress":"192.0.2.4","AddressType":"Private","SubnetPrefix":64}],"DnsAddresses":["not-an-address-canary"],"DefaultGateways":"[malformed","ConnectedNetworks":[{"Name":"private-network-canary"}]}'),
  (4,'2026-12-05 10:26:00+00','{"Type":"DeviceNetworkInfo","DeviceName":"unpublished-host-canary"}'),
  (5,'2026-12-05 10:27:00+00','{"Type":"OtherSource","DeviceName":"ws03"}'),
  (6,'2026-12-05 10:28:00+00','{"Type":"DeviceNetworkInfo","DeviceName":"ws03"}'),
  (7,'2026-12-08 00:00:00+00','{"Type":"DeviceNetworkInfo","DeviceName":"ws03"}');
insert into defender_xdr.devicenetworkinfo select 8, ts + interval '1 second', doc || jsonb_build_object('DeviceId','another-private-device-canary','ReportId','another-private-report-canary') from defender_xdr.devicenetworkinfo where id=1;
update defender_xdr.devicenetworkinfo set doc = doc || jsonb_build_object(
  'TimeGenerated', to_char(ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
  'Timestamp', to_char(ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
);
update defender_xdr.devicenetworkinfo set doc=jsonb_set(doc,'{Timestamp}','"2026-12-05T10:28:01Z"') where id=6;
SQL
refresh_inventory() { psql < "$root/supabase/refresh-device-network-inventory.sql"; }
refresh_inventory
inventory_ids=$(psql -c "set role aftershock_vercel_reader; select string_agg(id,',' order by id) from aftershock_curated.device_network_inventory")
refresh_inventory
[[ $(psql -c "set role aftershock_vercel_reader; select string_agg(id,',' order by id) from aftershock_curated.device_network_inventory") = "$inventory_ids" ]]
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.device_network_inventory") = 4 ]]
psql -c "update defender_xdr.devicenetworkinfo set doc=jsonb_set(doc,'{DefaultGateways}','[\"192.0.2.9\"]') where id=8;"
refresh_inventory
[[ $(psql -c "set role aftershock_vercel_reader; select string_agg(id,',' order by id) from aftershock_curated.device_network_inventory") = "$inventory_ids" ]]
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.device_network_inventory where host='ws03' and observed_at='2026-12-05 10:23+00' and adapter_type='ethernet' and adapter_status='up' and tunnel_type='none' and adapter_vendor='microsoft' and ipv4_dhcp is true and ipv6_dhcp is null and dns_count=2 and gateway_count=1 and address_profiles='[{\"family\":\"ipv4\",\"scope\":\"private\",\"prefix\":24,\"count\":1},{\"family\":\"ipv6\",\"scope\":\"link-local\",\"prefix\":null,\"count\":1}]' and networks='[{\"category\":\"domain\",\"internet\":true,\"count\":1}]'") = 2 ]]
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.device_network_inventory where observed_at='2026-12-05 10:24+00' and adapter_type='other' and adapter_status is null and tunnel_type='other' and adapter_vendor='other' and ipv4_dhcp is null and address_profiles='[]' and dns_count=0 and gateway_count is null and networks='[]'") = 1 ]]
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.device_network_inventory where observed_at='2026-12-05 10:25+00' and address_profiles is null and dns_count is null and gateway_count is null and networks is null") = 1 ]]
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.device_network_inventory t where to_jsonb(t)::text ~ 'canary|192[.]0[.]2[.]|2001:db8:'") = 0 ]]
for role in anon authenticated service_role aftershock_curated_writer; do
  deny "set role $role; select count(*) from aftershock_curated.device_network_inventory;" 'permission denied'
done
deny 'set role aftershock_vercel_reader; select doc from defender_xdr.devicenetworkinfo;' 'permission denied'
deny "set role aftershock_vercel_reader; select aftershock_curated.read_inventory_array('[]'::jsonb);" 'permission denied'
deny 'set role aftershock_vercel_reader; insert into aftershock_curated.device_network_inventory default values;' 'permission denied'
deny 'set role aftershock_vercel_reader; delete from aftershock_curated.device_network_inventory;' 'permission denied'
deny "update aftershock_curated.device_network_inventory set host='raw-host-canary';" 'device_network_inventory_host'
deny "update aftershock_curated.device_network_inventory set ipv4_dhcp=false;" 'device_network_inventory_dhcp'
deny "update aftershock_curated.device_network_inventory set dns_count=65;" 'device_network_inventory_counts'
deny "update aftershock_curated.device_network_inventory set adapter_vendor='raw-vendor-canary';" 'device_network_inventory_adapter'
for bad_profile in '[3]' '[{"family":"ipv4","scope":"private","prefix":64,"count":1}]' \
  '[{"family":"ipv4","scope":"private","prefix":24,"count":1,"value":"raw-canary"}]' \
  '[{"family":"ipv4","scope":"private","prefix":24,"count":1},{"family":"ipv4","scope":"private","prefix":24,"count":2}]'; do
  deny "update aftershock_curated.device_network_inventory set address_profiles='$bad_profile';" 'device_network_inventory_profiles'
done
deny "update aftershock_curated.device_network_inventory set networks='[{\"category\":\"domain\",\"internet\":\"true\",\"count\":1}]';" 'device_network_inventory_profiles'
psql -c "delete from defender_xdr.devicenetworkinfo where id=8;"
refresh_inventory
[[ $(psql -c "set role aftershock_vercel_reader; select count(*) from aftershock_curated.device_network_inventory") = 3 ]]
printf 'Defender adapter inventory bounds, typed projection, stable privacy-safe IDs and reader isolation verified on local Postgres\n'
