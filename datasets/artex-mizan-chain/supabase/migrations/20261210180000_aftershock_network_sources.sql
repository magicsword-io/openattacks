-- Zeek and Suricata network sensor logs (schema network, imported 2026-12-10).
-- 36 raw tables hold the Zeek logs and Suricata outputs from the pcap
-- captures of every lab host. This migration registers the 32 that carry timed
-- records, maps every record in normalize_event, and leaves the queue to
-- supabase/queue-network-sources.sql (backfill) and 20261210181000 (later
-- imports). Four bookkeeping tables stay unregistered; see supabase/README.md.
-- Safe to run again: every statement is idempotent. The one lock that matters
-- is the brief ACCESS EXCLUSIVE lock on event_sources below, bounded by
-- lock_timeout so a busy refresh makes the migration fail instead of queueing
-- every search behind it. Run it again once the refresh is between chunks.
select set_config('lock_timeout', '10s', true);

-- The registry's "source" names the import origin. The network sensors came
-- from their own capture, not from Azure or Elastic.
alter table aftershock_curated.event_sources drop constraint if exists event_sources_source_check;
alter table aftershock_curated.event_sources add constraint event_sources_source_check
  check (source in ('azure', 'elastic', 'network'));

-- Dataset names follow the Elastic convention <collector>.<log>. Priority
-- orders the backfill: alerts, notices and the Windows protocols first,
-- general traffic next, inventory and sensor health last. Types reuse the
-- existing vocabulary where it fits; tls, rpc, smb, database, anomaly and
-- sensor are new.
insert into aftershock_curated.event_sources
  (source_id, raw_schema, raw_table, source, dataset, family, event_type, priority) values
  (150, 'network', 'suricata_eve', 'network', 'suricata.eve', 'network-sensors', 'network', 3),
  (151, 'network', 'suricata_fast', 'network', 'suricata.fast', 'network-sensors', 'alert', 2),
  (152, 'network', 'zeek_conn', 'network', 'zeek.conn', 'network-sensors', 'network', 3),
  (153, 'network', 'zeek_dns', 'network', 'zeek.dns', 'network-sensors', 'dns', 3),
  (154, 'network', 'zeek_http', 'network', 'zeek.http', 'network-sensors', 'web', 3),
  (155, 'network', 'zeek_ssl', 'network', 'zeek.ssl', 'network-sensors', 'tls', 3),
  (156, 'network', 'zeek_files', 'network', 'zeek.files', 'network-sensors', 'file', 3),
  (157, 'network', 'zeek_notice', 'network', 'zeek.notice', 'network-sensors', 'alert', 2),
  (158, 'network', 'zeek_weird', 'network', 'zeek.weird', 'network-sensors', 'anomaly', 3),
  (159, 'network', 'zeek_kerberos', 'network', 'zeek.kerberos', 'network-sensors', 'kerberos', 2),
  (160, 'network', 'zeek_ntlm', 'network', 'zeek.ntlm', 'network-sensors', 'sign-in', 2),
  (161, 'network', 'zeek_dce_rpc', 'network', 'zeek.dce_rpc', 'network-sensors', 'rpc', 2),
  (162, 'network', 'zeek_ldap', 'network', 'zeek.ldap', 'network-sensors', 'directory', 2),
  (163, 'network', 'zeek_ldap_search', 'network', 'zeek.ldap_search', 'network-sensors', 'directory', 2),
  (164, 'network', 'zeek_smb_files', 'network', 'zeek.smb_files', 'network-sensors', 'file', 2),
  (165, 'network', 'zeek_smb_mapping', 'network', 'zeek.smb_mapping', 'network-sensors', 'smb', 2),
  (166, 'network', 'zeek_ssh', 'network', 'zeek.ssh', 'network-sensors', 'remote-access', 2),
  (167, 'network', 'zeek_rdp', 'network', 'zeek.rdp', 'network-sensors', 'remote-access', 2),
  (168, 'network', 'zeek_postgresql', 'network', 'zeek.postgresql', 'network-sensors', 'database', 3),
  (169, 'network', 'zeek_quic', 'network', 'zeek.quic', 'network-sensors', 'tls', 3),
  (170, 'network', 'zeek_ntp', 'network', 'zeek.ntp', 'network-sensors', 'network', 3),
  (171, 'network', 'zeek_ocsp', 'network', 'zeek.ocsp', 'network-sensors', 'certificate', 3),
  (172, 'network', 'zeek_x509', 'network', 'zeek.x509', 'network-sensors', 'certificate', 3),
  (173, 'network', 'zeek_pe', 'network', 'zeek.pe', 'network-sensors', 'file', 3),
  (174, 'network', 'zeek_analyzer', 'network', 'zeek.analyzer', 'network-sensors', 'anomaly', 3),
  (175, 'network', 'zeek_software', 'network', 'zeek.software', 'network-sensors', 'network-inventory', 4),
  (176, 'network', 'zeek_known_hosts', 'network', 'zeek.known_hosts', 'network-sensors', 'network-inventory', 4),
  (177, 'network', 'zeek_known_services', 'network', 'zeek.known_services', 'network-sensors', 'network-inventory', 4),
  (178, 'network', 'zeek_packet_filter', 'network', 'zeek.packet_filter', 'network-sensors', 'sensor', 6),
  (179, 'network', 'zeek_stats', 'network', 'zeek.stats', 'network-sensors', 'metrics', 6),
  (180, 'network', 'zeek_capture_loss', 'network', 'zeek.capture_loss', 'network-sensors', 'metrics', 6),
  (181, 'network', 'suricata_engine', 'network', 'suricata.engine', 'network-sensors', 'sensor', 6)
