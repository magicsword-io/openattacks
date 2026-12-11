-- Fixes from review of the event index.
-- 1. Defender exports empty long columns as {}. jsonb_to_record renders that as
--    the text "{}", which won over later candidates, so most DeviceEvents rows
--    lost their process IDs. present() now treats {} and [] as absent. Rows
--    indexed before this fix are redone with supabase/reindex-event-sources.sql.
-- 2. queue_event_window no longer marks a source with a finished [1,1] range,
--    which made a later gap skip raw id 1.
-- 3. The refresh takes a transaction-scoped lock per chunk and leaves the
--    session statement_timeout alone.
create or replace function aftershock_curated.present(value text) returns text
language sql immutable parallel safe as $$
  select nullif(nullif(nullif(nullif(btrim(value), ''), '-'), '{}'), '[]')
$$;

create or replace function aftershock_curated.queue_event_window(window_from timestamptz, window_to timestamptz,
  range_label text, core_priority smallint default 10, other_priority smallint default 20,
  max_seconds integer default 90, sample_blocks integer default 200, small_table_rows bigint default 50000,
  source_priority_limit smallint default 9)
returns integer
language plpgsql as $$
declare
  started timestamptz := clock_timestamp();
  margin constant interval := interval '30 minutes';
  src record;
  newest bigint;
  block_size bigint;
  block_lo bigint;
  block_hi bigint;
  first_ts timestamptz;
  last_ts timestamptz;
  run_lo bigint;
  run_hi bigint;
  queue_priority smallint;
  remaining integer := 0;
begin
  for src in select s.source_id, s.raw_schema, s.raw_table, s.priority from aftershock_curated.event_sources s
             where s.priority <= source_priority_limit
               and not exists (select from aftershock_curated.event_index_ranges r
                               where r.source_id = s.source_id and r.label = range_label)
             order by s.priority, s.source_id loop
    if clock_timestamp() - started >= make_interval(secs => max_seconds) then
      remaining := remaining + 1;
      continue;
    end if;
    queue_priority := case when src.priority = 1 then core_priority else other_priority end;
    execute format('select max(id) from %I.%I', src.raw_schema, src.raw_table) into newest;
    -- An empty table is simply checked again next time. Nothing is marked,
    -- so its first rows are queued as an ordinary gap.
    if newest is null then continue; end if;
    if newest <= small_table_rows then
      perform aftershock_curated.queue_event_range(src.source_id, 1, newest, queue_priority, range_label);
      continue;
    end if;
    block_size := ceil(newest::numeric / sample_blocks)::bigint;
    run_lo := null;
    block_lo := 1;
    while block_lo <= newest loop
      block_hi := least(newest, block_lo + block_size - 1);
      execute format('select (select ts from %1$I.%2$I where id >= $1 order by id limit 1),
                             (select ts from %1$I.%2$I where id <= $2 order by id desc limit 1)', src.raw_schema, src.raw_table)
        into first_ts, last_ts using block_lo, block_hi;
      if first_ts is null or last_ts is null
         or (least(first_ts, last_ts) < window_to + margin and greatest(first_ts, last_ts) >= window_from - margin) then
        run_lo := coalesce(run_lo, block_lo);
        run_hi := block_hi;
      elsif run_lo is not null then
        perform aftershock_curated.queue_event_range(src.source_id, run_lo, run_hi, queue_priority, range_label);
        run_lo := null;
      end if;
      block_lo := block_hi + 1;
    end loop;
    if run_lo is not null then
      perform aftershock_curated.queue_event_range(src.source_id, run_lo, run_hi, queue_priority, range_label);
    end if;
    -- No block overlaps the window. Queue raw id 1 as a pending range so a
    -- resumed call skips this source and id 1 is still indexed.
    if not exists (select from aftershock_curated.event_index_ranges where source_id = src.source_id and label = range_label) then
      perform aftershock_curated.queue_event_range(src.source_id, 1, 1, queue_priority, range_label);
    end if;
  end loop;
  return remaining;
end
$$;

create or replace procedure aftershock_curated.refresh_event_index(max_seconds integer default 50, chunk_rows integer default 5000)
language plpgsql
as $$
declare
  started timestamptz := clock_timestamp();
  lock_key constant bigint := hashtext('aftershock_curated.refresh_event_index');
  work record;
  upper_id bigint;
  added bigint;
begin
  loop
    -- One transaction-scoped lock per chunk: a failed or cancelled manual call
    -- cannot leave the lock held on a pooled connection.
    if not pg_try_advisory_xact_lock(lock_key) then
      raise notice 'Another event index refresh is running.';
      exit;
    end if;
    select r.range_id, r.source_id, r.next_id, r.hi_id, s.raw_schema, s.raw_table, s.dataset, s.event_type
    into work
    from aftershock_curated.event_index_ranges r
    join aftershock_curated.event_sources s using (source_id)
    where r.done_at is null
    order by r.priority, r.hi_id - r.lo_id, r.source_id, r.lo_id
    limit 1;
    if not found then exit; end if;
    upper_id := least(work.hi_id, work.next_id + chunk_rows - 1);
    execute format($sql$
      with indexed as (
        insert into aftershock_curated.events as e (source_id, raw_id, observed_at, host, process, parent_process,
          user_name, command_line, process_id, parent_process_id, source_ip, destination_ip, trace_id,
          event_type, event_code, event_action, message)
        select %1$s::smallint, r.id, date_trunc('milliseconds', r.ts, 'UTC'), n.*
        from %2$I.%3$I as r
        cross join lateral (select r.doc || '{}'::jsonb as doc offset 0) as detoasted
        cross join lateral aftershock_curated.normalize_event(%3$L, %4$L, %5$L, detoasted.doc) as n
        where r.id >= $1 and r.id <= $2 and r.ts is not null
        on conflict (source_id, raw_id) do nothing
        returning e.source_id, e.observed_at, e.host, e.process, e.event_type, e.event_code
      ), minutes as (
        insert into aftershock_curated.event_counts as c (bucket, source_id, host, process, event_type, event_code, weight)
        select date_trunc('minute', observed_at, 'UTC'), source_id, host, process, event_type, event_code, count(*)
        from indexed group by 1, 2, 3, 4, 5, 6
        on conflict (bucket, source_id, host, process, event_type, event_code) do update set weight = c.weight + excluded.weight
      ), hours as (
        insert into aftershock_curated.event_counts_hourly as c (bucket, source_id, host, process, event_type, event_code, weight)
        select date_trunc('hour', observed_at, 'UTC'), source_id, host, process, event_type, event_code, count(*)
        from indexed group by 1, 2, 3, 4, 5, 6
        on conflict (bucket, source_id, host, process, event_type, event_code) do update set weight = c.weight + excluded.weight
      )
      select count(*) from indexed
    $sql$, work.source_id, work.raw_schema, work.raw_table, work.dataset, work.event_type)
    using work.next_id, upper_id into added;
    update aftershock_curated.event_index_ranges
    set next_id = upper_id + 1, done_at = case when upper_id >= hi_id then clock_timestamp() end
    where range_id = work.range_id;
    update aftershock_curated.event_sources
    set indexed_rows = indexed_rows + added, refreshed_at = clock_timestamp()
    where source_id = work.source_id;
    commit;
    -- Check after the chunk so every call makes progress.
    exit when clock_timestamp() - started >= make_interval(secs => max_seconds);
  end loop;
end
$$;

revoke all on procedure aftershock_curated.refresh_event_index(integer, integer) from public;
