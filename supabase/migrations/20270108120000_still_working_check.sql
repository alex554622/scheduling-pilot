-- "Are you still working?" after a set number of hours on the clock.
--
-- An admin or a supervisor sets still_working_hours (0 = off) in the Company
-- rules, and a position can set its own. Once someone has been clocked in that
-- long, they get a notification asking whether they are still working. In the
-- app they answer Yes (nothing changes) or No: then they are told to clock out
-- and to let their admin know, with a button that does it for them
-- (report_forgot_clock_out below), so the time card gets fixed.
--
--   * push_still_working(): when someone clocks in, files a push in the
--     push_queue outbox for clock-in + still_working_hours, the same way the
--     break reminder is filed. Clocking out, or the clock-in being deleted or
--     changed, takes it back out. Kiosk punches go through the same table, so
--     they are covered too.
--   * report_forgot_clock_out(): the employee's "Let my admin know". Notifies
--     the company admins and the person's supervisors, once per shift.
--   * save_company_rules(): supervisors may always set still_working_hours,
--     like the pay periods. Otherwise unchanged from
--     20261222120000_supervisors_set_pay_periods.sql.
--   * clean_position_rules(): accepts still_working_hours on a position.
--     Otherwise unchanged from 20261210120000_schedule_overtime.sql.
--
-- No schema change: the rule lives in companies.settings / position_rules.rules
-- and is read through member_rules(). Old app builds are unaffected: they just
-- get the push, which opens the time clock.
--
-- Run after 20270107120000_count_location_accuracy.sql.
-- Re-runnable; applied by hand in Studio.

begin;

-- ---------------------------------------------------------- the push ----

create or replace function public.push_still_working()
returns trigger language plpgsql security definer set search_path = public
as $fn$
declare
  punch public.time_punches;
  hours numeric;
  due timestamptz;
begin
  if tg_op = 'DELETE' then punch := old; else punch := new; end if;

  -- Whatever was queued for this clock-in is filed again below if it still holds.
  delete from public.push_queue
   where user_id = punch.user_id
     and type = 'still_working'
     and sent_at is null
     and (tag = 'still-working-' || punch.id::text
          -- Clocking out (now, not a clock-out set for later) ends the shift.
          or (punch.kind = 'out' and punch.at <= now() + interval '5 minutes'));

  if tg_op = 'DELETE' or punch.kind <> 'in' then
    return null;
  end if;

  hours := nullif(public.member_rules(punch.user_id, punch.company_id)->>'still_working_hours', '')::numeric;
  if hours is null or hours <= 0 then
    return null;
  end if;

  due := punch.at + make_interval(secs => hours * 3600);
  -- A clock-in entered after the fact, already past the point of asking.
  if due <= now() then
    return null;
  end if;
  -- Already clocked out after it (a manager filling in a finished shift).
  if exists (select 1 from public.time_punches p
              where p.user_id = punch.user_id and p.company_id = punch.company_id
                and p.kind = 'out' and p.at > punch.at) then
    return null;
  end if;

  perform public.enqueue_push(
    punch.user_id,
    'still_working',
    'Are you still working?',
    'You have been clocked in for ' || trim(to_char(hours, 'FM990.##')) || ' hours. '
      || 'If you are done, clock out and let your admin know you forgot, so your time card gets fixed.',
    '/timeclock',
    'still-working-' || punch.id::text,
    due
  );
  return null;
end;
$fn$;
revoke all on function public.push_still_working() from public, anon, authenticated;

drop trigger if exists trg_push_still_working on public.time_punches;
create trigger trg_push_still_working
after insert or update or delete on public.time_punches
for each row execute function public.push_still_working();

-- ------------------------------------------- "Let my admin know" ----

