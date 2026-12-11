-- Index work is a queue of raw id ranges. The database is small (Micro) and
-- imports continue, so the incident window is queued ahead of the rest of
-- each table, and every later import is picked up by queueing the id gaps.
-- Rerun after an import: queue_event_gaps, then refresh_event_index (see
-- supabase/README.md). Replays are idempotent.
alter table aftershock_curated.event_sources drop column last_raw_id;

create table aftershock_curated.event_index_ranges (
  range_id bigint generated always as identity primary key,
  source_id smallint not null references aftershock_curated.event_sources,
  lo_id bigint not null,
  hi_id bigint not null,
  next_id bigint not null,
  priority smallint not null,
  label text not null,
  queued_at timestamptz not null default now(),
  done_at timestamptz,
  constraint event_index_range_bounds check (lo_id >= 1 and lo_id <= hi_id and next_id between lo_id and hi_id + 1)
);
create index event_index_ranges_pending on aftershock_curated.event_index_ranges (priority, source_id, lo_id)
  where done_at is null;
create index event_index_ranges_source on aftershock_curated.event_index_ranges (source_id, lo_id);

alter table aftershock_curated.event_index_ranges enable row level security;
alter table aftershock_curated.event_index_ranges force row level security;
revoke all on aftershock_curated.event_index_ranges from public, anon, authenticated, service_role, aftershock_curated_writer;
grant select on aftershock_curated.event_index_ranges to aftershock_vercel_reader;
create policy reader_event_index_ranges on aftershock_curated.event_index_ranges
  for select to aftershock_vercel_reader using (true);

-- Queue [lo, hi] for one source, minus anything already queued.
create function aftershock_curated.queue_event_range(event_source smallint, lo bigint, hi bigint,
  range_priority smallint, range_label text) returns bigint
language plpgsql as $$
declare
  next_free bigint := lo;
  existing record;
  queued bigint := 0;
begin
  if lo is null or hi is null or lo > hi then return 0; end if;
  for existing in select lo_id, hi_id from aftershock_curated.event_index_ranges
                  where source_id = event_source and hi_id >= lo and lo_id <= hi order by lo_id loop
    if existing.lo_id > next_free then
      insert into aftershock_curated.event_index_ranges (source_id, lo_id, hi_id, next_id, priority, label)
      values (event_source, next_free, existing.lo_id - 1, next_free, range_priority, range_label);
      queued := queued + existing.lo_id - next_free;
    end if;
    next_free := greatest(next_free, existing.hi_id + 1);
  end loop;
  if next_free <= hi then
    insert into aftershock_curated.event_index_ranges (source_id, lo_id, hi_id, next_id, priority, label)
    values (event_source, next_free, hi, next_free, range_priority, range_label);
    queued := queued + hi - next_free + 1;
  end if;
  return queued;
end
$$;

-- Queue every raw id not yet queued: the remainder of a backfill and any
-- rows a later import added. Cheap: one max(id) per source. Sources with a
-- registry priority above source_priority_limit are left for a later pass.
create function aftershock_curated.queue_event_gaps(range_priority smallint default 50, range_label text default 'all rows',
  source_priority_limit smallint default 9)
returns bigint
language plpgsql as $$
declare
  src record;
  newest bigint;
  queued bigint := 0;
begin
  for src in select source_id, raw_schema, raw_table from aftershock_curated.event_sources
             where priority <= source_priority_limit order by priority, source_id loop
    execute format('select max(id) from %I.%I', src.raw_schema, src.raw_table) into newest;
    queued := queued + aftershock_curated.queue_event_range(src.source_id, 1, newest, range_priority, range_label);
  end loop;
  return queued;
end
$$;

-- Queue the raw ids that hold a time window. Loader ids follow file order,
-- which follows time in most tables, so large tables are sampled at block
-- boundaries and only blocks that can overlap the window are queued. Small
-- or unordered tables simply queue everything. Resumable: sources that
-- already have ranges with this label are skipped, and the call stops after
-- max_seconds, returning how many sources remain. Sources with a registry
-- priority above source_priority_limit are left for a later pass.
create function aftershock_curated.queue_event_window(window_from timestamptz, window_to timestamptz,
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
    if newest is null then
      -- Mark the source as considered so a resumed call skips it.
      insert into aftershock_curated.event_index_ranges (source_id, lo_id, hi_id, next_id, priority, label, done_at)
      values (src.source_id, 1, 1, 2, queue_priority, range_label, clock_timestamp());
      continue;
    end if;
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
    if not exists (select from aftershock_curated.event_index_ranges where source_id = src.source_id and label = range_label) then
      insert into aftershock_curated.event_index_ranges (source_id, lo_id, hi_id, next_id, priority, label, done_at)
      values (src.source_id, 1, 1, 2, queue_priority, range_label, clock_timestamp());
    end if;
  end loop;
  return remaining;
end
$$;

-- Operator-only. Takes the next pending range (by queue priority, smallest
-- range first so small sources complete early), indexes at most chunk_rows
-- ids, commits, and repeats until the
-- budget is spent, so a timeout or restart loses one chunk at most. ON
-- CONFLICT keeps replays idempotent and the rollups count new rows only.
drop procedure aftershock_curated.refresh_event_index(integer, integer);
create procedure aftershock_curated.refresh_event_index(max_seconds integer default 50, chunk_rows integer default 5000)
language plpgsql
as $$
declare
  started timestamptz := clock_timestamp();
  lock_key constant bigint := hashtext('aftershock_curated.refresh_event_index');
  work record;
  upper_id bigint;
  added bigint;
begin
  if not pg_try_advisory_lock(lock_key) then
    raise notice 'Another event index refresh is running.';
    return;
  end if;
  perform set_config('statement_timeout', '0', false);
  loop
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
  perform pg_advisory_unlock(lock_key);
end
$$;

revoke all on procedure aftershock_curated.refresh_event_index(integer, integer) from public;
revoke all on function aftershock_curated.queue_event_range(smallint, bigint, bigint, smallint, text),
  aftershock_curated.queue_event_gaps(smallint, text, smallint),
  aftershock_curated.queue_event_window(timestamptz, timestamptz, text, smallint, smallint, integer, integer, bigint, smallint)
  from public, anon, authenticated, service_role, aftershock_curated_writer, aftershock_vercel_reader;
