-- Count how accurate the location is before calling someone out of range.
--
-- An office computer has no GPS. Its browser guesses where it is from the
-- internet connection or nearby Wi-Fi, and says how far off that guess may be
-- (the accuracy, often 500 m to a few km). The worksite check only looked at the
-- guessed point, so people sitting at their desk were told "You are 1800 meters
-- from the worksite", and it broke whenever the provider's guess moved.
--
-- Now the check asks whether the accuracy circle reaches the worksite: the
-- distance minus the accuracy has to be inside the radius. The accuracy counted
-- is capped at 3 km, so a guess that puts the computer in another town is still
-- refused. Phones with GPS report 5-30 m, so nothing changes for them. The real
-- distance and accuracy are still saved on the punch for the admins.
--
-- Same rule in clock_punch, break_punch and switch_location; the app shows it
-- the same way (timeclock.tsx). Run after 20270106120000_punch_only_what_was_pressed.sql.
-- Re-runnable; applied by hand in Studio.

begin;

-- How far outside the worksite someone may be, giving them the benefit of how
-- uncertain their location is.
create or replace function public.fence_gap_m(_dist double precision, _accuracy double precision)
returns double precision
language sql immutable
set search_path = public
as $$
  select greatest(0, _dist - least(greatest(coalesce(_accuracy, 0), 0), 3000));
$$;

create or replace function public.clock_punch(
  _lat double precision,
  _lng double precision,
  _accuracy double precision default null,
  _kind text default null
)
returns public.time_punches
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  cid uuid;
  c record;
  s jsonb;
  require_geo boolean;
  fence_on boolean;
  has_gps boolean := _lat is not null and _lng is not null;
  last_kind text;
  last_at timestamptz;
  next_kind text;
  dist double precision;
  who text;
  grace_since timestamptz;
  days_left int;
  too_early text;
  row public.time_punches;