create or replace function public.report_forgot_clock_out()
returns int
language plpgsql security definer set search_path = public
as $fn$
declare
  uid uuid := auth.uid();
  cid uuid;
  last_kind text;
  in_at timestamptz;
  who text;
  card_link text;
  sent int;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  cid := public.current_company_id();
  if cid is null then raise exception 'you must be a member of a company'; end if;

  select kind, at into last_kind, in_at from public.time_punches
   where user_id = uid and company_id = cid and kind in ('in', 'out') and at <= now()
   order by at desc, created_at desc, id desc
   limit 1;
  if last_kind is distinct from 'in' then
    raise exception 'You are not clocked in.';
  end if;

  card_link := '/timecards?user=' || uid::text;
  -- Once per shift is enough.
  if exists (select 1 from public.notifications n
              where n.type = 'forgot_clock_out' and n.company_id = cid
                and n.link = card_link and n.created_at >= in_at) then
    return 0;
  end if;

  select coalesce(nullif(trim(full_name), ''), 'An employee') into who
    from public.profiles where id = uid;

  insert into public.notifications (user_id, type, title, body, link, company_id)
  select distinct ur.user_id, 'forgot_clock_out', 'Forgot to clock out',
         format('%s says they forgot to clock out. They are still on the clock after %s. Please fix their time card.',
                who,
                (floor(extract(epoch from now() - in_at) / 3600))::int || 'h '
                  || lpad((floor(extract(epoch from now() - in_at) / 60)::int % 60)::text, 2, '0') || 'm'),
         card_link, cid
    from public.user_roles ur
    join public.company_memberships m
      on m.user_id = ur.user_id and m.company_id = ur.company_id and m.status = 'active'
   where ur.company_id = cid
     and ur.user_id <> uid
     and (ur.role = 'company_admin'::public.app_role
          or (ur.role = 'supervisor'::public.app_role and public.supervises(ur.user_id, uid)));
  get diagnostics sent = row_count;
  return sent;
end;
$fn$;
revoke all on function public.report_forgot_clock_out() from public, anon;
grant execute on function public.report_forgot_clock_out() to authenticated;

-- ------------------------------------------------------ company rules ----

