-- Keep every company's data inside that company.
--
-- HOW TO APPLY: open Studio (supabase.schedulingpilot.com) -> SQL editor,
-- check you are in the scheduling-pilot project
-- (select string_agg(name, ', ') from public.companies shows your companies),
-- paste this whole file and press Run. It is safe to run again.
-- Do not use the supabase CLI or MCP tools; they point at the old project.
--
-- One person can belong to several companies. Most rules already looked only
-- at "the company you are working in now" (current_company_id()), but a few
-- still asked "is this person in my company?" and then returned or changed
-- rows from ANY company that person is in:
--
--   1. Meal breaks. An admin or supervisor in company A could read the meal
--      break reports and deductions a shared employee has in company B, and
--      change B's deductions with set_meal_deduction.
--   2. An employee could file a meal break report on a shift from a company
--      they are not working in right now, and the admins' alert about it was
--      filed under the company the employee had open instead of the shift's.
--   3. Company setup lists (pay codes, holidays, clock-in assignments, team
--      rules, position rules) were readable from every company you belong
--      to, not only the one you are working in.
--   4. An employee could delete their own time card signatures from another
--      company while working in this one.
--   5. can_manage_timecard / can_approve_time_off: a supervisor's rights in
--      the company they work in were checked against the supervisor settings
--      of the employee's OTHER companies too.
--   6. The "break isn't over yet" lock could be skipped for someone's punch in
--      company B by a person who manages them in company A.
--
-- Nothing is deleted. Each row stays visible and editable in its own company.

begin;

-- ------------------------------------------------------- 1. meal breaks --

drop policy if exists meal_break_adjustments_select on public.meal_break_adjustments;
create policy meal_break_adjustments_select on public.meal_break_adjustments for select to authenticated
  using (
    public.has_role(auth.uid(), 'super_admin'::public.app_role)
    or (company_id = public.current_company_id()
        and (user_id = auth.uid() or public.can_manage_employee(auth.uid(), user_id)))
  );

create or replace function public.set_meal_deduction(_in_punch uuid, _minutes int, _note text default null)
returns public.meal_break_adjustments
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  p public.time_punches;
  row public.meal_break_adjustments;
  note text := nullif(trim(coalesce(_note, '')), '');
begin
  if uid is null then raise exception 'not authenticated'; end if;
  select * into p from public.time_punches where id = _in_punch;
  if p.id is null or p.kind <> 'in' then raise exception 'that shift was not found'; end if;
  -- A supervisor's rights only reach the company they are working in.
  if not (public.is_company_manager(uid, p.company_id)
          or (p.user_id <> uid
              and p.company_id = public.current_company_id()
              and public.can_manage_timecard(uid, p.user_id))) then
    raise exception 'not authorized to change this time card';
  end if;
  if _minutes is not null and (_minutes < 0 or _minutes > 180) then
    raise exception 'a meal break deduction is between 0 and 180 minutes';
  end if;
  if note is null and p.user_id <> uid
     and coalesce((public.member_rules(p.user_id, p.company_id)->>'require_edit_note')::boolean, false) then
    raise exception 'A note is required when changing time for this position. Say why in the note box.';
  end if;

  insert into public.meal_break_adjustments
    (company_id, user_id, in_punch_id, deduct_minutes, decision_note, decided_by, decided_at)
  values (p.company_id, p.user_id, p.id, _minutes, note, uid, now())
  on conflict (in_punch_id) do update
     set deduct_minutes = excluded.deduct_minutes,
         decision_note = excluded.decision_note,
         decided_by = excluded.decided_by,
         decided_at = excluded.decided_at,
         updated_at = now()
  returning * into row;

  if row.report_kind is not null and p.user_id <> uid
     and public.wants_notification(p.user_id, 'meal_break_report') then
    insert into public.notifications (user_id, type, title, body, link, company_id)
    values (p.user_id, 'meal_break_report', 'Meal break reviewed',
            case when _minutes is null then 'Your meal break report was reviewed: the usual deduction stands.'
                 when _minutes = 0 then 'Your meal break report was reviewed: no meal break was deducted from that shift.'
                 else format('Your meal break report was reviewed: %s min was deducted from that shift.', _minutes)
            end,
            '/timecards', p.company_id);
  end if;
  return row;
end; $$;

-- ------------------------------------------------ 2. meal break reports --

create or replace function public.report_meal_break(_in_punch uuid, _kind text, _minutes int default null, _note text default null)
returns public.meal_break_adjustments
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  p public.time_punches;
  row public.meal_break_adjustments;
  who text;