begin
  if uid is null then raise exception 'not authenticated'; end if;

  cid := public.current_company_id();
  if cid is null then raise exception 'you must be a member of a company'; end if;

  select latitude, longitude, geofence_radius_m
    into c
  from public.companies where id = cid;
  s := public.member_rules(uid, cid);
  require_geo := coalesce((s->>'require_geofence')::boolean, true);
  fence_on := require_geo and c.latitude is not null and c.longitude is not null;

  if has_gps and c.latitude is not null and c.longitude is not null then
    dist := public.haversine_m(c.latitude, c.longitude, _lat, _lng);
    if require_geo and public.fence_gap_m(dist, _accuracy) > coalesce(c.geofence_radius_m, 200) then
      raise exception 'You are % meters from the worksite (allowed: %m). Move closer to clock in/out.',
        round(dist)::int, c.geofence_radius_m;
    end if;
  else
    dist := null;
  end if;

  -- One punch at a time per person, so two requests can't both read the same
  -- last punch.
  perform pg_advisory_xact_lock(hashtext('punch:' || uid::text));

  select kind, created_at into last_kind, last_at from public.time_punches
    where user_id = uid and company_id = cid and at <= now()
    order by at desc, created_at desc, id desc
    limit 1;

  -- on the clock unless there is no punch yet, or the last one was 'out'
  next_kind := case
                 when last_kind is null or last_kind = 'out' then 'in'
                 else 'out'
               end;

  if _kind is not null then
    if _kind not in ('in', 'out') then
      raise exception 'Unknown punch: %', _kind;
    end if;
    if _kind <> next_kind then
      raise exception '%', case when _kind = 'in'
        then 'You are already clocked in.'
        else 'You are already clocked out.' end;
    end if;
  elsif last_at is not null and last_at > now() - interval '1 minute'
        and last_kind in ('in', 'out') then
    -- An older app build that doesn't say what was pressed: treat a second
    -- in/out right after the last one as a double tap, not a new punch.
    raise exception '%', case when last_kind = 'in'
      then 'You are already clocked in.'
      else 'You are already clocked out.' end;
  end if;

  if next_kind = 'in' then
    -- A team that requires GPS gets no grace period.
    if not has_gps and coalesce((s->>'require_gps')::boolean, false) then
      raise exception 'Your team needs your GPS location to clock in. Turn on location and try again.';
    end if;
    too_early := public.early_clock_in_error(uid, cid, s);
    if too_early is not null then raise exception '%', too_early; end if;
  end if;

  -- The grace period belongs to the person, not the company: it is about
  -- whether their phone lets the app read location at all.
  if has_gps then
    -- Location works: whatever grace period was running is over.
    delete from public.gps_off_grace where user_id = uid;
  elsif fence_on and next_kind = 'in' then
    select since into grace_since from public.gps_off_grace where user_id = uid;
    if grace_since is null then
      grace_since := now();
      insert into public.gps_off_grace (user_id, company_id, since)
      values (uid, cid, grace_since)
      on conflict (user_id) do update set since = excluded.since, company_id = excluded.company_id;
    elsif now() >= grace_since + interval '7 days' then
      raise exception 'GPS_GRACE_EXPIRED: You will not be able to clock in until you authorize the proper location settings on your phone or tablet.';
    end if;
  end if;

  insert into public.time_punches (user_id, company_id, kind, latitude, longitude, accuracy_m, distance_m, within_geofence)
  values (uid, cid, next_kind, _lat, _lng, _accuracy, dist, has_gps)
  returning * into row;

  if row.kind = 'in' then
    perform public.notify_late_clock_in(uid, cid, public.punch_late_minutes(uid, cid, row.at));
  end if;

  -- No location while the company has a geofence: tell the admins.
  if not has_gps and fence_on then
    select coalesce(nullif(trim(full_name), ''), 'An employee') into who
      from public.profiles where id = uid;

    select since into grace_since from public.gps_off_grace where user_id = uid;
    days_left := case
                   when grace_since is null then null
                   else greatest(0, ceil(extract(epoch from (grace_since + interval '7 days' - now())) / 86400)::int)
                 end;

    insert into public.notifications (user_id, type, title, body, link)
    select distinct ur.user_id, 'punch_without_gps',
           case when next_kind = 'in' then 'Clock-in without GPS' else 'Clock-out without GPS' end,
           who || ' clocked ' || next_kind || ' with their GPS location turned off.'
             || case
                  when days_left is null then ''
                  else ' They have ' || days_left || ' day' || case when days_left = 1 then '' else 's' end
                       || ' left to turn it on before clock-in is blocked.'
                end,
           '/timecards'
      from public.user_roles ur
      join public.company_memberships m on m.user_id = ur.user_id and m.company_id = ur.company_id and m.status = 'active'
     where ur.company_id = cid
       and ur.role = 'company_admin'::public.app_role
       and ur.user_id <> uid
       and public.wants_notification(ur.user_id, 'punch_without_gps');
  end if;

  return row;
end;
$function$;

create or replace function public.break_punch(_lat double precision, _lng double precision, _accuracy double precision default null, _minutes integer default null)
returns public.time_punches
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  uid uuid := auth.uid();
  cid uuid;
  c record;
  s jsonb;
  require_geo boolean;
  has_gps boolean := _lat is not null and _lng is not null;
  allow10 boolean; allow30 boolean; allow60 boolean;
  last_kind text;
  last_break_minutes int;
  next_kind text;
  dist double precision;
  row public.time_punches;
  bmin int;
