-- The worksite lives in Locations: the company's default location is where
-- people clock in.
--
-- companies.default_location_id names it. Its pin and radius are copied onto
-- companies.latitude / longitude / geofence_radius_m, which the clock-in
-- functions already check, so nothing about punching changes.
--
--   * The first location a company adds becomes its default.
--   * An admin picks another with set_default_location().
--   * Moving the default location's pin or radius moves the worksite.
--   * Deleting the default makes the next location the default (one with a
--     pin first). With none left, the last worksite stays as it was.
--   * The Worksite page (set_company_location) also moves the default
--     location's pin, so the two never disagree.
--
-- Existing companies: a location sitting on the current worksite becomes the
-- default; a company with a worksite but no such location gets one named
-- "Main worksite"; a company with locations and no worksite takes its oldest
-- pinned location.
--
-- Run after 20261223120000_edit_answered_requests.sql.
-- Re-runnable; applied by hand in Studio.

begin;

alter table public.companies
  add column if not exists default_location_id uuid
    references public.locations(id) on delete set null;

-- Copy the default location's pin and radius onto the company. A default with
-- no pin yet leaves the worksite as it is.
create or replace function public.sync_company_worksite(_company uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  l public.locations;
begin
  select loc.* into l
    from public.companies c
    join public.locations loc on loc.id = c.default_location_id
   where c.id = _company;
  if not found or l.latitude is null or l.longitude is null then return; end if;
  update public.companies
     set latitude = l.latitude,
         longitude = l.longitude,
         geofence_radius_m = coalesce(l.geofence_radius_m, geofence_radius_m, 200)
   where id = _company
     and (latitude is distinct from l.latitude
          or longitude is distinct from l.longitude
          or geofence_radius_m is distinct from coalesce(l.geofence_radius_m, geofence_radius_m, 200));
end; $$;

revoke all on function public.sync_company_worksite(uuid) from public, anon, authenticated;

-- The company's next default after its default is deleted: active first, a
-- pinned one first, then the oldest.
create or replace function public.pick_default_location(_company uuid)
returns uuid
language sql stable security definer set search_path = public
as $$
  select l.id from public.locations l
   where l.company_id = _company
   order by l.is_active desc, (l.latitude is not null and l.longitude is not null) desc, l.created_at, l.id
   limit 1;
$$;

revoke all on function public.pick_default_location(uuid) from public, anon, authenticated;

create or replace function public.locations_keep_worksite()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  cur uuid;
begin
  if tg_op = 'DELETE' then
    -- The foreign key has already cleared default_location_id if this was it.
    select default_location_id into cur from public.companies where id = old.company_id;
    if cur is null then
      update public.companies
         set default_location_id = public.pick_default_location(old.company_id)
       where id = old.company_id;
      perform public.sync_company_worksite(old.company_id);
    end if;
    return old;
  end if;

  select default_location_id into cur from public.companies where id = new.company_id;
  if cur is null then
    -- The first location (or the first since the default went) is the default.
    update public.companies set default_location_id = new.id where id = new.company_id;
    cur := new.id;
  end if;
  if cur = new.id then
    perform public.sync_company_worksite(new.company_id);
  end if;
  return new;
end; $$;

drop trigger if exists locations_keep_worksite on public.locations;
create trigger locations_keep_worksite
  after insert or update or delete on public.locations
  for each row execute function public.locations_keep_worksite();

-- An admin picks which location is the worksite.
create or replace function public.set_default_location(_location uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  cid uuid;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  select company_id into cid from public.locations where id = _location;
  if cid is null then raise exception 'location not found'; end if;
  if not (public.has_role(uid, 'company_admin'::app_role, cid)
          or public.has_role(uid, 'super_admin'::app_role)) then
    raise exception 'Only an admin can choose the default location.';
  end if;
  update public.companies set default_location_id = _location where id = cid;
  perform public.sync_company_worksite(cid);
end; $$;

revoke all on function public.set_default_location(uuid) from public, anon;
grant execute on function public.set_default_location(uuid) to authenticated;

-- The Worksite page: same as before, and the default location's pin follows.
create or replace function public.set_company_location(_lat double precision, _lng double precision, _radius integer)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  cid uuid;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  cid := public.current_company_id();
  if cid is null then raise exception 'no company'; end if;
  if not (public.has_role(uid, 'company_admin'::app_role, cid)
          or public.has_role(uid, 'super_admin'::app_role)) then
    raise exception 'not authorized';
  end if;
  if _radius is null or _radius < 25 or _radius > 5000 then
    raise exception 'radius must be between 25 and 5000 meters';
  end if;
  update public.companies
     set latitude = _lat, longitude = _lng, geofence_radius_m = _radius
   where id = cid;
  update public.locations l
     set latitude = _lat, longitude = _lng, geofence_radius_m = _radius
    from public.companies c
   where c.id = cid and l.id = c.default_location_id;
end;
$$;

-- -------------------------------------------------------------- backfill ----

-- 1. A location already on the worksite (within 25 m) becomes the default.
update public.companies c
   set default_location_id = (
     select l.id from public.locations l
      where l.company_id = c.id
        and l.latitude is not null and l.longitude is not null
        and public.haversine_m(c.latitude, c.longitude, l.latitude, l.longitude) <= 25
      order by l.is_active desc, l.created_at, l.id
      limit 1)
 where c.default_location_id is null
   and c.latitude is not null and c.longitude is not null;

-- 2. A worksite with no location on it gets one; the trigger makes it the default.
insert into public.locations (company_id, name, latitude, longitude, geofence_radius_m)
select c.id, 'Main worksite', c.latitude, c.longitude, coalesce(c.geofence_radius_m, 200)
  from public.companies c
 where c.default_location_id is null
   and c.latitude is not null and c.longitude is not null;

-- 3. Locations but no worksite: the oldest pinned (or oldest) one is the default.
update public.companies c
   set default_location_id = public.pick_default_location(c.id)
 where c.default_location_id is null
   and exists (select 1 from public.locations l where l.company_id = c.id);

select public.sync_company_worksite(c.id) from public.companies c where c.default_location_id is not null;

commit;

notify pgrst, 'reload schema';