create or replace function public.save_company_rules(_rules jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  cid uuid := public.current_company_id();
  allowed jsonb;
  k text;
begin
  if caller is null then raise exception 'not authenticated'; end if;
  if cid is null then raise exception 'Pick a company first.'; end if;
  if _rules is null or jsonb_typeof(_rules) <> 'object' then
    raise exception 'Nothing to save.';
  end if;

  if not public.is_company_manager(caller, cid) then
    if not public.is_supervisor(caller, cid) then
      raise exception 'not authorized';
    end if;
    select coalesce(c.settings -> 'supervisor_rule_keys', '[]'::jsonb) into allowed
      from public.companies c where c.id = cid;
    if jsonb_typeof(allowed) <> 'array' then allowed := '[]'::jsonb; end if;
    -- Pay periods and the "still working?" check are always the supervisors' to set.
    allowed := allowed || '["week_start_day", "pay_period_week1", "still_working_hours"]'::jsonb;
    for k in select jsonb_object_keys(_rules) loop
      if k = 'supervisor_rule_keys' or k like 'supervisors\_%' or not (allowed ? k) then
        raise exception 'Only an admin can change "%".', k;
      end if;
      -- A rule is a plain value; nothing nested goes into the settings.
      if jsonb_typeof(_rules -> k) not in ('boolean', 'number', 'string', 'null') then
        raise exception 'That isn''t a value "%" can take.', k;
      end if;
    end loop;
    if _rules ? 'week_start_day' and not (
      jsonb_typeof(_rules -> 'week_start_day') = 'number'
      and (_rules ->> 'week_start_day')::numeric between 0 and 6
    ) then
      raise exception 'The week has to start on a day from Sunday to Saturday.';
    end if;
    if _rules ? 'pay_period_week1' and coalesce(_rules ->> 'pay_period_week1', '') <> ''
       and (_rules ->> 'pay_period_week1') !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'Week 1 has to be a date.';
    end if;
  end if;

  if _rules ? 'still_working_hours' and not (
    jsonb_typeof(_rules -> 'still_working_hours') = 'number'
    and (_rules ->> 'still_working_hours')::numeric between 0 and 24
  ) then
    raise exception 'Ask after must be between 0 and 24 hours (0 = off).';
  end if;

  update public.companies
     set settings = coalesce(settings, '{}'::jsonb) || _rules
   where id = cid;
end; $$;
revoke all on function public.save_company_rules(jsonb) from public, anon;
grant execute on function public.save_company_rules(jsonb) to authenticated;

-- ----------------------------------------------------- position rules ----

create or replace function public.clean_position_rules(_rules jsonb)
returns jsonb language plpgsql immutable set search_path = public
as $$
declare
  k text;
  v jsonb;
  n numeric;
  out_rules jsonb := '{}'::jsonb;
begin
  if _rules is null then return out_rules; end if;
  if jsonb_typeof(_rules) <> 'object' then raise exception 'position rules must be an object'; end if;

  for k, v in select * from jsonb_each(_rules) loop
    -- null means "use the company's setting": leave the key out.
    if v is null or jsonb_typeof(v) = 'null' then continue; end if;
    -- Retired team rule.
    if k = 'staff_see_only_self' then continue; end if;

    if k in ('require_geofence', 'require_gps', 'allow_kiosk', 'schedule_lateness',
             'allow_break_10', 'allow_break_30', 'allow_break_60', 'require_edit_note',
             'staff_see_coworkers', 'cap_break_to_length', 'schedule_overtime') then
      if jsonb_typeof(v) <> 'boolean' then raise exception '% must be true or false', k; end if;
    elsif k = 'early_clock_in_minutes' and v = 'false'::jsonb then
      null; -- no limit for this position, whatever the company sets
    elsif k in ('early_clock_in_minutes', 'late_grace_minutes', 'punch_round_minutes', 'auto_meal_minutes',
                'schedule_ot_threshold_minutes') then
      if jsonb_typeof(v) <> 'number' then raise exception '% must be a number', k; end if;
      n := (v #>> '{}')::numeric;
      if n <> trunc(n) or n < 0 then raise exception '% must be a whole number of minutes', k; end if;
      if k = 'early_clock_in_minutes' and n > 720 then raise exception 'early clock-in can be at most 720 minutes'; end if;
      if k = 'late_grace_minutes' and n > 240 then raise exception 'the grace period can be at most 240 minutes'; end if;
      if k = 'punch_round_minutes' and n > 60 then raise exception 'rounding can be at most 60 minutes'; end if;
      if k = 'auto_meal_minutes' and n > 180 then raise exception 'an automatic meal break can be at most 180 minutes'; end if;
      if k = 'schedule_ot_threshold_minutes' and n > 240 then raise exception 'the overtime threshold can be at most 240 minutes'; end if;
    elsif k in ('daily_overtime_hours', 'daily_double_time_hours', 'overtime_threshold_hours') then
      if jsonb_typeof(v) <> 'number' then raise exception '% must be a number', k; end if;
      n := (v #>> '{}')::numeric;
      if n < 0 or n > 168 then raise exception '% must be between 0 and 168 hours', k; end if;
    elsif k in ('break_reminder_hours', 'lunch_reminder_hours', 'auto_meal_after_hours', 'still_working_hours') then
      if jsonb_typeof(v) <> 'number' then raise exception '% must be a number', k; end if;
      n := (v #>> '{}')::numeric;
      if n < 0 or n > 24 then raise exception '% must be between 0 and 24 hours', k; end if;
    else
      raise exception 'unknown position rule: %', k;
    end if;

    out_rules := out_rules || jsonb_build_object(k, v);
  end loop;
  return out_rules;
end; $$;

commit;

notify pgrst, 'reload schema';