begin
  if uid is null then raise exception 'not authenticated'; end if;

  cid := public.current_company_id();
  if cid is null then raise exception 'you must be a member of a company'; end if;

  select latitude, longitude, geofence_radius_m into c from public.companies where id = cid;
  s := public.member_rules(uid, cid);
  require_geo := coalesce((s->>'require_geofence')::boolean, true);
  allow10 := coalesce((s->>'allow_break_10')::boolean, true);
  allow30 := coalesce((s->>'allow_break_30')::boolean, true);
  allow60 := coalesce((s->>'allow_break_60')::boolean, true);

  if has_gps and c.latitude is not null and c.longitude is not null then
    dist := public.haversine_m(c.latitude, c.longitude, _lat, _lng);
    if require_geo and public.fence_gap_m(dist, _accuracy) > coalesce(c.geofence_radius_m, 200) then
      raise exception 'You are % meters from the worksite (allowed: %m).',
        round(dist)::int, c.geofence_radius_m;
    end if;
  end if;

  select kind, break_minutes into last_kind, last_break_minutes
    from public.time_punches
    where user_id = uid and company_id = cid and at <= now()
    order by at desc, created_at desc, id desc
    limit 1;

  if last_kind is null or last_kind = 'out' then
    raise exception 'You need to clock in before starting a break.';
  end if;

  next_kind := case when last_kind = 'break_start' then 'break_end' else 'break_start' end;

  if next_kind = 'break_start' then
    if _minutes is null or _minutes not in (10, 30, 60) then
      raise exception 'Pick a break length: 10, 30, or 60 minutes.';
    end if;
    if (_minutes = 10 and not allow10)
       or (_minutes = 30 and not allow30)
       or (_minutes = 60 and not allow60) then
      raise exception 'That break length is disabled by your company''s App rules.';
    end if;
    bmin := _minutes;
  else
    bmin := last_break_minutes;
  end if;

  insert into public.time_punches (user_id, company_id, kind, latitude, longitude, accuracy_m, distance_m, within_geofence, break_minutes)
  values (uid, cid, next_kind, _lat, _lng, _accuracy, dist, has_gps, bmin)
  returning * into row;
  return row;
end;
$function$;

create or replace function public.switch_location(
  _location uuid,
  _lat double precision,
  _lng double precision,
  _accuracy double precision default null
)
returns public.location_moves
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  cid uuid;
  c record;
  require_geo boolean;
  dist double precision;
  last_kind text;
  row public.location_moves;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if _lat is null or _lng is null then raise exception 'location required'; end if;

  cid := public.current_company_id();
  if cid is null then raise exception 'you must be a member of a company'; end if;

  if not exists (select 1 from public.locations where id = _location and company_id = cid) then
    raise exception 'that location is not in this company';
  end if;
  if exists (select 1 from public.employee_locations where employee_id = uid and company_id = cid)
     and not exists (select 1 from public.employee_locations
                      where employee_id = uid and location_id = _location) then
    raise exception 'you are not set up to work at that location';
  end if;

  -- The same distance rule as clock_punch.
  select latitude, longitude, geofence_radius_m into c
    from public.companies where id = cid;
  require_geo := coalesce((public.member_rules(uid, cid)->>'require_geofence')::boolean, true);
  if c.latitude is not null and c.longitude is not null then
    dist := public.haversine_m(c.latitude, c.longitude, _lat, _lng);
    if require_geo and public.fence_gap_m(dist, _accuracy) > coalesce(c.geofence_radius_m, 200) then
      raise exception 'You are % meters from the worksite (allowed: %m). Move closer to clock in/out.',
        round(dist)::int, c.geofence_radius_m;
    end if;
  end if;

  select kind into last_kind from public.time_punches
   where user_id = uid and company_id = cid and at <= now()
   order by at desc, created_at desc, id desc
   limit 1;
  if last_kind is null or last_kind = 'out' then
    raise exception 'Clock in first.';
  end if;
  if last_kind = 'break_start' then
    raise exception 'End your break before changing location.';
  end if;

  if public.current_work_location(uid, cid) is not distinct from _location then
    raise exception 'You are already at that location.';
  end if;

  insert into public.location_moves (company_id, user_id, location_id)
  values (cid, uid, _location)
  returning * into row;
  return row;
end; $$;

revoke all on function public.clock_punch(double precision, double precision, double precision, text) from public, anon;
grant execute on function public.clock_punch(double precision, double precision, double precision, text) to authenticated;

commit;