on conflict (source_id) do update set raw_schema = excluded.raw_schema, raw_table = excluded.raw_table,
  source = excluded.source, dataset = excluded.dataset, family = excluded.family,
  event_type = excluded.event_type, priority = excluded.priority;

-- Lab addresses: Sysmon event 3 and Elastic host.ip for every lab host. A
-- network record is filed under the lab host that owns its originating
-- address, else its responding address; other addresses (internet, the
-- Kubernetes pod network 10.42.0.0/16, the Azure gateway) have no host.
create or replace function aftershock_curated.lab_host(ip text) returns text
language sql immutable parallel safe as $$
  select case ip
    when '10.10.0.4' then 'egress01'
    when '10.10.1.10' then 'dc01'
    when '10.10.1.15' then 'fs01'
    when '10.10.1.20' then 'web01'
    when '10.10.1.25' then 'ca01'
    when '10.10.1.30' then 'lnx01'
    when '10.10.2.10' then 'ws01'
    when '10.10.2.11' then 'ws02'
    when '10.10.2.12' then 'ws03'
    when '10.10.2.13' then 'ws04'
    when '10.10.2.14' then 'ws05'
    when '10.10.2.15' then 'ws06'
    when '10.10.2.16' then 'ws07'
    when '10.10.3.10' then 'k8s01'
    when '10.10.3.11' then 'k8s02'
  end
$$;

-- ip[:port] with the lab host name when the address belongs to one, so a bare
-- search for a host name also finds the traffic that reached it.
create or replace function aftershock_curated.net_endpoint(ip text, port text) returns text
language sql immutable parallel safe as $$
  select case when ip is not null then
    ip || coalesce(':' || port, '') || coalesce(' (' || aftershock_curated.lab_host(ip) || ')', '') end
$$;

