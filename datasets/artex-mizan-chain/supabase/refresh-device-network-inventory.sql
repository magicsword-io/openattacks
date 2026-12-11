-- Run once as the database operator after the pinned Defender import. A single
-- statement refreshes only the curated minute-level projection. Runtime roles
-- never execute this SQL or read the original Defender schema.
with normalized as (
  select date_trunc('minute', ts, 'UTC') as observed_at,
    regexp_replace(lower(doc->>'DeviceName'), '[.]corp[.]mizanchain[.]com$', '') as host,
    case when jsonb_typeof(doc->'NetworkAdapterType') = 'string' then nullif(lower(btrim(doc->>'NetworkAdapterType')), '') end as raw_adapter_type,
    case when jsonb_typeof(doc->'NetworkAdapterStatus') = 'string' then nullif(lower(btrim(doc->>'NetworkAdapterStatus')), '') end as raw_adapter_status,
    case when jsonb_typeof(doc->'TunnelType') = 'string' then nullif(lower(btrim(doc->>'TunnelType')), '') end as raw_tunnel_type,
    case when jsonb_typeof(doc->'NetworkAdapterVendor') = 'string' then nullif(lower(btrim(doc->>'NetworkAdapterVendor')), '') end as raw_adapter_vendor,
    aftershock_curated.read_inventory_address(doc->>'IPv4Dhcp') as dhcp4,
    aftershock_curated.read_inventory_address(doc->>'IPv6Dhcp') as dhcp6,
    aftershock_curated.read_inventory_array(doc->'IPAddresses') as address_input,
    aftershock_curated.read_inventory_array(doc->'DnsAddresses') as dns_input,
    aftershock_curated.read_inventory_array(doc->'DefaultGateways') as gateway_input,
    aftershock_curated.read_inventory_array(doc->'ConnectedNetworks') as network_input
  from defender_xdr.devicenetworkinfo
  where ts >= timestamptz '2026-12-05 00:00:00+00' and ts < timestamptz '2026-12-08 00:00:00+00'
    and doc->>'Type' = 'DeviceNetworkInfo'
    and aftershock_curated.read_inventory_utc(doc->>'Timestamp') = ts
    and aftershock_curated.read_inventory_utc(doc->>'TimeGenerated') = ts
), approved as materialized (
  select * from normalized
  where host in ('ca01','dc01','fs01','web01','ws01','ws02','ws03','ws04','ws05','ws06','ws07','lnx01','egress01','k8s01','k8s02')
), projected as (
  select observed_at, host,
    case when raw_adapter_type in ('ethernet','unknown') then raw_adapter_type
      when raw_adapter_type is not null then 'other' end as adapter_type,
    case when raw_adapter_status in ('up','down','unknown') then raw_adapter_status
      when raw_adapter_status is not null then 'other' end as adapter_status,
    case when raw_tunnel_type = 'none' then 'none'
      when raw_tunnel_type is not null then 'other' end as tunnel_type,
    case when raw_adapter_vendor in ('microsoft','microsoft corporation') then 'microsoft'
      when raw_adapter_vendor in ('intel','intel corporation') then 'intel'
      when raw_adapter_vendor in ('realtek','realtek semiconductor corp.') then 'realtek'
      when raw_adapter_vendor in ('vmware','vmware, inc.') then 'vmware'
      when raw_adapter_vendor in ('hyper-v','microsoft hyper-v') then 'hyper-v'
      when raw_adapter_vendor is not null then 'other' end as adapter_vendor,
    case when family(dhcp4) = 4 and dhcp4 <> inet '0.0.0.0' then true end as ipv4_dhcp,
    case when family(dhcp6) = 6 and dhcp6 <> inet '::' then true end as ipv6_dhcp,
    case when address_input is not null then address_bins.profiles end as address_profiles,
    case when dns_input is not null then dns.count end as dns_count,
    case when gateway_input is not null then gateways.count end as gateway_count,
    case when network_input is not null then network_bins.profiles end as networks
  from approved
  cross join lateral (
    select case when coalesce(bool_and(valid), true)
      then coalesce(jsonb_agg(jsonb_build_object('family', ip_family, 'scope', scope, 'prefix', prefix, 'count', hits)
        order by ip_family, scope, prefix), '[]'::jsonb) end as profiles
    from (
      select ip_family, scope, prefix, count(*) as hits, bool_and(valid) as valid
      from (
        select case family(ip) when 4 then 'ipv4' when 6 then 'ipv6' end as ip_family,
          case lower(btrim(item->>'AddressType'))
            when 'private' then 'private' when 'linklocal' then 'link-local' when 'link-local' then 'link-local'
            when 'loopback' then 'loopback' when 'public' then 'public' else 'other' end as scope,
          prefix, jsonb_typeof(item) = 'object' and jsonb_typeof(item->'IPAddress') = 'string' and ip is not null
            and (item->>'SubnetPrefix' is null or prefix between 0 and case family(ip) when 4 then 32 else 128 end) is true as valid
        from jsonb_array_elements(address_input) as a(item)
        cross join lateral (select aftershock_curated.read_inventory_address(item->>'IPAddress') as ip,
          case when item->>'SubnetPrefix' ~ '^(0|[1-9][0-9]{0,2})$' then (item->>'SubnetPrefix')::integer end as prefix) as fields
      ) as classified
      group by ip_family, scope, prefix
    ) as bins
  ) as address_bins
  cross join lateral (
    select case when coalesce(bool_and(jsonb_typeof(item) = 'string'
      and aftershock_curated.read_inventory_address(item #>> '{}') is not null), true)
      then count(*)::smallint end as count
    from jsonb_array_elements(dns_input) as d(item)
  ) as dns
  cross join lateral (
    select case when coalesce(bool_and(jsonb_typeof(item) = 'string'
      and aftershock_curated.read_inventory_address(item #>> '{}') is not null), true)
      then count(*)::smallint end as count
    from jsonb_array_elements(gateway_input) as g(item)
  ) as gateways
  cross join lateral (
    select case when coalesce(bool_and(valid), true)
      then coalesce(jsonb_agg(jsonb_build_object('category', category, 'internet', internet, 'count', hits)
        order by category, internet), '[]'::jsonb) end as profiles
    from (
      select category, internet, count(*) as hits, bool_and(valid) as valid
      from (
        select case lower(btrim(item->>'Category'))
          when 'domain' then 'domain' when 'domainauthenticated' then 'domain'
          when 'private' then 'private' when 'public' then 'public' else 'other' end as category,
          case when jsonb_typeof(item->'IsConnectedToInternet') = 'boolean'
            then (item->>'IsConnectedToInternet')::boolean end as internet,
          jsonb_typeof(item) = 'object'
            and (jsonb_typeof(item->'Category') = 'string' or jsonb_typeof(item->'IsConnectedToInternet') = 'boolean') is true as valid
        from jsonb_array_elements(network_input) as n(item)
      ) as classified
      group by category, internet
    ) as bins
  ) as network_bins
), keyed as (
  -- Canonical profile values and multiplicity only. Neither raw native IDs nor
  -- raw addresses contribute to a public identifier. Matching safe profiles
  -- use consecutive ordinal IDs without identifying the original raw rows.
  select p.*, jsonb_build_array(to_char(observed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI"Z"'),
    host, adapter_type, adapter_status, tunnel_type, adapter_vendor, ipv4_dhcp, ipv6_dhcp,
    address_profiles, dns_count, gateway_count, networks) as key
  from projected as p
), candidate as materialized (
  select encode(sha256(convert_to(jsonb_build_array('aftershock-defender-network-inventory-v1', key,
      row_number() over (partition by key))::text, 'UTF8')), 'hex') as id,
    observed_at, host, adapter_type, adapter_status, tunnel_type, adapter_vendor, ipv4_dhcp, ipv6_dhcp,
    address_profiles, dns_count, gateway_count, networks
  from keyed
), unpublish_stale as (
  delete from aftershock_curated.device_network_inventory as inventory
  where not exists (select from candidate where candidate.id = inventory.id)
)
insert into aftershock_curated.device_network_inventory
  (id, observed_at, host, adapter_type, adapter_status, tunnel_type, adapter_vendor, ipv4_dhcp, ipv6_dhcp,
    address_profiles, dns_count, gateway_count, networks)
select id, observed_at, host, adapter_type, adapter_status, tunnel_type, adapter_vendor, ipv4_dhcp, ipv6_dhcp,
  address_profiles, dns_count, gateway_count, networks
from candidate
on conflict (id) do nothing;
