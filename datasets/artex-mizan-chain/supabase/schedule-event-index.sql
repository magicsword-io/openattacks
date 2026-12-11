-- Background indexing for aftershock_curated.events. Run as the database
-- operator (Supabase SQL editor or psql). The job works through
-- aftershock_curated.event_index_ranges in small committed chunks and
-- returns immediately when the queue is empty or another run holds the lock.
-- The 35-second budget leaves the Micro instance headroom for the live site
-- and the raw import. Raise it (and the chunk size) on a larger compute size.
create extension if not exists pg_cron;

select cron.schedule('aftershock-event-index', '* * * * *',
  $$call aftershock_curated.refresh_event_index(35, 1000)$$);

-- Progress:
--   select label, count(*) filter (where done_at is null) as pending_ranges,
--          sum(hi_id - next_id + 1) filter (where done_at is null) as pending_ids,
--          sum(next_id - lo_id) as processed_ids
--   from aftershock_curated.event_index_ranges group by label;
--   select * from cron.job_run_details order by start_time desc limit 10;
-- Pause: select cron.unschedule('aftershock-event-index');
