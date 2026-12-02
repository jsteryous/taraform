-- OpenStreetMap fallback for addresses the Census geocoder can't place (2026-12-02).
--
-- Why: Census has no record of whole newer streets. On 2026-11-23 every address on Park West
-- Blvd and Park Commerce Rd in 29611 came back empty from it, spelled any way, while
-- OpenStreetMap's Nominatim placed them at the building. Those companies sat off the map.
--
-- Why here and not in the geocode-run Edge Function: Nominatim answers every request from
-- the Edge Function's servers with 403 (tried 2026-12-02, version 3 of the function, all 6
-- rows `nominatim 403`), but answers requests made from this database through pg_net.
-- Photon, the other free OSM geocoder, was tried as well and only placed 2 of 6 at the
-- building, so it isn't a substitute.
--
-- How: Census still runs first (the Edge Function) and marks a miss 'not_found'. Once a
-- minute geocode_osm_tick() then
--   1. collects the answer to the one Nominatim request in flight, if it has arrived, and
--      records a house/building-level hit (place_rank >= 30) as 'found';
--   2. sends the next request: one 'not_found' company never asked about at its current
--      address, with any suite/unit taken off (a bare "A14" after "Blvd" made Nominatim
--      miss a building it knew).
-- One request a minute, one in flight at a time, with an identifying User-Agent: well inside
-- Nominatim's usage policy (at most one a second). Results may be stored (ODbL); the map's
-- OpenFreeMap tiles already credit OpenStreetMap.
--
-- geo_osm_* are server-owned like the other geo_* columns: the guard trigger resets them
-- when the address changes and puts them back on any other client write. Nothing here
-- touches updated_at (see the 20261120 migration and CLAUDE.md).

begin;

alter table public.property_crm_contacts
  add column geo_osm_req    bigint,                         -- pg_net request id in flight
  add column geo_osm_at     timestamptz,                    -- when OSM was asked about this address
  add column geo_osm_failed boolean not null default false; -- that ask got no answer (retry later)

create index property_crm_contacts_geo_osm_idx
  on public.property_crm_contacts (id) where geo_status = 'not_found';

create or replace function public.contact_geo_guard()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  -- geocode_record() and geocode_osm_tick() set this for their own UPDATEs only.
  if current_setting('taraform.geocoding', true) = 'on' then
    return new;
  end if;

  new.address := nullif(btrim(new.address), '');

  if tg_op = 'INSERT' or new.address is distinct from old.address then
    new.geo_lat := null; new.geo_lng := null; new.geo_matched := null; new.geo_at := null;
    new.geo_status := case when new.address is null then null else 'pending' end;
    new.geo_osm_req := null; new.geo_osm_at := null; new.geo_osm_failed := false;
  else
    new.geo_lat := old.geo_lat; new.geo_lng := old.geo_lng; new.geo_matched := old.geo_matched;
    new.geo_at := old.geo_at; new.geo_status := old.geo_status;
    new.geo_osm_req := old.geo_osm_req; new.geo_osm_at := old.geo_osm_at; new.geo_osm_failed := old.geo_osm_failed;
  end if;
  return new;
end;
$$;

-- "1065 Park W Blvd A14, Greenville, SC" -> "1065 Park W Blvd, Greenville, SC". Mirrors
-- withoutUnit() in supabase/functions/geocode-run. Highway/route types are left out of the
-- bare-number rule: in "Hwy 25" the number is the road.
create function public.address_without_unit(p_address text)
returns text
language plpgsql immutable set search_path to ''
as $$
declare
  v_street text := split_part(p_address, ',', 1);
  v_rest   text := substr(p_address, length(split_part(p_address, ',', 1)) + 1);