begin
  if uid is null then raise exception 'not authenticated'; end if;
  select * into p from public.time_punches where id = _in_punch;
  if p.id is null or p.kind <> 'in' then raise exception 'that shift was not found'; end if;
  if p.user_id <> uid then raise exception 'you can only report your own meal breaks'; end if;
  if p.company_id is distinct from public.current_company_id() then
    raise exception 'that shift was not found';
  end if;
  if _kind is not null and _kind not in ('missed', 'short', 'interrupted') then
    raise exception 'say whether the meal break was missed, cut short or interrupted';
  end if;
  if _kind = 'missed' then _minutes := 0; end if;
  if _kind is not null and _kind <> 'missed' and (_minutes is null or _minutes < 0 or _minutes > 180) then
    raise exception 'say how many minutes of meal break you got';
  end if;

  insert into public.meal_break_adjustments
    (company_id, user_id, in_punch_id, report_kind, report_minutes, report_note, reported_at)
  values (p.company_id, uid, p.id, _kind, case when _kind is null then null else _minutes end,
          nullif(trim(coalesce(_note, '')), ''), case when _kind is null then null else now() end)
  on conflict (in_punch_id) do update
     set report_kind = excluded.report_kind,
         report_minutes = excluded.report_minutes,
         report_note = excluded.report_note,
         reported_at = excluded.reported_at,
         updated_at = now()
  returning * into row;

  if _kind is not null then
    select coalesce(nullif(trim(full_name), ''), 'An employee') into who
      from public.profiles where id = uid;
    insert into public.notifications (user_id, type, title, body, link, company_id)
    select distinct ur.user_id, 'meal_break_report', 'Meal break reported',
           format('%s reported a %s meal break on %s.', who,
                  case _kind when 'missed' then 'missed' when 'short' then 'shortened' else 'interrupted' end,
                  to_char(p.at at time zone coalesce((select nullif(c.timezone, '') from public.companies c where c.id = p.company_id), 'UTC'),
                          'Mon FMDD')),
           '/timecards', p.company_id
      from public.user_roles ur
      join public.company_memberships m
        on m.user_id = ur.user_id and m.company_id = ur.company_id and m.status = 'active'
     where ur.company_id = p.company_id
       and ur.user_id <> uid
       and (ur.role = 'company_admin'::public.app_role
            or (ur.role = 'supervisor'::public.app_role and public.supervises(ur.user_id, uid)))
       and public.wants_notification(ur.user_id, 'meal_break_report');
  end if;
  return row;
end; $$;

-- ---------------------------------------------- 3. company setup lists --

drop policy if exists pay_codes_view on public.pay_codes;
create policy pay_codes_view on public.pay_codes for select to authenticated
  using (company_id = public.current_company_id()
         or public.has_role(auth.uid(), 'super_admin'));

drop policy if exists company_holidays_view on public.company_holidays;
create policy company_holidays_view on public.company_holidays for select to authenticated
  using (company_id = public.current_company_id()
         or public.has_role(auth.uid(), 'super_admin'));

drop policy if exists clock_assignments_view on public.clock_assignments;
create policy clock_assignments_view on public.clock_assignments for select to authenticated
  using (company_id = public.current_company_id()
         or public.has_role(auth.uid(), 'super_admin'));

drop policy if exists department_rules_select on public.department_rules;
create policy department_rules_select on public.department_rules for select to authenticated
  using (company_id = public.current_company_id()
         or public.has_role(auth.uid(), 'super_admin'::public.app_role));

drop policy if exists position_rules_select on public.position_rules;
create policy position_rules_select on public.position_rules for select to authenticated
  using (company_id = public.current_company_id()
         or public.has_role(auth.uid(), 'super_admin'::public.app_role));

-- ------------------------------------------- 4. time card signatures --

drop policy if exists timecard_signatures_clear on public.timecard_signatures;
create policy timecard_signatures_clear on public.timecard_signatures for delete to authenticated
  using (
    (user_id = auth.uid() and company_id = public.current_company_id())
    or public.has_role(auth.uid(), 'super_admin')
    or public.has_role(auth.uid(), 'company_admin', company_id)
    or (company_id = public.current_company_id() and public.can_manage_timecard(auth.uid(), user_id))
  );

-- ------------------------------------------- 5. supervisor rights --
-- Your own rights count only in the company you are working in (as has_role
-- already does); someone else's are checked across their companies.

create or replace function public.can_manage_timecard(_user uuid, _employee uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.company_memberships p
                  where p.user_id = _employee and p.status = 'active'
                    and (_user is distinct from auth.uid() or p.company_id = public.current_company_id())
                    and (public.is_company_manager(_user, p.company_id)
                         or (public.supervises(_user, _employee)
                             and public.supervisor_setting(p.company_id, 'supervisors_edit_timecards'))));
$$;

create or replace function public.can_approve_time_off(_user uuid, _employee uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.company_memberships p
                  where p.user_id = _employee and p.status = 'active'
                    and (_user is distinct from auth.uid() or p.company_id = public.current_company_id())
                    and (public.is_company_manager(_user, p.company_id)
                         or (public.supervises(_user, _employee)
                             and public.supervisor_setting(p.company_id, 'supervisors_approve_time_off'))));
$$;

-- ------------------------------------------------- 6. break lock --

create or replace function public.enforce_break_length()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  ends_at timestamptz;
begin
  if new.kind not in ('break_end', 'out') then return new; end if;

  if auth.jwt() is null or auth.jwt()->>'role' = 'service_role' then return new; end if;

  if auth.uid() is not null and public.is_company_manager(auth.uid(), new.company_id)
     or (auth.uid() is distinct from new.user_id
         and new.company_id = public.current_company_id()
         and public.can_manage_timecard(auth.uid(), new.user_id)) then
    return new;
  end if;

  if new.at > now() + interval '5 minutes' then return new; end if;

  ends_at := public.break_locked_until(new.user_id, new.company_id);
  if ends_at is null then return new; end if;

  raise exception 'Your break isn''t over yet — % min left. Only an admin can end it early.',
    greatest(1, ceil(extract(epoch from ends_at - now()) / 60))::int;
end; $$;

commit;
