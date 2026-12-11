-- Published table-level coverage of the pinned Defender XDR source. No payloads
-- or native identities are necessary to browse the available source tables.
create function aftershock_curated.valid_defender_stream_hours(bins integer[], expected_count integer)
returns boolean
language sql immutable strict
set search_path = pg_catalog
as $$
  select coalesce(cardinality(bins) = 72 and array_ndims(bins) = 1 and array_lower(bins, 1) = 1 and (
    select bool_and(bin is not null and bin >= 0) and sum(bin) = expected_count
    from unnest(bins) as counts(bin)
  ), false);
$$;
revoke all on function aftershock_curated.valid_defender_stream_hours(integer[],integer)
  from public, anon, authenticated, service_role, aftershock_curated_writer, aftershock_vercel_reader;

create table aftershock_curated.defender_stream_catalog (
  dataset text primary key,
  observation_count integer not null,
  first_at timestamptz(3),
  last_at timestamptz(3),
  -- Hour 1 is 2026-12-05 00:00 UTC, including zero-count hours.
  hourly_counts integer[] not null,
  constraint defender_stream_known_dataset check (
    dataset in (
      'aadsignineventsbeta', 'aadspnsignineventsbeta', 'behaviorentities', 'behaviorinfo',
      'cloudappevents', 'deviceevents', 'devicefilecertificateinfo', 'devicefileevents',
      'deviceimageloadevents', 'deviceinfo', 'devicelogonevents', 'devicenetworkevents',
      'devicenetworkinfo', 'deviceprocessevents', 'deviceregistryevents', 'devicetvminfogathering',
      'devicetvmsecureconfigurationassessment', 'emailattachmentinfo', 'emailevents', 'emailurlinfo',
      'entraidsigninevents', 'entraidspnsigninevents', 'graphapiauditevents', 'identityaccountinfo',
      'identitydirectoryevents', 'identityinfo', 'identitylogonevents', 'identityqueryevents'
    )
  ),
  constraint defender_stream_coverage_bounds check (
    (observation_count = 0 and first_at is null and last_at is null)
    or (
      observation_count > 0 and first_at is not null and last_at is not null
      and first_at >= timestamptz '2026-12-05 00:00:00+00'
      and last_at < timestamptz '2026-12-08 00:00:00+00'
      and first_at <= last_at
      and first_at = date_trunc('minute', first_at, 'UTC')
      and last_at = date_trunc('minute', last_at, 'UTC')
    )
  ),
  constraint defender_stream_hourly_coverage check (
    aftershock_curated.valid_defender_stream_hours(hourly_counts, observation_count)
  )
);

alter table aftershock_curated.defender_stream_catalog enable row level security;
alter table aftershock_curated.defender_stream_catalog force row level security;
revoke all on aftershock_curated.defender_stream_catalog
  from public, anon, authenticated, service_role, aftershock_curated_writer, aftershock_vercel_reader;
grant select on aftershock_curated.defender_stream_catalog to aftershock_vercel_reader;
create policy curated_defender_stream_reader on aftershock_curated.defender_stream_catalog
  for select to aftershock_vercel_reader using (true);
