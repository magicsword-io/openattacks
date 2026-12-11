-- Operator-only refresh. The listed relation is source provenance; some Identity
-- exports use a Type different from their physical table name. Do not inspect
-- the document column or filter catalog counts on its contents.
-- Counts include the source rows in this window, not deduplicated events.
with bounds(start_at, end_at) as (
  values (timestamptz '2026-12-05 00:00:00+00', timestamptz '2026-12-08 00:00:00+00')
), source_times as (
  -- Each left join contributes one NULL timestamp for a stream with no rows.
  select 'aadsignineventsbeta' as dataset, source.ts
  from bounds left join defender_xdr.aadsignineventsbeta as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'aadspnsignineventsbeta' as dataset, source.ts
  from bounds left join defender_xdr.aadspnsignineventsbeta as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'behaviorentities' as dataset, source.ts
  from bounds left join defender_xdr.behaviorentities as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'behaviorinfo' as dataset, source.ts
  from bounds left join defender_xdr.behaviorinfo as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'cloudappevents' as dataset, source.ts
  from bounds left join defender_xdr.cloudappevents as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'deviceevents' as dataset, source.ts
  from bounds left join defender_xdr.deviceevents as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'devicefilecertificateinfo' as dataset, source.ts
  from bounds left join defender_xdr.devicefilecertificateinfo as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'devicefileevents' as dataset, source.ts
  from bounds left join defender_xdr.devicefileevents as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'deviceimageloadevents' as dataset, source.ts
  from bounds left join defender_xdr.deviceimageloadevents as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'deviceinfo' as dataset, source.ts
  from bounds left join defender_xdr.deviceinfo as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'devicelogonevents' as dataset, source.ts
  from bounds left join defender_xdr.devicelogonevents as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'devicenetworkevents' as dataset, source.ts
  from bounds left join defender_xdr.devicenetworkevents as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'devicenetworkinfo' as dataset, source.ts
  from bounds left join defender_xdr.devicenetworkinfo as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'deviceprocessevents' as dataset, source.ts
  from bounds left join defender_xdr.deviceprocessevents as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'deviceregistryevents' as dataset, source.ts
  from bounds left join defender_xdr.deviceregistryevents as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'devicetvminfogathering' as dataset, source.ts
  from bounds left join defender_xdr.devicetvminfogathering as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'devicetvmsecureconfigurationassessment' as dataset, source.ts
  from bounds left join defender_xdr.devicetvmsecureconfigurationassessment as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'emailattachmentinfo' as dataset, source.ts
  from bounds left join defender_xdr.emailattachmentinfo as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'emailevents' as dataset, source.ts
  from bounds left join defender_xdr.emailevents as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'emailurlinfo' as dataset, source.ts
  from bounds left join defender_xdr.emailurlinfo as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'entraidsigninevents' as dataset, source.ts
  from bounds left join defender_xdr.entraidsigninevents as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'entraidspnsigninevents' as dataset, source.ts
  from bounds left join defender_xdr.entraidspnsigninevents as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'graphapiauditevents' as dataset, source.ts
  from bounds left join defender_xdr.graphapiauditevents as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'identityaccountinfo' as dataset, source.ts
  from bounds left join defender_xdr.identityaccountinfo as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'identitydirectoryevents' as dataset, source.ts
  from bounds left join defender_xdr.identitydirectoryevents as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'identityinfo' as dataset, source.ts
  from bounds left join defender_xdr.identityinfo as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'identitylogonevents' as dataset, source.ts
  from bounds left join defender_xdr.identitylogonevents as source on source.ts >= start_at and source.ts < end_at
  union all
  select 'identityqueryevents' as dataset, source.ts
  from bounds left join defender_xdr.identityqueryevents as source on source.ts >= start_at and source.ts < end_at
), hourly as materialized (
  select dataset, date_bin(interval '1 hour', ts, start_at) as hour_at,
         count(ts)::integer as hits, min(ts) as first_ts, max(ts) as last_ts
  from source_times cross join bounds
  group by dataset, hour_at
), calendar as (
  select generate_series(start_at, end_at - interval '1 hour', interval '1 hour') as hour_at
  from bounds
), source_counts as (
  select streams.dataset, sum(coalesce(hits, 0))::integer as observation_count,
         min(first_ts) as first_ts, max(last_ts) as last_ts,
         array_agg(coalesce(hits, 0) order by calendar.hour_at) as hourly_counts
  from (select distinct dataset from hourly) as streams
  cross join calendar
  left join hourly using (dataset, hour_at)
  group by streams.dataset
)
insert into aftershock_curated.defender_stream_catalog as catalog
  (dataset, observation_count, first_at, last_at, hourly_counts)
select dataset, observation_count, date_trunc('minute', first_ts, 'UTC'), date_trunc('minute', last_ts, 'UTC'), hourly_counts
from source_counts
on conflict (dataset) do update
set observation_count = excluded.observation_count, first_at = excluded.first_at, last_at = excluded.last_at,
    hourly_counts = excluded.hourly_counts
where (catalog.observation_count, catalog.first_at, catalog.last_at, catalog.hourly_counts)
    is distinct from (excluded.observation_count, excluded.first_at, excluded.last_at, excluded.hourly_counts);
