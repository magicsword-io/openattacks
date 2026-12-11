-- Later imports are indexed without an operator. Until now each import ended
-- with a manual queue_event_gaps (supabase/README.md). This adds one function
-- and one pg_cron job, every five minutes, that queue the raw ids no range
-- covers yet. The existing aftershock-event-index job drains the queue.
--
-- Cost per run: one max(id) per registered table (an index probe) and, per
-- table, a read of that table's ranges in event_index_ranges (at most 87 today).
-- It never reads a raw table's rows. An import that is still running holds
-- ROW EXCLUSIVE on its raw table, so the run skips it: a chunk indexed while a
-- loader transaction is open could miss rows that commit later with lower ids.
-- The next run after the import commits queues the whole gap.
create or replace function aftershock_curated.queue_new_event_rows() returns bigint
language plpgsql as $$
begin
  if exists (
    select from pg_locks l
    join pg_class c on c.oid = l.relation
    join pg_namespace n on n.oid = c.relnamespace
    join aftershock_curated.event_sources s on s.raw_schema = n.nspname and s.raw_table = c.relname
    where l.locktype = 'relation' and l.granted and l.pid <> pg_backend_pid()
      and l.mode in ('RowExclusiveLock', 'ShareRowExclusiveLock', 'ExclusiveLock', 'AccessExclusiveLock')
  ) then
    raise notice 'A raw table is being written; queueing waits for the next run.';
    return 0;
  end if;
  return aftershock_curated.queue_event_gaps(50::smallint, 'new rows', 9::smallint);
end
$$;
revoke all on function aftershock_curated.queue_new_event_rows()
  from public, anon, authenticated, service_role, aftershock_curated_writer, aftershock_vercel_reader;

-- Schedule it where pg_cron exists (Supabase). Fixture databases have none.
-- cron.schedule with an existing name updates that job, so this is repeatable.
do $$
begin
  if to_regprocedure('cron.schedule(text, text, text)') is null then
    raise notice 'pg_cron is not installed; schedule select aftershock_curated.queue_new_event_rows() by hand.';
  else
    perform cron.schedule('aftershock-queue-new-rows', '*/5 * * * *', 'select aftershock_curated.queue_new_event_rows()');
  end if;
end
$$;
