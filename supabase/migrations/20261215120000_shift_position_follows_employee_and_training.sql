-- 1. A shift's position is the employee's own.
--    The shift editor no longer asks for a position. Whenever a shift is
--    given to someone (added, pasted, made from a template, copied from last
--    week, or handed to someone else), it takes the position on that person's
--    membership. Someone with no position keeps whatever the shift had.
--
-- 2. "Training" is a kind of absence, next to vacation, family leave and the
--    rest, so an admin or supervisor can mark it from the schedule
--    (manager_record_absence, otherwise unchanged from
--    20261206130000_supervisor_absences_need_admin.sql).
--
-- Run after 20261214120000_supervisors_set_member_visibility.sql.
-- Re-runnable; applied by hand in Studio.

begin;

-- ------------------------------------------------ 1. shift position -------

create or replace function public.shift_takes_employee_position()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  pid uuid;
  pname text;
begin
  if new.employee_id is null then return new; end if;
  if tg_op = 'UPDATE' and new.employee_id is not distinct from old.employee_id then
    return new;
  end if;

  select m.position_id, coalesce(nullif(p.name, ''), nullif(m.position, ''))
    into pid, pname
    from public.company_memberships m
    left join public.positions p on p.id = m.position_id
   where m.user_id = new.employee_id and m.company_id = new.company_id
   limit 1;

  if pid is not null or pname is not null then
    new.position_id := pid;
    new.position := coalesce(pname, '');
  end if;
  return new;
end;
$$;

drop trigger if exists trg_shift_takes_employee_position on public.shifts;
create trigger trg_shift_takes_employee_position
  before insert or update of employee_id on public.shifts
  for each row execute function public.shift_takes_employee_position();

-- ------------------------------------------------ 2. training -------------

create or replace function public.manager_record_absence(
  _employee uuid,
  _kind text,
  _start date,
  _end date,
  _note text default null
)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  cid uuid;
  tz text;
  new_id uuid;
  admin boolean;
begin
  if caller is null then raise exception 'not authenticated'; end if;
  if _kind not in ('vacation', 'sick', 'family_leave', 'personal', 'training', 'other') then
    raise exception 'unknown absence type: %', _kind;
  end if;
  if _start is null or _end is null or _end < _start then
    raise exception 'the last day cannot be before the first';
  end if;
  if _end - _start > 366 then raise exception 'an absence can run at most a year'; end if;

  cid := public.member_company(_employee);
  if cid is null then raise exception 'that person is not in a company'; end if;
  admin := public.is_company_manager(caller, cid);
  if not (admin or public.can_approve_time_off(caller, _employee)) then
    raise exception 'not authorized';
  end if;

  if admin then
    insert into public.time_off_requests
      (company_id, employee_id, kind, start_date, end_date, status, note, recorded_by)
    values (cid, _employee, _kind, _start, _end, 'approved',
            nullif(trim(coalesce(_note, '')), ''), caller)
    returning id into new_id;

    select coalesce(c.timezone, 'UTC') into tz from public.companies c where c.id = cid;
    update public.shifts sh
       set employee_id = null
     where sh.employee_id = _employee
       and sh.company_id = cid
       and sh.ends_at > now()
       and (sh.starts_at at time zone tz)::date <= _end
       and (sh.ends_at   at time zone tz)::date >= _start;
    return new_id;
  end if;

  -- A supervisor: a pending request, routed like any other (the insert
  -- trigger calls route_request), with their own approval already given.
  if cid is distinct from public.current_company_id() then
    raise exception 'switch to that company first';
  end if;
  insert into public.time_off_requests
    (company_id, employee_id, kind, start_date, end_date, status, note, recorded_by)
  values (cid, _employee, _kind, _start, _end, 'pending',
          nullif(trim(coalesce(_note, '')), ''), caller)
  returning id into new_id;

  -- route_request asked the caller to approve what they just recorded.
  delete from public.notifications
   where user_id = caller and type = 'approval_needed' and created_at = now();

  -- Their approval; it moves to the admins once no other supervisor is left.
  -- (Without a row of their own — route_request found none — it is already
  -- with the admins or the other supervisors.)
  if exists (select 1 from public.request_approvals a
              where a.request_type = 'time_off' and a.request_id = new_id
                and a.approver_id = caller and a.stage = 'supervisor') then
    perform public.supervisor_decide('time_off', new_id, true, 'Recorded as an absence from the time card');
  end if;

  return new_id;
end;
$$;

revoke all on function public.manager_record_absence(uuid, text, date, date, text) from public, anon;
grant execute on function public.manager_record_absence(uuid, text, date, date, text) to authenticated;

commit;

notify pgrst, 'reload schema';
