-- Faster event normalizer. jsonb_to_record reads every candidate key in one
-- pass instead of re-reading the document once per candidate path, roughly
-- halving the per-row cost on the fixture records. Same inputs and outputs.
create function aftershock_curated.present(value text) returns text
language sql immutable parallel safe as $$
  select nullif(nullif(btrim(value), ''), '-')
$$;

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
$$;

drop function aftershock_curated.jtext(jsonb);
revoke all on function aftershock_curated.present(text) from public, anon, authenticated, service_role;
