-- A clock-out can be set ahead of time, and supervisors' edit rights follow
-- the admin's switches.
--
-- 1. Future clock-out. A manager (or a supervisor allowed to edit the card)
--    may enter the clock-out of a shift that is still going, up to 24 hours
--    ahead: "she leaves at 5". Until then the person is still clocked in.
--
--    20261203120000_no_future_punches.sql refused every future punch because
--    each clock read the person's state from their latest punch by time, so a
--    future "out" made them read as out and every press clocked them in
--    again. Every reader of "the latest punch" below now looks only at
--    punches that have happened (at <= now()), so the clock-out counts when
--    its time comes. Clock-ins and breaks still can't be in the future, and
--    nobody but an admin may set their own clock-out ahead.
--
--    If the person clocks out themselves first, their real clock-out replaces
--    the one set ahead (trg_supersede_future_clock_out).
--
-- 2. A supervisor allowed to edit someone's timecard may also end that
--    person's break early (enforce_break_length exempted admins only).
--
-- 3. "Supervisors can edit the schedule": a new company switch,
--    settings.supervisors_edit_schedule, on unless turned off, like
--    supervisors_edit_timecards. Off, a supervisor sees the schedule but
--    can't change shifts.
--
-- Functions below are copied from their latest definitions with only those
-- changes: clock_punch, break_punch, switch_location, kiosk_state,
-- kiosk_punch (20261128120000_team_rules.sql); break_locked_until,
-- current_work_location, leave_company, enforce_break_length
-- (20261122120000_multi_company_memberships.sql); push_for_break
-- (20260922120000_web_push_notifications.sql); company_presence
-- (20261208120000_dashboard_overnight_shifts.sql); can_schedule and
-- shifts_manage (20261209120000_supervisors_schedule_their_rows.sql).
--
-- Run after 20261210120000_schedule_overtime.sql. Re-runnable; applied by
-- hand in Studio.

begin;

-- ------------------------------------------------ 1. future clock-out ----

create or replace function public.reject_future_punch()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.at is not distinct from old.at then
    return new;
  end if;
  if new.at <= now() + interval '5 minutes' then
    return new;
  end if;
  -- The clock-out of a shift still going, set by whoever runs the timecard.
  -- The manager punch functions have already checked they may edit it.
  if new.kind = 'out'
     and new.at <= now() + interval '24 hours'
     and auth.uid() is not null
     and (auth.uid() is distinct from new.user_id
          or public.is_company_manager(auth.uid(), new.company_id)) then
    return new;
  end if;
  if new.kind = 'out' then
    raise exception 'A clock-out can be set at most 24 hours ahead. Check the date and time.';
  end if;
  raise exception 'A punch can''t be in the future. Check the date and time.';
end; $$;
revoke all on function public.reject_future_punch() from public, anon, authenticated;

drop trigger if exists trg_reject_future_punch on public.time_punches;
create trigger trg_reject_future_punch
before insert or update of at on public.time_punches
for each row execute function public.reject_future_punch();

-- Clocking out for real replaces a clock-out set ahead for the same shift:
-- one with no clock-in between the two.
create or replace function public.supersede_future_clock_out()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if new.kind <> 'out' or new.at > now() + interval '5 minutes' then
    return null;
  end if;
  delete from public.time_punches f
   where f.user_id = new.user_id
     and f.company_id = new.company_id
     and f.kind = 'out'
     and f.id <> new.id
     and f.at > now() + interval '5 minutes'
     and not exists (select 1 from public.time_punches i
                      where i.user_id = new.user_id
                        and i.company_id = new.company_id
                        and i.kind = 'in'
                        and i.at > new.at and i.at < f.at);
  return null;
end; $$;
revoke all on function public.supersede_future_clock_out() from public, anon, authenticated;

drop trigger if exists trg_supersede_future_clock_out on public.time_punches;
create trigger trg_supersede_future_clock_out
after insert on public.time_punches
for each row execute function public.supersede_future_clock_out();