-- An array of scalars as "a, b, c"; a lone scalar as itself.
create or replace function aftershock_curated.jlist(value jsonb) returns text
language sql immutable parallel safe as $$
  select case jsonb_typeof(value)
    when 'array' then (select string_agg(item, ', ') from jsonb_array_elements_text(value) as items(item) where item <> '')
    when 'object' then null
    else aftershock_curated.present(value #>> '{}') end
$$;

create or replace function aftershock_curated.suricata_type(eve_type text, fallback text) returns text
language sql immutable parallel safe as $$
  select case eve_type
    when 'alert' then 'alert'
    when 'anomaly' then 'anomaly'
    when 'dns' then 'dns'
    when 'http' then 'web'
    when 'tls' then 'tls'
    when 'quic' then 'tls'
    when 'fileinfo' then 'file'
    when 'flow' then 'network'
    when 'dcerpc' then 'rpc'
    when 'smb' then 'smb'
    when 'krb5' then 'kerberos'
    when 'ldap' then 'directory'
    when 'ssh' then 'remote-access'
    when 'rdp' then 'remote-access'
    when 'pgsql' then 'database'
    else fallback end
$$;

-- The Zeek and Suricata branch of normalize_event. Every record of a network
-- sensor table is read by table, never by file, so later imports into the same
-- tables need nothing more. An unknown table named zeek_* or suricata_* falls
-- through to a generic address-and-table message. The fields array is, in
-- order: source address, destination address, user, trace, event type, event
-- code, action, message. Process, command line and process IDs stay empty:
-- these logs describe traffic, not processes.
create or replace function aftershock_curated.normalize_network_event(raw_table text, default_type text, d jsonb)
returns table (host text, process text, parent_process text, user_name text, command_line text,
  process_id text, parent_process_id text, source_ip text, destination_ip text, trace_id text,
  event_type text, event_code text, event_action text, message text)
language sql stable parallel safe as $$
  select
    coalesce(aftershock_curated.lab_host(n.src), aftershock_curated.lab_host(n.dst), ''),
    '', '', left(coalesce(f.fields[3], ''), 512), '', '', '',
    n.src, n.dst, left(coalesce(f.fields[4], ''), 256),
    coalesce(f.fields[5], default_type), left(coalesce(f.fields[6], ''), 64),
    left(coalesce(f.fields[7], ''), 256), left(coalesce(f.fields[8], ''), 2048)
  from jsonb_to_record(case when jsonb_typeof(d) = 'object' then d else '{}'::jsonb end) as x(
    "id.orig_h" text, "id.orig_p" text, "id.resp_h" text, "id.resp_p" text, uid text, proto text, service jsonb,
    conn_state text, query text, qtype_name text, rcode_name text, answers jsonb, method text, uri text, host text,
    status_code text, server_name text, version text, established text, validation_status text, source text,
    mime_type text, filename text, fuid text, seen_bytes text, sha256 text, client text, request_type text,
    error_msg text, success text, username text, domainname text, hostname text, server_nb_computer_name text,
    server_dns_computer_name text, status text, endpoint text, operation text, opcode text, "result" text,
    argument text, scope text, base_object text, filter text, result_count text, "action" text, name text,
    path text, share_type text, server text, auth_success text, cookie text, security_protocol text, "user" text,
    "database" text, frontend text, frontend_arg text, backend text, backend_arg text, note text, msg text,
    sub text, src text, dst text, addl text, analyzer_kind text, analyzer_name text, failure_reason text,
    client_protocol text, mode text, stratum text, id text, "certStatus" text, "serialNumber" text,
    "certificate.subject" text, "certificate.issuer" text, fingerprint text, machine text, subsystem text,
    os text, software_type text, unparsed_version text, port_num text, port_proto text, pkts_proc text,
    bytes_recv text, tcp_conns text, udp_conns text, mem text, percent_lost text, gaps text, acks text, line text,
    event_type text, src_ip text, dest_ip text, src_port text, dest_port text, flow_id text, app_proto text,
    alert jsonb, anomaly jsonb, dns jsonb, http jsonb, tls jsonb, fileinfo jsonb, flow jsonb, smb jsonb,
    krb5 jsonb, dcerpc jsonb, ldap jsonb)
  cross join lateral (select
      coalesce(aftershock_curated.present(x."id.orig_h"), aftershock_curated.present(x.src_ip)) as src, coalesce(aftershock_curated.present(x."id.resp_h"), aftershock_curated.present(x.dest_ip)) as dst,
      coalesce(aftershock_curated.present(x."id.orig_p"), aftershock_curated.present(x.src_port)) as sport, coalesce(aftershock_curated.present(x."id.resp_p"), aftershock_curated.present(x.dest_port)) as dport,
      coalesce(aftershock_curated.present(x.uid), aftershock_curated.present(x.flow_id)) as trace,
      case when raw_table = 'suricata_fast' then regexp_match(aftershock_curated.present(x.line),
        '^.*?\[\*\*\] \[[0-9]+:([0-9]+):[0-9]+\] (.*?) \[\*\*\](?: \[Classification: ([^\]]*)\])?(?: \[Priority: [0-9]+\])? \{([A-Za-z0-9_-]+)\} (\S+) -> (\S+)\s*$') end as fast
    ) as a
  cross join lateral (select case raw_table
    when 'zeek_conn' then array[a.src, a.dst, null, a.trace, null, aftershock_curated.present(x.conn_state),
      coalesce(aftershock_curated.jlist(x.service), lower(aftershock_curated.present(x.proto))),
      concat_ws(' ', upper(aftershock_curated.present(x.proto)), aftershock_curated.jlist(x.service), aftershock_curated.net_endpoint(a.src, a.sport), '->', aftershock_curated.net_endpoint(a.dst, a.dport), aftershock_curated.present(x.conn_state))]
    when 'zeek_dns' then array[a.src, a.dst, null, a.trace, null, aftershock_curated.present(x.rcode_name), aftershock_curated.present(x.qtype_name),
      concat_ws(' ', 'DNS', aftershock_curated.present(x.qtype_name), aftershock_curated.present(x.query),
        case when aftershock_curated.jlist(x.answers) is not null then '-> ' || aftershock_curated.jlist(x.answers) end,
        case when upper(aftershock_curated.present(x.rcode_name)) <> 'NOERROR' then aftershock_curated.present(x.rcode_name) end)]
    when 'zeek_http' then array[a.src, a.dst, null, a.trace, null, aftershock_curated.present(x.status_code), aftershock_curated.present(x.method),
      concat_ws(' ', 'HTTP', aftershock_curated.present(x.method), nullif(coalesce(aftershock_curated.present(x.host), '') || coalesce(aftershock_curated.present(x.uri), ''), ''), aftershock_curated.present(x.status_code))]
    when 'zeek_ssl' then array[a.src, a.dst, null, a.trace, null, aftershock_curated.present(x.version),
      case aftershock_curated.present(x.established) when 'true' then 'established' when 'false' then 'incomplete' end,
      concat_ws(' ', 'TLS', coalesce(aftershock_curated.present(x.server_name), aftershock_curated.net_endpoint(a.dst, a.dport)), aftershock_curated.present(x.version),
        case when aftershock_curated.present(x.validation_status) <> 'ok' then '[' || aftershock_curated.present(x.validation_status) || ']' end)]
    when 'zeek_files' then array[a.src, a.dst, null, a.trace, null, aftershock_curated.present(x.mime_type), aftershock_curated.present(x.source),
      concat_ws(' ', 'File', aftershock_curated.present(x.source), aftershock_curated.present(x.mime_type), aftershock_curated.present(x.filename), aftershock_curated.present(x.seen_bytes) || ' bytes', 'sha256:' || aftershock_curated.present(x.sha256))]
    when 'zeek_notice' then array[coalesce(a.src, aftershock_curated.present(x.src)), coalesce(a.dst, aftershock_curated.present(x.dst)), null, a.trace, null, null, aftershock_curated.present(x.note),
      concat_ws(' ', concat_ws(': ', aftershock_curated.present(x.note), aftershock_curated.present(x.msg)), '(' || aftershock_curated.present(x.sub) || ')')]
    when 'zeek_weird' then array[a.src, a.dst, null, a.trace, null, aftershock_curated.present(x.name), null,
      concat_ws(' ', 'Zeek weird', aftershock_curated.present(x.name), aftershock_curated.present(x.addl))]
    when 'zeek_kerberos' then array[a.src, a.dst, nullif(split_part(coalesce(aftershock_curated.present(x.client), ''), '/', 1), ''), a.trace, null,
      aftershock_curated.present(x.error_msg), aftershock_curated.present(x.request_type),
      concat_ws(' ', 'Kerberos', aftershock_curated.present(x.request_type), aftershock_curated.present(x.client),
        case when aftershock_curated.jlist(x.service) is not null then '-> ' || aftershock_curated.jlist(x.service) end,
        case when aftershock_curated.present(x.success) = 'false' then 'FAILED' end, aftershock_curated.present(x.error_msg))]
    when 'zeek_ntlm' then array[a.src, a.dst, aftershock_curated.present(x.username), a.trace, null, aftershock_curated.present(x.status),
      case aftershock_curated.present(x.success) when 'true' then 'success' when 'false' then 'failure' end,
      concat_ws(' ', 'NTLM', coalesce(aftershock_curated.present(x.domainname) || '\', '') || aftershock_curated.present(x.username),
        'from ' || aftershock_curated.present(x.hostname), 'to ' || coalesce(aftershock_curated.present(x.server_dns_computer_name), aftershock_curated.present(x.server_nb_computer_name)),
        case when aftershock_curated.present(x.success) = 'false' then 'FAILED' end)]
    when 'zeek_dce_rpc' then array[a.src, a.dst, null, a.trace, null, aftershock_curated.present(x.endpoint), aftershock_curated.present(x.operation),
      concat_ws(' ', 'DCE-RPC', aftershock_curated.present(x.endpoint), aftershock_curated.present(x.operation))]
    when 'zeek_ldap' then array[a.src, a.dst, null, a.trace, null, aftershock_curated.present(x."result"), aftershock_curated.present(x.opcode),
      concat_ws(' ', 'LDAP', aftershock_curated.present(x.opcode), aftershock_curated.present(x.argument), aftershock_curated.present(x."result"))]
    when 'zeek_ldap_search' then array[a.src, a.dst, null, a.trace, null, aftershock_curated.present(x."result"), 'search',
      concat_ws(' ', 'LDAP search', aftershock_curated.present(x.scope), aftershock_curated.present(x.base_object), aftershock_curated.present(x.filter), '(' || aftershock_curated.present(x.result_count) || ' results)')]
    when 'zeek_smb_files' then array[a.src, a.dst, null, a.trace, null, null, aftershock_curated.present(x."action"),
      concat_ws(' ', 'SMB', replace(aftershock_curated.present(x."action"), 'SMB::', ''), aftershock_curated.present(x.path), aftershock_curated.present(x.name))]
    when 'zeek_smb_mapping' then array[a.src, a.dst, null, a.trace, null, aftershock_curated.present(x.share_type), null,
      concat_ws(' ', 'SMB share', aftershock_curated.present(x.path), aftershock_curated.present(x.share_type))]
    when 'zeek_ssh' then array[a.src, a.dst, null, a.trace, null,
      case aftershock_curated.present(x.auth_success) when 'true' then 'success' when 'false' then 'failure' end, null,
      concat_ws(' ', 'SSH', aftershock_curated.present(x.client), case when aftershock_curated.present(x.server) is not null then '-> ' || aftershock_curated.present(x.server) end)]
    when 'zeek_rdp' then array[a.src, a.dst, aftershock_curated.present(x.cookie), a.trace, null, aftershock_curated.present(x."result"), aftershock_curated.present(x.security_protocol),
      concat_ws(' ', 'RDP', aftershock_curated.present(x.cookie), aftershock_curated.present(x.security_protocol), aftershock_curated.present(x."result"))]
    when 'zeek_postgresql' then array[a.src, a.dst, aftershock_curated.present(x."user"), a.trace, null,
      case aftershock_curated.present(x.success) when 'true' then 'success' when 'false' then 'failure' end, aftershock_curated.present(x.frontend),
      concat_ws(' ', 'PostgreSQL', aftershock_curated.present(x.frontend), aftershock_curated.present(x.frontend_arg), aftershock_curated.present(x.backend), aftershock_curated.present(x.backend_arg),
        'db ' || aftershock_curated.present(x."database"))]
    when 'zeek_quic' then array[a.src, a.dst, null, a.trace, null, aftershock_curated.present(x.version), aftershock_curated.present(x.client_protocol),
      concat_ws(' ', 'QUIC', coalesce(aftershock_curated.present(x.server_name), aftershock_curated.net_endpoint(a.dst, a.dport)), aftershock_curated.present(x.client_protocol))]
    when 'zeek_ntp' then array[a.src, a.dst, null, a.trace, null, aftershock_curated.present(x.mode), null,
      concat_ws(' ', 'NTP', 'mode ' || aftershock_curated.present(x.mode), 'stratum ' || aftershock_curated.present(x.stratum))]
    when 'zeek_ocsp' then array[null, null, null, aftershock_curated.present(x.id), null, aftershock_curated.present(x."certStatus"), null,
      concat_ws(' ', 'OCSP', aftershock_curated.present(x."certStatus"), 'serial ' || aftershock_curated.present(x."serialNumber"))]
    when 'zeek_x509' then array[null, null, null, coalesce(aftershock_curated.present(x.id), aftershock_curated.present(x.fingerprint)), null, null, null,
      concat_ws(' ', 'Certificate', aftershock_curated.present(x."certificate.subject"), 'issued by ' || aftershock_curated.present(x."certificate.issuer"))]
    when 'zeek_pe' then array[null, null, null, aftershock_curated.present(x.id), null, aftershock_curated.present(x.machine), null,
      concat_ws(' ', 'PE', aftershock_curated.present(x.machine), aftershock_curated.present(x.subsystem), aftershock_curated.present(x.os))]
    when 'zeek_analyzer' then array[a.src, a.dst, null, a.trace, null, aftershock_curated.present(x.analyzer_name), aftershock_curated.present(x.analyzer_kind),
      concat_ws(' ', aftershock_curated.present(x.analyzer_kind), 'analyzer', aftershock_curated.present(x.analyzer_name), 'failed: ' || aftershock_curated.present(x.failure_reason))]
    when 'zeek_software' then array[aftershock_curated.present(x.host), null, null, null, null, null, aftershock_curated.present(x.software_type),
      concat_ws(' ', 'Software', coalesce(aftershock_curated.present(x.unparsed_version), aftershock_curated.present(x.name)), 'on ' || aftershock_curated.net_endpoint(aftershock_curated.present(x.host), null))]
    when 'zeek_known_hosts' then array[aftershock_curated.present(x.host), null, null, null, null, null, null,
      concat_ws(' ', 'New host', aftershock_curated.net_endpoint(aftershock_curated.present(x.host), null))]
    when 'zeek_known_services' then array[aftershock_curated.present(x.host), null, null, null, null, aftershock_curated.present(x.port_num), aftershock_curated.jlist(x.service),
      concat_ws(' ', 'New service', aftershock_curated.jlist(x.service), 'on',
        aftershock_curated.net_endpoint(aftershock_curated.present(x.host), concat_ws('/', aftershock_curated.present(x.port_num), aftershock_curated.present(x.port_proto))))]
    when 'zeek_packet_filter' then array[null, null, null, null, null, null, null,
      concat_ws(' ', 'Packet filter', aftershock_curated.present(x.filter), case when aftershock_curated.present(x.success) = 'false' then 'FAILED' end)]
    when 'zeek_stats' then array[null, null, null, null, null, null, null,
      concat_ws(' ', 'Zeek stats:', 'packets ' || aftershock_curated.present(x.pkts_proc), 'bytes ' || aftershock_curated.present(x.bytes_recv),
        'tcp ' || aftershock_curated.present(x.tcp_conns), 'udp ' || aftershock_curated.present(x.udp_conns), 'memory ' || aftershock_curated.present(x.mem) || ' MB')]
    when 'zeek_capture_loss' then array[null, null, null, null, null, null, null,
      concat_ws(' ', 'Capture loss',
        case when x.percent_lost ~ '^[0-9]+([.][0-9]+)?$' then round(x.percent_lost::numeric, 2)::text || '%'
          else aftershock_curated.present(x.percent_lost) end,
        '(' || aftershock_curated.present(x.gaps) || ' gaps of ' || aftershock_curated.present(x.acks) || ' acks)')]
    when 'suricata_engine' then array[null, null, null, null, null,
      substring(aftershock_curated.present(x.line) from '\s(Info|Notice|Warning|Error|Critical|Perf|Config|Debug):'), null, aftershock_curated.present(x.line)]
    when 'suricata_fast' then array[
      coalesce(substring(a.fast[5] from '^([0-9]{1,3}([.][0-9]{1,3}){3}):[0-9]+$'), a.fast[5]),
      coalesce(substring(a.fast[6] from '^([0-9]{1,3}([.][0-9]{1,3}){3}):[0-9]+$'), a.fast[6]),
      null, null, null, a.fast[1],
      case when aftershock_curated.present(x.line) ~ '\[(w?Drop)\]' then 'blocked' else 'allowed' end,
      coalesce(a.fast[2] || coalesce(' (' || a.fast[3] || ')', ''), aftershock_curated.present(x.line))]
    when 'suricata_eve' then array[a.src, a.dst,
      case x.event_type when 'krb5' then nullif(split_part(coalesce(aftershock_curated.present(x.krb5 ->> 'cname'), ''), '/', 1), '<empty>') end,
      a.trace, aftershock_curated.suricata_type(x.event_type, null),
      case x.event_type
        when 'alert' then aftershock_curated.present(x.alert ->> 'signature_id')
        when 'anomaly' then aftershock_curated.present(x.anomaly ->> 'event')
        when 'dns' then aftershock_curated.present(x.dns ->> 'rcode')
        when 'http' then aftershock_curated.present(x.http ->> 'status')
        when 'tls' then aftershock_curated.present(x.tls ->> 'version')
        when 'fileinfo' then aftershock_curated.present(x.fileinfo ->> 'state')
        when 'flow' then aftershock_curated.present(x.flow ->> 'state')
        when 'smb' then aftershock_curated.present(x.smb ->> 'status')
        when 'krb5' then aftershock_curated.present(x.krb5 ->> 'error_code')
        when 'ldap' then aftershock_curated.present(x.ldap #>> '{responses,0,bind_response,result_code}')
      end,
      coalesce(case x.event_type
        when 'alert' then aftershock_curated.present(x.alert ->> 'action')
        when 'dns' then aftershock_curated.present(x.dns ->> 'type')
        when 'http' then aftershock_curated.present(x.http ->> 'http_method')
        when 'smb' then aftershock_curated.present(x.smb ->> 'command')
        when 'krb5' then aftershock_curated.present(x.krb5 ->> 'msg_type')
        when 'dcerpc' then aftershock_curated.present(x.dcerpc ->> 'request')
        when 'ldap' then aftershock_curated.present(x.ldap #>> '{request,operation}')
      end, aftershock_curated.present(x.event_type)),
      case x.event_type
        when 'alert' then concat_ws(' ', aftershock_curated.present(x.alert ->> 'signature'), '(' || aftershock_curated.present(x.alert ->> 'category') || ')')
        when 'anomaly' then concat_ws(' ', 'Anomaly', aftershock_curated.present(x.anomaly ->> 'event'), '(' || aftershock_curated.present(x.anomaly ->> 'type') || ')')
        when 'dns' then concat_ws(' ', 'DNS',
          coalesce(aftershock_curated.present(x.dns #>> '{queries,0,rrtype}'), aftershock_curated.present(x.dns ->> 'rrtype')),
          coalesce(aftershock_curated.present(x.dns #>> '{queries,0,rrname}'), aftershock_curated.present(x.dns ->> 'rrname')),
          '-> ' || (select string_agg(answer ->> 'rdata', ', ')
            from jsonb_array_elements(case when jsonb_typeof(x.dns -> 'answers') = 'array' then x.dns -> 'answers' else '[]' end) as dns_answers(answer)),
          case when upper(aftershock_curated.present(x.dns ->> 'rcode')) <> 'NOERROR' then aftershock_curated.present(x.dns ->> 'rcode') end)
        when 'http' then concat_ws(' ', 'HTTP', aftershock_curated.present(x.http ->> 'http_method'),
          nullif(coalesce(aftershock_curated.present(x.http ->> 'hostname'), '') || coalesce(aftershock_curated.present(x.http ->> 'url'), ''), ''), aftershock_curated.present(x.http ->> 'status'))
        when 'tls' then concat_ws(' ', 'TLS', coalesce(aftershock_curated.present(x.tls ->> 'sni'), aftershock_curated.net_endpoint(a.dst, a.dport)), aftershock_curated.present(x.tls ->> 'version'))
        when 'fileinfo' then concat_ws(' ', 'File', aftershock_curated.present(x.fileinfo ->> 'filename'), aftershock_curated.present(x.fileinfo ->> 'size') || ' bytes',
          aftershock_curated.present(x.fileinfo ->> 'state'), 'sha256:' || aftershock_curated.present(x.fileinfo ->> 'sha256'))
        when 'flow' then concat_ws(' ', 'Flow', aftershock_curated.present(x.proto), aftershock_curated.present(x.app_proto), aftershock_curated.net_endpoint(a.src, a.sport), '->', aftershock_curated.net_endpoint(a.dst, a.dport),
          case when aftershock_curated.present(x.flow ->> 'state') is not null
            then '(' || (x.flow ->> 'state') || coalesce(', ' || aftershock_curated.present(x.flow ->> 'reason'), '') || ')' end)
        when 'smb' then concat_ws(' ', 'SMB', replace(aftershock_curated.present(x.smb ->> 'command'), 'SMB2_COMMAND_', ''),
          aftershock_curated.present(x.smb ->> 'filename'), aftershock_curated.present(x.smb ->> 'share'), aftershock_curated.present(x.smb ->> 'status'))
        when 'dcerpc' then concat_ws(' ', 'DCE-RPC', aftershock_curated.present(x.dcerpc ->> 'request'), aftershock_curated.present(x.dcerpc ->> 'response'),
          'opnum ' || aftershock_curated.present(x.dcerpc ->> 'opnum'))
        when 'krb5' then concat_ws(' ', 'Kerberos', aftershock_curated.present(x.krb5 ->> 'msg_type'), nullif(aftershock_curated.present(x.krb5 ->> 'cname'), '<empty>'),
          '-> ' || aftershock_curated.present(x.krb5 ->> 'sname'), aftershock_curated.present(x.krb5 ->> 'error_code'))
        when 'ldap' then concat_ws(' ', 'LDAP', aftershock_curated.present(x.ldap #>> '{request,operation}'))
        else concat_ws(' ', 'Suricata', aftershock_curated.present(x.event_type), aftershock_curated.net_endpoint(a.src, a.sport), '->', aftershock_curated.net_endpoint(a.dst, a.dport))
      end]
    else array[a.src, a.dst, null, a.trace, null, null, null,
      concat_ws(' ', replace(raw_table, '_', ' '), case when a.src is not null or a.dst is not null
        then concat(aftershock_curated.net_endpoint(a.src, a.sport), ' -> ', aftershock_curated.net_endpoint(a.dst, a.dport)) end)]
    end as fields) as f
  cross join lateral (select aftershock_curated.ip_text(f.fields[1]) as src, aftershock_curated.ip_text(f.fields[2]) as dst) as n
$$;

-- normalize_event keeps its body exactly as in 20261209234500 and gains one
-- guard plus one UNION ALL branch: records of a zeek.* or suricata.* dataset
-- go to normalize_network_event, everything else takes the original path.
-- Because the dataset is a constant at every call site, the planner prunes
-- the branch that does not apply.
create or replace function aftershock_curated.normalize_event(raw_table text, dataset text, default_type text, d jsonb)
returns table (host text, process text, parent_process text, user_name text, command_line text,
  process_id text, parent_process_id text, source_ip text, destination_ip text, trace_id text,
  event_type text, event_code text, event_action text, message text)
language sql stable parallel safe as $$
  select
    aftershock_curated.host_name(coalesce(
      aftershock_curated.present(x.host ->> 'name'), aftershock_curated.present(x.winlog ->> 'computer_name'),
      aftershock_curated.present(x."Computer"), aftershock_curated.present(x."DeviceName"),
      aftershock_curated.present(x."DvcHostname"), aftershock_curated.present(x."HostName"),
      aftershock_curated.present(x.host ->> 'hostname'), aftershock_curated.present(x."ComputerName"),
      aftershock_curated.present(x.agent ->> 'name'))),
    coalesce(lower(coalesce(
      case when raw_table = 'deviceprocessevents' then aftershock_curated.present(x."FileName") end,
      aftershock_curated.present(x.process ->> 'name'),
      aftershock_curated.basename(aftershock_curated.present(x.process ->> 'executable')),
      aftershock_curated.basename(aftershock_curated.present(x."NewProcessName")),
      aftershock_curated.basename(aftershock_curated.present(x."Process")),
      aftershock_curated.basename(aftershock_curated.present(x."ProcessName")),
      aftershock_curated.basename(aftershock_curated.present(x.winlog #>> '{event_data,Image}')),
      aftershock_curated.basename(aftershock_curated.present(x.winlog #>> '{event_data,NewProcessName}')),
      aftershock_curated.present(x."InitiatingProcessFileName"),
      aftershock_curated.present(x.log #>> '{syslog,appname}'))), ''),
    coalesce(lower(coalesce(
      case when raw_table = 'deviceprocessevents' then aftershock_curated.present(x."InitiatingProcessFileName")
        else aftershock_curated.present(x."InitiatingProcessParentFileName") end,
      aftershock_curated.present(x.process #>> '{parent,name}'),
      aftershock_curated.basename(aftershock_curated.present(x.process #>> '{parent,executable}')),
      aftershock_curated.basename(aftershock_curated.present(x."ParentProcessName")),
      aftershock_curated.basename(aftershock_curated.present(x.winlog #>> '{event_data,ParentImage}')),
      aftershock_curated.basename(aftershock_curated.present(x.winlog #>> '{event_data,ParentProcessName}')),
      aftershock_curated.present(x.microsoft #>> '{defender_endpoint,evidence,parentProcessFileName}'))), ''),
    left(coalesce(
      aftershock_curated.present(x."user" ->> 'name'), aftershock_curated.present(x."user" ->> 'email'),
      aftershock_curated.present(x."user" #>> '{target,name}'), aftershock_curated.present(x."UserPrincipalName"),
      aftershock_curated.present(x."userPrincipalName"), aftershock_curated.present(x."AccountUpn"),
      case when raw_table <> 'storagebloblogs' then aftershock_curated.present(x."AccountName") end,
      aftershock_curated.present(x."TargetUserName"), aftershock_curated.present(x."SubjectUserName"),
      aftershock_curated.present(x."InitiatingProcessAccountName"), aftershock_curated.present(x."Account"),
      aftershock_curated.present(x."UserId"), aftershock_curated.present(x."User"),
      aftershock_curated.present(x."Identity"), aftershock_curated.present(x."Caller"),
      aftershock_curated.present(x."UserName"), aftershock_curated.present(x.winlog #>> '{event_data,TargetUserName}'),
      aftershock_curated.present(x.winlog #>> '{event_data,SubjectUserName}'),
      aftershock_curated.present(x.winlog #>> '{user,name}'),
      aftershock_curated.present(x."initiatedBy" #>> '{user,userPrincipalName}'),
      aftershock_curated.present(x.k8s #>> '{audit,user,username}'), aftershock_curated.present(x."csUserName"), ''), 512),
    left(coalesce(
      case when raw_table = 'deviceprocessevents' then aftershock_curated.present(x."ProcessCommandLine") end,
      aftershock_curated.present(x.process ->> 'command_line'), aftershock_curated.present(x."CommandLine"),
      aftershock_curated.present(x.winlog #>> '{event_data,CommandLine}'), aftershock_curated.present(x."ProcessCommandLine"),
      aftershock_curated.present(x."InitiatingProcessCommandLine"),
      case when jsonb_typeof(x.process -> 'args') = 'array'
        then (select string_agg(arg, ' ') from jsonb_array_elements_text(x.process -> 'args') as args(arg)) end,
      ''), 8192),
    aftershock_curated.pid_text(coalesce(
      case when raw_table = 'deviceprocessevents' then aftershock_curated.present(x."ProcessId") end,
      aftershock_curated.present(x.process ->> 'pid'), aftershock_curated.present(x."NewProcessId"),
      aftershock_curated.present(x.winlog #>> '{event_data,NewProcessId}'),
      aftershock_curated.present(x.winlog #>> '{event_data,ProcessId}'),
      aftershock_curated.present(x."ProcessId"), aftershock_curated.present(x."ProcessID"),
      aftershock_curated.present(x."InitiatingProcessId"))),
    aftershock_curated.pid_text(coalesce(
      case when raw_table = 'deviceprocessevents' then aftershock_curated.present(x."InitiatingProcessId")
        else aftershock_curated.present(x."InitiatingProcessParentId") end,
      aftershock_curated.present(x.process #>> '{parent,pid}'),
      aftershock_curated.present(x.winlog #>> '{event_data,ParentProcessId}'),
      aftershock_curated.present(x."ParentProcessId"),
      case when x."NewProcessId" is not null then aftershock_curated.present(x."ProcessId") end)),
    aftershock_curated.ip_text(coalesce(
      aftershock_curated.present(x.source ->> 'ip'), aftershock_curated.present(x."SrcIpAddr"),
      aftershock_curated.present(x."SourceIpAddress"), aftershock_curated.present(x."SourceIP"),
      aftershock_curated.present(x."SourceIp"), aftershock_curated.present(x."CallerIpAddress"),
      aftershock_curated.present(x."CallerIPAddress"), aftershock_curated.present(x."ClientIP"),
      aftershock_curated.present(x."ClientIp"), aftershock_curated.present(x."cIP"),
      aftershock_curated.present(x."IpAddress"), aftershock_curated.present(x."IPAddress"),
      aftershock_curated.present(x."ipAddress"), aftershock_curated.present(x.client ->> 'ip'),
      case when raw_table = 'devicenetworkevents' then aftershock_curated.present(x."LocalIP")
        when raw_table in ('devicelogonevents', 'identitylogonevents') then aftershock_curated.present(x."RemoteIP") end,
      aftershock_curated.present(x.winlog #>> '{event_data,IpAddress}'))),
    aftershock_curated.ip_text(coalesce(
      aftershock_curated.present(x.destination ->> 'ip'), aftershock_curated.present(x."DstIpAddr"),
      aftershock_curated.present(x."DestinationIpAddress"), aftershock_curated.present(x."DestinationIp"),
      aftershock_curated.present(x."DestinationIP"), aftershock_curated.present(x.server ->> 'ip'),
      aftershock_curated.present(x."sIP"),
      case when raw_table = 'devicenetworkevents' then aftershock_curated.present(x."RemoteIP") end,
      aftershock_curated.present(x.winlog #>> '{event_data,DestAddress}'))),
    left(coalesce(
      aftershock_curated.present(x.trace ->> 'id'), aftershock_curated.present(x."CorrelationId"),
      aftershock_curated.present(x."correlationId"), aftershock_curated.present(x."ActivityId"), ''), 256),
    case
      when dataset = 'windows-security' then aftershock_curated.windows_security_type(fields.code)
      when dataset = 'windows-sysmon' then aftershock_curated.sysmon_type(fields.code)
      when raw_table = 'deviceprocessevents' then
        case when lower(x."ActionType") = 'processcreated' then 'process-start' else 'process-observation' end
      else default_type end,
    fields.code,
    left(coalesce(
      aftershock_curated.present(x.event ->> 'action'), aftershock_curated.present(x."ActionType"),
      aftershock_curated.present(x."OperationName"), aftershock_curated.present(x."operationName"),
      aftershock_curated.present(x."ActivityDisplayName"), aftershock_curated.present(x."activityDisplayName"),
      aftershock_curated.present(x."OperationNameValue"), aftershock_curated.present(x."Activity"),
      aftershock_curated.present(x.auditd #>> '{log,record_type}'), aftershock_curated.present(x.k8s #>> '{audit,verb}'),
      aftershock_curated.present(x.http #>> '{request,method}'), aftershock_curated.present(x."RequestMethod"),
      aftershock_curated.present(x."csMethod"), aftershock_curated.present(x."ResultType"),
      aftershock_curated.present(x."EventType"), ''), 256),
    left(coalesce(
      aftershock_curated.present(x.message), aftershock_curated.present(x."Message"),
      aftershock_curated.present(x."SyslogMessage"), aftershock_curated.present(x."RenderedDescription"),
      aftershock_curated.present(x."RawData"), aftershock_curated.present(x."Description"),
      aftershock_curated.present(x."ResultDescription"), aftershock_curated.present(x."DnsQuery"),
      aftershock_curated.present(x."QueryName"), aftershock_curated.present(x.dns #>> '{question,name}'),
      aftershock_curated.present(x."RequestUri"), aftershock_curated.present(x.url ->> 'original'),
      aftershock_curated.present(x."csUriStem"), aftershock_curated.present(x."Uri"),
      aftershock_curated.present(x.k8s #>> '{audit,requestURI}'), aftershock_curated.present(x."appDisplayName"),
      aftershock_curated.present(x."AppDisplayName"), ''), 2048)
  from jsonb_to_record(case when jsonb_typeof(d) = 'object' then d else '{}'::jsonb end) as x(
    "Computer" text, "DeviceName" text, "DvcHostname" text, "HostName" text, "ComputerName" text,
    "FileName" text, "NewProcessName" text, "Process" text, "ProcessName" text, "InitiatingProcessFileName" text,
    "InitiatingProcessParentFileName" text, "ParentProcessName" text, "UserPrincipalName" text, "userPrincipalName" text,
    "AccountUpn" text, "AccountName" text, "TargetUserName" text, "SubjectUserName" text,
    "InitiatingProcessAccountName" text, "Account" text, "UserId" text, "User" text, "Identity" text, "Caller" text,
    "UserName" text, "csUserName" text, "ProcessCommandLine" text, "CommandLine" text,
    "InitiatingProcessCommandLine" text, "ProcessId" text, "NewProcessId" text, "ProcessID" text,
    "InitiatingProcessId" text, "InitiatingProcessParentId" text, "ParentProcessId" text, "SrcIpAddr" text,
    "SourceIpAddress" text, "SourceIP" text, "SourceIp" text, "CallerIpAddress" text, "CallerIPAddress" text,
    "ClientIP" text, "ClientIp" text, "cIP" text, "IpAddress" text, "IPAddress" text, "ipAddress" text,
    "LocalIP" text, "RemoteIP" text, "DstIpAddr" text, "DestinationIpAddress" text, "DestinationIp" text,
    "DestinationIP" text, "sIP" text, "CorrelationId" text, "correlationId" text, "ActivityId" text,
    "EventID" text, "EventId" text, "ErrorCode" text, "ResultType" text, "scStatus" text, "StatusCode" text,
    "ResponseStatusCode" text, "ActionType" text, "OperationName" text, "operationName" text,
    "ActivityDisplayName" text, "activityDisplayName" text, "OperationNameValue" text, "Activity" text,
    "RequestMethod" text, "csMethod" text, "EventType" text, message text, "Message" text, "SyslogMessage" text,
    "RenderedDescription" text, "RawData" text, "Description" text, "ResultDescription" text, "DnsQuery" text,
    "QueryName" text, "RequestUri" text, "csUriStem" text, "Uri" text, "appDisplayName" text, "AppDisplayName" text,
    host jsonb, process jsonb, "user" jsonb, winlog jsonb, event jsonb, source jsonb, destination jsonb,
    trace jsonb, http jsonb, url jsonb, dns jsonb, k8s jsonb, log jsonb, agent jsonb, auditd jsonb, status jsonb,
    "initiatedBy" jsonb, microsoft jsonb, server jsonb, client jsonb)
  cross join lateral (select left(coalesce(
      aftershock_curated.present(x.event ->> 'code'), aftershock_curated.present(x.winlog ->> 'event_id'),
      aftershock_curated.present(x."EventID"), aftershock_curated.present(x."EventId"),
      aftershock_curated.present(x."ErrorCode"), aftershock_curated.present(x.status ->> 'errorCode'),
      case when x."ResultType" ~ '^[0-9]{1,10}$' then x."ResultType" end,
      aftershock_curated.present(x.http #>> '{response,status_code}'), aftershock_curated.present(x."scStatus"),
      aftershock_curated.present(x."StatusCode"), aftershock_curated.present(x."ResponseStatusCode"), ''), 64) as code) as fields
  where not (dataset like 'zeek.%' or dataset like 'suricata.%')
  union all
  select * from aftershock_curated.normalize_network_event(raw_table, default_type, d)
  where dataset like 'zeek.%' or dataset like 'suricata.%'
$$;

revoke all on function aftershock_curated.lab_host(text), aftershock_curated.net_endpoint(text, text),
  aftershock_curated.jlist(jsonb), aftershock_curated.suricata_type(text, text),
  aftershock_curated.normalize_network_event(text, text, jsonb)
  from public, anon, authenticated, service_role, aftershock_curated_writer;
