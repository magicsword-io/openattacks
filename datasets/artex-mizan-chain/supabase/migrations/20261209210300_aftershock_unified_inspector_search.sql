-- Extend the main search from existing approved projections, not raw sources.
-- The incident process slice remains authoritative within its original window.
-- Reuse precisely the same supplemental rows for paging and weighted facets.
create view aftershock_curated.search_defender_profiles
with (security_invoker = true) as
select id as event_id, observed_at, 'azure'::text as source, 'defender-device-network-info'::text as dataset,
       host, ''::text as process, 'network-inventory'::text as event_type, ''::text as event_code,
       'network_inventory'::text as event_action,
       case when host in ('lnx01','egress01','k8s01','k8s02') then 'linux' else 'windows' end as platform,
       '[]'::jsonb as catalog_matches, ''::text as command_evidence
from aftershock_curated.device_network_inventory
union all
select id as event_id, observed_at, 'azure'::text as source, 'defender-device-process'::text as dataset,
       host, coalesce(process_name, '') as process,
       case action when 'process_created' then 'process-start' else 'process-observation' end as event_type,
       ''::text as event_code,
       case action when 'process_created' then 'process_start' else 'process_observation' end as event_action,
       case when host in ('lnx01','egress01','k8s01','k8s02') then 'linux' else 'windows' end as platform,
       '[]'::jsonb as catalog_matches,
       case when action = 'process_created' and command_captured then 'recorded' else '' end as command_evidence
from aftershock_curated.defender_process_observations
where observed_at < timestamptz '2026-12-06 18:42:00+00'
   or observed_at >= timestamptz '2026-12-07 00:06:00+00';

create view aftershock_curated.search_observations
with (security_invoker = true) as
select event_id, observed_at, source, dataset, host, process, event_type, event_code,
       event_action, platform, catalog_matches, command_evidence
from aftershock_curated.observations
union all
select event_id, observed_at, source, dataset, host, process, event_type, event_code,
       event_action, platform, catalog_matches, command_evidence
from aftershock_curated.search_defender_profiles;

create view aftershock_curated.search_observation_counts
with (security_invoker = true) as
select observed_at, source, dataset, host, process, event_type, event_code, event_action, catalog_matches, weight
from aftershock_curated.observation_counts
union all
select observed_at, source, dataset, host, process, event_type, event_code, event_action,
       catalog_matches, count(*) as weight
from aftershock_curated.search_defender_profiles
group by observed_at, source, dataset, host, process, event_type, event_code, event_action, catalog_matches;

revoke all on aftershock_curated.search_defender_profiles, aftershock_curated.search_observations,
       aftershock_curated.search_observation_counts
from public, anon, authenticated, service_role, aftershock_curated_writer;
grant select on aftershock_curated.search_defender_profiles, aftershock_curated.search_observations,
       aftershock_curated.search_observation_counts
to aftershock_vercel_reader;
