-- Preserve exact facets without scanning every observation for every search.
-- Group only published dimensions, including minute and catalog metadata.
create materialized view aftershock_curated.observation_counts as
select observed_at, source, dataset, host, process, event_type, event_code, event_action,
       catalog_matches, count(*) as weight
from aftershock_curated.observations
group by observed_at, source, dataset, host, process, event_type, event_code, event_action, catalog_matches;
revoke all on aftershock_curated.observation_counts from public, anon, authenticated, service_role, aftershock_curated_writer;
grant select on aftershock_curated.observation_counts to aftershock_vercel_reader;

create index observations_code_time_idx on aftershock_curated.observations
  ((lower(coalesce(event_code, ''))), observed_at desc, event_id desc);
analyze aftershock_curated.observations;
analyze aftershock_curated.observation_counts;
