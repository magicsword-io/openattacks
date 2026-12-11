\set ON_ERROR_STOP on
-- Run as the database operator after the curated and source imports. Commit
-- slices separately so an interrupted refresh is safe to replay.
begin;
set local statement_timeout = '75s';
\ir refresh-windows-process-context.sql
commit;

begin;
set local statement_timeout = '75s';
set local aftershock.powershell_4104_from = '2026-12-06T18:42:00Z';
set local aftershock.powershell_4104_to = '2026-12-06T19:42:00Z';
\ir refresh-powershell-4104-context.sql
commit;

begin;
set local statement_timeout = '75s';
set local aftershock.powershell_4104_from = '2026-12-06T19:42:00Z';
set local aftershock.powershell_4104_to = '2026-12-06T20:42:00Z';
\ir refresh-powershell-4104-context.sql
commit;

begin;
set local statement_timeout = '75s';
set local aftershock.powershell_4104_from = '2026-12-06T20:42:00Z';
set local aftershock.powershell_4104_to = '2026-12-06T21:42:00Z';
\ir refresh-powershell-4104-context.sql
commit;

begin;
set local statement_timeout = '75s';
set local aftershock.powershell_4104_from = '2026-12-06T21:42:00Z';
set local aftershock.powershell_4104_to = '2026-12-06T22:42:00Z';
\ir refresh-powershell-4104-context.sql
commit;

begin;
set local statement_timeout = '75s';
set local aftershock.powershell_4104_from = '2026-12-06T22:42:00Z';
set local aftershock.powershell_4104_to = '2026-12-06T23:42:00Z';
\ir refresh-powershell-4104-context.sql
commit;

begin;
set local statement_timeout = '75s';
set local aftershock.powershell_4104_from = '2026-12-06T23:42:00Z';
set local aftershock.powershell_4104_to = '2026-12-07T00:06:00Z';
\ir refresh-powershell-4104-context.sql
commit;

select
  (select coalesce(sum(observation_count), 0) from aftershock_curated.powershell_4104_context) as powershell_observations,
  (select coalesce(sum(observation_count), 0) from aftershock_curated.windows_process_context) as process_observations;
