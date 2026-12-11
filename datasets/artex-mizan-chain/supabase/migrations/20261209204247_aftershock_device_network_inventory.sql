-- A separate safe inventory projection. Keep outside the Supabase Data API.
-- JSONB arrays have bounded, typed profiles and never store network locators.
create function aftershock_curated.valid_inventory_profiles(profiles jsonb, profile_kind text)
returns boolean
language sql immutable strict
set search_path = pg_catalog
as $$
  select case
    when jsonb_typeof(profiles) <> 'array' then false
    when jsonb_array_length(profiles) > 64 then false
    else (
      select coalesce(bool_and(valid and hits between 1 and 64), true)
        and coalesce(sum(hits), 0) <= 64
        and count(distinct case when jsonb_typeof(entry) = 'object' then entry - 'count' end) = count(*)
      from (
        select entry,
          case when jsonb_typeof(entry->'count') = 'number' and entry->>'count' ~ '^[1-9][0-9]?$'
               then (entry->>'count')::integer else 0 end as hits,
          coalesce(case
            when jsonb_typeof(entry) <> 'object' then false
            when profile_kind = 'address' then
              entry ?& array['family','scope','prefix','count']
              and entry - array['family','scope','prefix','count'] = '{}'::jsonb
              and entry->>'family' in ('ipv4','ipv6')
              and entry->>'scope' in ('private','link-local','public','loopback','other')
              and case when jsonb_typeof(entry->'prefix') = 'null' then true
                   when jsonb_typeof(entry->'prefix') = 'number' and entry->>'prefix' ~ '^(0|[1-9][0-9]{0,2})$'
                   then (entry->>'prefix')::integer between 0 and case entry->>'family' when 'ipv4' then 32 else 128 end
                   else false end
            when profile_kind = 'network' then
              entry ?& array['category','internet','count']
              and entry - array['category','internet','count'] = '{}'::jsonb
              and entry->>'category' in ('domain','private','public','other')
              and jsonb_typeof(entry->'internet') in ('boolean','null')
            else false end, false) as valid
        from jsonb_array_elements(profiles) as item(entry)
      ) as checked
    ) end;
$$;
revoke all on function aftershock_curated.valid_inventory_profiles(jsonb,text)
  from public, anon, authenticated, service_role, aftershock_curated_writer, aftershock_vercel_reader;

-- Used by the operator refresh only. Defender stringifies these arrays in
-- Advanced Hunting and exposes native JSON arrays in some export formats.
create function aftershock_curated.read_inventory_array(input jsonb)
returns jsonb
language sql immutable strict
set search_path = pg_catalog
as $$
  select case when jsonb_typeof(candidate) = 'array' then
    case when jsonb_array_length(candidate) <= 64 then candidate end
  end
  from (
    select case when jsonb_typeof(input) = 'array' and octet_length(input::text) <= 32768 then input
      when jsonb_typeof(input) = 'string' and octet_length(input #>> '{}') <= 32768
        and pg_input_is_valid(input #>> '{}', 'jsonb') then (input #>> '{}')::jsonb
    end as candidate
  ) as parsed;
$$;
revoke all on function aftershock_curated.read_inventory_array(jsonb)
  from public, anon, authenticated, service_role, aftershock_curated_writer, aftershock_vercel_reader;

-- Only syntactically valid host addresses advance to numeric counts or scopes.
create function aftershock_curated.read_inventory_address(input text)
returns inet
language sql immutable strict
set search_path = pg_catalog
as $$
  select case when btrim(input) ~ '^([0-9]{1,3}[.]){3}[0-9]{1,3}$'
      or (btrim(input) ~ '^[0-9A-Fa-f:.]{2,45}$' and strpos(btrim(input), ':') > 0) then
    case when pg_input_is_valid(btrim(input), 'inet') then btrim(input)::inet end
  end;
$$;
revoke all on function aftershock_curated.read_inventory_address(text)
  from public, anon, authenticated, service_role, aftershock_curated_writer, aftershock_vercel_reader;

create function aftershock_curated.read_inventory_utc(input text)
returns timestamptz
language sql stable strict
set search_path = pg_catalog
as $$
  select case when input ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}([.][0-9]{1,9})?(Z|[+]00:00)$'
      and pg_input_is_valid(input, 'timestamp with time zone') then input::timestamptz end;
$$;
revoke all on function aftershock_curated.read_inventory_utc(text)
  from public, anon, authenticated, service_role, aftershock_curated_writer, aftershock_vercel_reader;

create table aftershock_curated.device_network_inventory (
  id text primary key constraint device_network_inventory_id check (id ~ '^[a-f0-9]{64}$'),
  observed_at timestamptz(3) not null,
  host text not null,
  adapter_type text,
  adapter_status text,
  tunnel_type text,
  adapter_vendor text,
  ipv4_dhcp boolean,
  ipv6_dhcp boolean,
  address_profiles jsonb,
  dns_count smallint,
  gateway_count smallint,
  networks jsonb,
  constraint device_network_inventory_minute check (
    observed_at >= timestamptz '2026-12-05 00:00:00+00' and observed_at < timestamptz '2026-12-08 00:00:00+00'
    and date_trunc('minute', observed_at, 'UTC') = observed_at
  ),
  constraint device_network_inventory_host check (
    host in ('ca01','dc01','fs01','web01','ws01','ws02','ws03','ws04','ws05','ws06','ws07','lnx01','egress01','k8s01','k8s02')
  ),
  constraint device_network_inventory_adapter check (
    adapter_type in ('ethernet','unknown','other') and adapter_status in ('up','down','unknown','other')
    and tunnel_type in ('none','other') and adapter_vendor in ('microsoft','intel','realtek','vmware','hyper-v','other')
  ),
  constraint device_network_inventory_dhcp check (ipv4_dhcp is not false and ipv6_dhcp is not false),
  constraint device_network_inventory_counts check (dns_count between 0 and 64 and gateway_count between 0 and 64),
  constraint device_network_inventory_profiles check (
    aftershock_curated.valid_inventory_profiles(address_profiles, 'address') is not false
    and aftershock_curated.valid_inventory_profiles(networks, 'network') is not false
  )
);
create index device_network_inventory_time_idx on aftershock_curated.device_network_inventory (observed_at desc, id desc);

alter table aftershock_curated.device_network_inventory enable row level security;
alter table aftershock_curated.device_network_inventory force row level security;
revoke all on aftershock_curated.device_network_inventory
  from public, anon, authenticated, service_role, aftershock_curated_writer, aftershock_vercel_reader;
grant select on aftershock_curated.device_network_inventory to aftershock_vercel_reader;
create policy curated_device_network_inventory_reader on aftershock_curated.device_network_inventory
  for select to aftershock_vercel_reader using (true);
