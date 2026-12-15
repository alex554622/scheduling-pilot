-- Clock in / clock out only when that is the button the person pressed.
--
-- clock_punch and kiosk_punch('clock') used to toggle: whatever the last punch
-- was, the next one was the opposite. So any second request turned a clock-out
-- straight back into a clock-in: a second tap while the screen was still
-- refreshing, a screen showing an old state, or the same phone and another
-- device both punching.
--
-- Now the app says which one was pressed (clock_punch _kind, kiosk_punch
-- 'clock_in' / 'clock_out'). If the person is already in that state, the punch
-- is refused instead of flipped. Older app builds still send no intent; for
-- them the toggle stays, but a second in/out within a minute of the last one is
-- refused as a double tap.

drop function if exists public.clock_punch(double precision, double precision, double precision);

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
    if require_geo and dist > coalesce(c.geofence_radius_m, 200) then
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

revoke all on function public.clock_punch(double precision, double precision, double precision, text) from public, anon;
grant execute on function public.clock_punch(double precision, double precision, double precision, text) to authenticated;

-- ------------------------------------------------------------ kiosk_punch ----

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
  last_at timestamptz;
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

  perform pg_advisory_xact_lock(hashtext('punch:' || uid::text));

  select kind, break_minutes, created_at into last_kind, last_break_minutes, last_at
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

  if _action in ('clock', 'clock_in', 'clock_out') then
    next_kind := case when last_kind is null or last_kind = 'out' then 'in' else 'out' end;
    bmin := null;
    -- 'clock_in' / 'clock_out' is the button that was pressed: never the other.
    -- Plain 'clock' (older builds) still toggles, but not twice in a minute.
    if (_action = 'clock_in' and next_kind <> 'in')
       or (_action = 'clock_out' and next_kind <> 'out')
       or (_action = 'clock' and last_kind in ('in', 'out')
           and last_at > now() - interval '1 minute') then
      return jsonb_build_object('ok', false, 'message',
        case when next_kind = 'out' then 'You are already clocked in.'
             else 'You are already clocked out.' end);
    end if;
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

revoke all on function public.kiosk_punch(text, text, text, integer) from public;
grant execute on function public.kiosk_punch(text, text, text, integer) to anon, authenticated;

notify pgrst, 'reload schema';
