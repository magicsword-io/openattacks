-- Re-index the sources of one raw schema after a normalizer fix. Run as the
-- database operator, one statement at a time (each fits the SQL editor's
-- time limit on Micro). First pause the job and let its running call finish:
--   select cron.unschedule('aftershock-event-index');
-- Order matters: remove the rollups and rows first, then requeue, then
-- reschedule with schedule-event-index.sql. Raw tables are untouched.
-- Change 'defender_xdr' to the schema being redone.

-- 1. Rollups, then rows, for the sources being redone.
delete from aftershock_curated.event_counts where source_id in (
  select source_id from aftershock_curated.event_sources where raw_schema = 'defender_xdr');
delete from aftershock_curated.event_counts_hourly where source_id in (
  select source_id from aftershock_curated.event_sources where raw_schema = 'defender_xdr');
delete from aftershock_curated.events where source_id in (
  select source_id from aftershock_curated.event_sources where raw_schema = 'defender_xdr');

-- 2. Requeue every range already queued for them. The job re-indexes them.
update aftershock_curated.event_sources set indexed_rows = 0 where raw_schema = 'defender_xdr';
update aftershock_curated.event_index_ranges set next_id = lo_id, done_at = null
where source_id in (select source_id from aftershock_curated.event_sources where raw_schema = 'defender_xdr');