begin
  v_street := regexp_replace(v_street, '\s+(suite|ste|unit|apt|bldg|building|fl|floor|rm|room)\.?\s*#?\s*[[:alnum:]_-]+\s*$', '', 'i');
  v_street := regexp_replace(v_street, '\s*#\s*[[:alnum:]_-]+\s*$', '');
  v_street := regexp_replace(v_street,
    '(\m(st|street|rd|road|ave|avenue|blvd|boulevard|dr|drive|ln|lane|pkwy|parkway|ct|court|pl|place|cir|circle|way|ter|terrace|trl|trail|pike|sq|square|xing|crossing|ctr|center)\.?)\s+[a-z]?\d+[a-z]?(-[[:alnum:]_]+)?\s*$',
    '\1', 'i');
  return btrim(v_street) || v_rest;
end;
$$;

create function public.geocode_osm_tick()
returns text
language plpgsql security definer set search_path to ''
as $$
declare
  r     record;
  v_res record;
  v_hit jsonb;
  v_req bigint;
begin
  perform set_config('taraform.geocoding', 'on', true);

  -- 1. Collect the request in flight.
  for r in select c.id, c.geo_osm_req, c.geo_osm_at from public.property_crm_contacts c
           where c.geo_osm_req is not null loop
    select h.status_code, h.content into v_res from net._http_response h where h.id = r.geo_osm_req;
    if not found then
      -- pg_net drops responses after a few hours; a request that old is lost. Try again later.
      if r.geo_osm_at < now() - interval '15 minutes' then
        update public.property_crm_contacts set geo_osm_req = null, geo_osm_failed = true where id = r.id;
      end if;
      continue;
    end if;
    v_hit := null;
    if v_res.status_code = 200 then
      begin
        v_hit := (v_res.content::jsonb) -> 0;
      exception when others then
        v_hit := null;
      end;
      if v_hit is not null and coalesce((v_hit ->> 'place_rank')::int, 0) >= 30 then
        update public.property_crm_contacts
           set geo_lat = (v_hit ->> 'lat')::double precision,
               geo_lng = (v_hit ->> 'lon')::double precision,
               geo_matched = v_hit ->> 'display_name',
               geo_status = 'found', geo_at = now(),
               geo_osm_req = null, geo_osm_failed = false
         where id = r.id and geo_status = 'not_found';
      else
        -- A definite "no building by that address": stays not_found, not asked again.
        update public.property_crm_contacts set geo_osm_req = null, geo_osm_failed = false where id = r.id;
      end if;
    else
      update public.property_crm_contacts set geo_osm_req = null, geo_osm_failed = true where id = r.id;
    end if;
  end loop;

  -- 2. Send the next one, if none is in flight.
  if exists (select 1 from public.property_crm_contacts where geo_osm_req is not null) then
    perform set_config('taraform.geocoding', 'off', true);
    return 'waiting';
  end if;
  select c.id, c.address into r
    from public.property_crm_contacts c
   where c.geo_status = 'not_found' and c.address is not null
     and (c.geo_osm_at is null or (c.geo_osm_failed and c.geo_osm_at < now() - interval '6 hours'))
   order by c.geo_osm_at nulls first, c.id
   limit 1;
  if not found then
    perform set_config('taraform.geocoding', 'off', true);
    return 'idle';
  end if;
  v_req := net.http_get(
    url     := 'https://nominatim.openstreetmap.org/search',
    params  := jsonb_build_object('format', 'jsonv2', 'countrycodes', 'us', 'limit', '1',
                                  'q', public.address_without_unit(r.address)),
    headers := jsonb_build_object('User-Agent', 'taraform-geocode/1.0 (+https://taraform.org)'),
    timeout_milliseconds := 20000
  );
  update public.property_crm_contacts
     set geo_osm_req = v_req, geo_osm_at = now(), geo_osm_failed = false
   where id = r.id;
  perform set_config('taraform.geocoding', 'off', true);
  return 'sent';
end;
$$;

-- service_role / cron only: it writes any workspace's pins.
revoke all on function public.geocode_osm_tick() from public, anon, authenticated;
grant execute on function public.geocode_osm_tick() to service_role;
revoke all on function public.address_without_unit(text) from public, anon, authenticated;

select cron.schedule('geocode-osm', '* * * * *', 'select public.geocode_osm_tick()');

commit;
