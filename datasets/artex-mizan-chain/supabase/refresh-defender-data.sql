\set ON_ERROR_STOP on
-- Run as the Supabase database operator. Do not grant a runtime role access to
-- the source tables or make this a callable SQL function. Each source parser
-- keeps the allowlist for its event shape, and the catalog has no payload read.
begin isolation level repeatable read;
set local statement_timeout = '90s';
\ir refresh-defender-stream-catalog.sql
\ir refresh-device-network-inventory.sql
\ir refresh-defender-process-observations.sql
do $$
declare
  streams constant integer := 28;
  has_network boolean;
  has_processes boolean;
begin
  select observation_count > 0 into has_network
  from aftershock_curated.defender_stream_catalog where dataset = 'devicenetworkinfo';
  select observation_count > 0 into has_processes
  from aftershock_curated.defender_stream_catalog where dataset = 'deviceprocessevents';
  if (select count(*) from aftershock_curated.defender_stream_catalog) <> streams
    or (has_network and not exists (select from aftershock_curated.device_network_inventory))
    or (has_processes and not exists (select from aftershock_curated.defender_process_observations))
  then raise exception 'Defender refresh failed its catalog or parser coverage check'; end if;
end $$;
commit;
select
  (select count(*) from aftershock_curated.defender_stream_catalog) as streams,
  (select sum(observation_count) from aftershock_curated.defender_stream_catalog) as source_observations,
  (select count(*) from aftershock_curated.device_network_inventory) as parsed_network,
  (select count(*) from aftershock_curated.defender_process_observations) as parsed_processes;