-- Every reader of "the latest punch", now only of punches that have happened.

create or replace function public.clock_punch(_lat double precision, _lng double precision, _accuracy double precision default null)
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
    if require_geo and dist > coalesce(c.geofence_radius_m, 200) then
      raise exception 'You are % meters from the worksite (allowed: %m). Move closer to clock in/out.',
        round(dist)::int, c.geofence_radius_m;
    end if;
  else
    dist := null;
  end if;

  select kind into last_kind from public.time_punches
    where user_id = uid and company_id = cid and at <= now()
    order by at desc, created_at desc, id desc
    limit 1;

  -- on the clock unless there is no punch yet, or the last one was 'out'
  next_kind := case
                 when last_kind is null or last_kind = 'out' then 'in'
                 else 'out'
               end;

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

-- ---------------------------------------------------------- break_punch ----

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
    if require_geo and dist > coalesce(c.geofence_radius_m, 200) then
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

-- ------------------------------------------------------- switch_location ----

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
    if require_geo and dist > coalesce(c.geofence_radius_m, 200) then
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

-- ----------------------------------------------------------- kiosk_state ----

create or replace function public.kiosk_state(_token text, _code text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  r jsonb;
  last_kind text;
  s jsonb;
  uid uuid;
  cid uuid;
  locked timestamptz;
begin
  r := public.kiosk_resolve(_token, _code);
  if not (r->>'ok')::boolean then return r; end if;
  uid := (r->>'user_id')::uuid;
  cid := (r->>'company_id')::uuid;

  s := public.member_rules(uid, cid);
  if not coalesce((s->>'allow_kiosk')::boolean, true) then
    return jsonb_build_object('ok', false, 'message',
      'Your team can''t use the shared clock-in. Clock in from the app on your own phone.');
  end if;

  select kind into last_kind from public.time_punches
   where user_id = uid and company_id = cid and at <= now()
   order by at desc, created_at desc, id desc
   limit 1;

  if not public.is_company_manager(uid, cid) then
    locked := public.break_locked_until(uid, cid);
  end if;

  return jsonb_build_object(
    'ok', true,
    'name', r->>'name',
    'state', case
               when last_kind is null or last_kind = 'out' then 'out'
               when last_kind = 'break_start' then 'on_break'
               else 'in'
             end,
    'break_ends_at', locked,
    'breaks', jsonb_build_object(
      '10', coalesce((s->>'allow_break_10')::boolean, true),
      '30', coalesce((s->>'allow_break_30')::boolean, true),
      '60', coalesce((s->>'allow_break_60')::boolean, true)
    )
  );
end; $$;

-- ----------------------------------------------------------- kiosk_punch ----
-- 20261125120000_schedule_lateness's version (late_minutes in the reply) with
-- the team rules: member_rules(), allow_kiosk, the early limit, and the late
-- notification.

create or replace function public.kiosk_punch(_token text, _code text, _action text, _minutes integer default null)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  r jsonb;
  uid uuid;
  cid uuid;
  c record;
  s jsonb;
  last_kind text;
  last_break_minutes int;
  next_kind text;
  bmin int;
  locked timestamptz;
  late int;
  too_early text;
  row public.time_punches;
begin
  r := public.kiosk_resolve(_token, _code);
  if not (r->>'ok')::boolean then return r; end if;
  uid := (r->>'user_id')::uuid;
  cid := (r->>'company_id')::uuid;

  select latitude, longitude into c
    from public.companies where id = cid;
  s := public.member_rules(uid, cid);

  if not coalesce((s->>'allow_kiosk')::boolean, true) then
    return jsonb_build_object('ok', false, 'message',
      'Your team can''t use the shared clock-in. Clock in from the app on your own phone.');
  end if;

  select kind, break_minutes into last_kind, last_break_minutes
    from public.time_punches
   where user_id = uid and company_id = cid and at <= now()
   order by at desc, created_at desc, id desc
   limit 1;

  if last_kind = 'break_start' and not public.is_company_manager(uid, cid) then
    locked := public.break_locked_until(uid, cid);
    if locked is not null then
      return jsonb_build_object('ok', false, 'message',
        format('Your break isn''t over yet — %s min left. Only an admin can end it early.',
               greatest(1, ceil(extract(epoch from locked - now()) / 60))::int));
    end if;
  end if;

  if _action = 'clock' then
    next_kind := case when last_kind is null or last_kind = 'out' then 'in' else 'out' end;
    bmin := null;
    if next_kind = 'in' then
      too_early := public.early_clock_in_error(uid, cid, s);
      if too_early is not null then
        return jsonb_build_object('ok', false, 'message', too_early);
      end if;
    end if;
  elsif _action = 'break' then
    if last_kind is null or last_kind = 'out' then
      return jsonb_build_object('ok', false, 'message', 'Clock in before starting a break.');
    end if;
    next_kind := case when last_kind = 'break_start' then 'break_end' else 'break_start' end;
    if next_kind = 'break_start' then
      if _minutes is null or _minutes not in (10, 30, 60) then
        return jsonb_build_object('ok', false, 'message', 'Pick a break length: 10, 30 or 60 minutes.');
      end if;
      if (_minutes = 10 and not coalesce((s->>'allow_break_10')::boolean, true))
         or (_minutes = 30 and not coalesce((s->>'allow_break_30')::boolean, true))
         or (_minutes = 60 and not coalesce((s->>'allow_break_60')::boolean, true)) then
        return jsonb_build_object('ok', false, 'message', 'That break length is turned off in your App rules.');
      end if;
      bmin := _minutes;
    else
      bmin := last_break_minutes;
    end if;
  else
    return jsonb_build_object('ok', false, 'message', 'Unknown action.');
  end if;

  insert into public.time_punches (user_id, company_id, kind, latitude, longitude, distance_m, within_geofence, break_minutes)
  values (uid, cid, next_kind, c.latitude, c.longitude,
          case when c.latitude is not null then 0 else null end, true, bmin)
  returning * into row;

  if row.kind = 'in' then
    late := public.punch_late_minutes(uid, cid, row.at);
    perform public.notify_late_clock_in(uid, cid, late);
  end if;

  return jsonb_build_object('ok', true, 'name', r->>'name', 'kind', row.kind, 'at', row.at)
    || case when late is not null then jsonb_build_object('late_minutes', late) else '{}'::jsonb end;
end; $$;

create or replace function public.break_locked_until(_user uuid, _company uuid default null)
returns timestamptz
language sql stable security definer set search_path = public
as $$
  select case
           when p.kind = 'break_start'
                and p.break_minutes is not null
                and p.at + make_interval(mins => p.break_minutes) > now()
           then p.at + make_interval(mins => p.break_minutes)
         end
    from public.time_punches p
   where p.user_id = _user
     and (_company is null or p.company_id = _company)
     and p.at <= now()
   order by p.at desc, p.created_at desc, p.id desc
   limit 1;
$$;


create or replace function public.current_work_location(_user uuid, _company uuid default null)
returns uuid
language plpgsql stable security definer set search_path = public
as $$
declare
  p public.time_punches;
  moved uuid;
begin
  select * into p from public.time_punches
   where user_id = _user and kind = 'in'
     and (_company is null or company_id = _company)
     and at <= now()
   order by at desc, created_at desc, id desc
   limit 1;
  if p.id is null then return null; end if;
  select location_id into moved from public.location_moves
   where user_id = _user and company_id = p.company_id and at >= p.at
   order by at desc, created_at desc
   limit 1;
  return coalesce(moved, p.location_id);
end; $$;


-- Leave a company yourself, if the company allows it.
create or replace function public.leave_company(_company uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  allowed boolean;
  last_kind text;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if not exists (select 1 from public.company_memberships
                  where user_id = uid and company_id = _company and status in ('active', 'suspended')) then
    raise exception 'You are not a member of that company.';
  end if;
  select members_can_leave into allowed from public.companies where id = _company;
  if not coalesce(allowed, true) then
    raise exception 'This company does not let members leave on their own. Ask one of its admins.';
  end if;
  if exists (select 1 from public.user_roles r
              where r.user_id = uid and r.company_id = _company and r.role = 'company_admin')
     and public.other_active_admins(_company, uid) = 0
     and exists (select 1 from public.company_memberships m
                  where m.company_id = _company and m.user_id <> uid and m.status = 'active') then
    raise exception 'Make someone else an admin before you leave: the company needs at least one.';
  end if;
  select kind into last_kind from public.time_punches
   where user_id = uid and company_id = _company and at <= now()
   order by at desc, created_at desc, id desc limit 1;
  if last_kind is not null and last_kind <> 'out' then
    raise exception 'Clock out of this company before you leave it.';
  end if;

  perform public.end_membership(uid, _company, 'left', 'other', 'Left the company', uid);
  update public.company_join_requests set status = 'cancelled', decided_at = now(), decided_by = uid
   where user_id = uid and company_id = _company and status = 'pending';
  perform public.log_membership_event(_company, 'membership.left', uid);
end; $$;


create or replace function public.company_presence()
returns table (user_id uuid, full_name text, job_title text, status text)
language plpgsql stable security definer set search_path = public
as $$
declare
  cid uuid;
  tz text;
  day_start timestamptz;
  manager boolean;
  see_team boolean;
  my_dept uuid;
begin
  if auth.uid() is null then raise exception 'not authenticated'; end if;

  cid := public.current_company_id();
  if cid is null then return; end if;

  select coalesce(nullif(c.timezone, ''), 'UTC') into tz from public.companies c where c.id = cid;
  begin
    day_start := date_trunc('day', now() at time zone tz) at time zone tz;
  exception when others then
    day_start := date_trunc('day', now());
  end;

  manager := public.is_company_manager(auth.uid(), cid)
             or public.has_role(auth.uid(), 'super_admin'::public.app_role);
  -- The company's App rule with the caller's position rule laid over it. On
  -- unless one of them turned it off.
  see_team := coalesce((public.member_rules(auth.uid(), cid) ->> 'staff_see_coworkers')::boolean, true);
  my_dept := public.member_department(auth.uid(), cid);

  return query
  with last_punch as (
    select distinct on (p.user_id) p.user_id, p.kind
      from public.time_punches p
     where p.company_id = cid and p.at >= day_start - interval '24 hours'
       and p.at <= now()
     order by p.user_id, p.at desc, p.created_at desc, p.id desc
  )
  select
    pr.id,
    pr.full_name,
    pm.position,
    case
      when lp.kind is null or lp.kind = 'out' then 'off'
      when lp.kind = 'break_start' then 'on_break'
      else 'working'
    end
  from public.company_memberships pm
  join public.profiles pr on pr.id = pm.user_id
  left join last_punch lp on lp.user_id = pr.id
  where pm.company_id = cid and pm.status = 'active'
    and (
      manager
      or pr.id = auth.uid()
      -- a supervisor: everyone in the departments they run
      or public.supervises(auth.uid(), pr.id)
      -- anyone whose department may see each other: their own department only
      or (see_team
          and my_dept is not null
          and pm.department_id = my_dept
          and public.listed_for_staff(pr.id, cid, 'roster'))
    )
  order by pr.full_name;
end; $$;
revoke all on function public.company_presence() from public, anon;
grant execute on function public.company_presence() to authenticated;

-- The break reminder: a clock-out set for later no longer cancels it now.
create or replace function public.push_for_break()
returns trigger language plpgsql security definer set search_path = public
as $fn$
declare
  punch public.time_punches;
  warn int := public.break_warning_minutes();
begin
  -- Assigned in branches rather than a CASE: `new` does not exist on a delete,
  -- and reading it at all there is an error.
  if tg_op = 'DELETE' then punch := old; else punch := new; end if;

  -- A correction, an early return, or clocking out: whatever was queued for
  -- this punch is no longer true. It is filed again below if it still is.
  delete from public.push_queue
   where user_id = punch.user_id
     and type = 'break_ending'
     and sent_at is null
     and (tag = 'break-' || punch.id::text
          -- Coming back, or going home, ends every break — including one
          -- started on a shared clock-in tablet under a different punch id.
          -- A clock-out set for later ends nothing yet.
          or (punch.kind in ('break_end', 'out', 'in')
              and punch.at <= now() + interval '5 minutes'));

  if tg_op = 'DELETE' then
    return null;
  end if;

  if punch.kind = 'break_start' and coalesce(punch.break_minutes, 0) > warn then
    perform public.enqueue_push(
      punch.user_id,
      'break_ending',
      'Break almost over',
      'Two minutes left on your ' || punch.break_minutes || '-minute break.',
      '/timeclock',
      'break-' || punch.id::text,
      punch.at + make_interval(mins => punch.break_minutes - warn)
    );
  end if;

  return null;
end;
$fn$;

-- ------------------------------- 2. supervisors ending a break early ----


-- enforce_break_length
create or replace function public.enforce_break_length()
returns trigger
language plpgsql security definer set search_path = public
as $$
declare
  ends_at timestamptz;
begin
  -- Ending a break, or clocking out while on one, both close it.
  if new.kind not in ('break_end', 'out') then return new; end if;

  -- Operators on the database directly (no request JWT) and the service role.
  if auth.jwt() is null or auth.jwt()->>'role' = 'service_role' then return new; end if;

  -- An admin may end anyone's break early, their own included. kiosk_punch
  -- checks for itself, since the tablet may be signed in as an admin.
  if auth.uid() is not null and public.is_company_manager(auth.uid(), new.company_id)
     -- A supervisor the admin lets edit this person's timecard, likewise.
     or (auth.uid() is distinct from new.user_id
         and public.can_manage_timecard(auth.uid(), new.user_id)) then
    return new;
  end if;

  -- A clock-out set ahead of time ends nothing yet.
  if new.at > now() + interval '5 minutes' then return new; end if;

  ends_at := public.break_locked_until(new.user_id, new.company_id);
  if ends_at is null then return new; end if;

  raise exception 'Your break isn''t over yet — % min left. Only an admin can end it early.',
    greatest(1, ceil(extract(epoch from ends_at - now()) / 60))::int;
end; $$;

-- ------------------------------------ 3. supervisors editing the schedule ----

create or replace function public.can_schedule(_viewer uuid, _person uuid, _company uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select _viewer is not null and _person is not null and (
       public.is_company_manager(_viewer, _company)
    or (public.is_supervisor(_viewer, _company)
        and public.supervisor_setting(_company, 'supervisors_edit_schedule')
        and public.is_member(_person, _company)
        and (_viewer = _person
             or public.supervises(_viewer, _person)
             or public.can_manage_department(
                  _viewer, _company, public.schedule_department(_person, _company))))
  );
$$;
revoke all on function public.can_schedule(uuid, uuid, uuid) from public, anon;
grant execute on function public.can_schedule(uuid, uuid, uuid) to authenticated;

drop policy if exists "shifts_manage" on public.shifts;
create policy "shifts_manage" on public.shifts for all to authenticated
  using (
    public.is_company_manager(auth.uid(), company_id)
    or (employee_id is not null and company_id = public.current_company_id()
        and public.can_schedule(auth.uid(), employee_id, company_id))
    or (employee_id is null
        and public.supervisor_setting(company_id, 'supervisors_edit_schedule')
        and public.can_manage_department(auth.uid(), company_id, department_id))
  )
  with check (
    public.is_company_manager(auth.uid(), company_id)
    or (employee_id is not null and company_id = public.current_company_id()
        and public.can_schedule(auth.uid(), employee_id, company_id))
    or (employee_id is null
        and public.supervisor_setting(company_id, 'supervisors_edit_schedule')
        and public.can_manage_department(auth.uid(), company_id, department_id))
  );

commit;

notify pgrst, 'reload schema';
