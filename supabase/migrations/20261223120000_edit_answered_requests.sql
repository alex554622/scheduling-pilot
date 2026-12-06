-- Edit time-off requests and shift trades after they are answered.
--
-- edit_time_off(_request, _start, _end, _kind, _note, _status)
--   Changes the dates, type, note and status of any time-off request,
--   pending, approved, denied or cancelled.
--
-- edit_trade(_trade, _status)
--   Changes the status of any shift trade.
--
-- Who: a company admin, or a supervisor of the person (for a trade, of either
-- person). Only an admin may turn a request into Approved, since approval is
-- the admin's final answer; a supervisor may still change the dates, type and
-- note of one that is already approved, or deny or cancel it.
--
-- The schedule follows the edit:
--   time off made Approved, or an approved one's dates moved
--       the person's shifts that have not ended in the (new) days are opened,
--       as decide_time_off does. Shifts opened for days no longer in the
--       request are not handed back: someone may have picked them up.
--   trade made Approved
--       the shifts swap, as approve_trade does, with the same checks.
--   approved trade made Denied or Cancelled
--       the shifts swap back, for shifts that have not ended, if each is
--       still with the person the trade gave it to.
--
-- Every edit goes in audit_logs with the row before and after, and the people
-- in the request are told.
--
-- Run after 20261222120000_supervisors_set_pay_periods.sql.
-- Re-runnable; applied by hand in Studio.

begin;

-- ------------------------------------------------------------ time off ----

create or replace function public.edit_time_off(
  _request uuid,
  _start date,
  _end date,
  _kind text,
  _note text,
  _status text
) returns int
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  r public.time_off_requests;
  after_row public.time_off_requests;
  admin boolean;
  tz text;
  opened int := 0;
  new_status text := coalesce(nullif(trim(_status), ''), 'pending');
begin
  if caller is null then raise exception 'not authenticated'; end if;

  select * into r from public.time_off_requests where id = _request for update;
  if not found then raise exception 'request not found'; end if;

  admin := public.is_company_manager(caller, r.company_id);
  if not (admin or public.supervises(caller, r.employee_id)) then
    raise exception 'only an admin or a supervisor of this person can edit this request';
  end if;

  if _start is null or _end is null then raise exception 'Pick the first and last day.'; end if;
  if _end < _start then raise exception 'The last day can''t be before the first day.'; end if;
  if _kind not in ('vacation', 'sick', 'family_leave', 'personal', 'training', 'other') then
    raise exception 'unknown time-off type: %', _kind;
  end if;
  if new_status not in ('pending', 'approved', 'denied', 'cancelled') then
    raise exception 'unknown status: %', new_status;
  end if;
  -- Back into the approval chain is not an edit: it would need new approvers.
  if new_status = 'pending' and r.status <> 'pending' then
    raise exception 'An answered request can''t go back to pending. Set it to Approved, Denied or Cancelled.';
  end if;
  if new_status = 'approved' and r.status <> 'approved' and not admin then
    raise exception 'Only an admin can approve time off.';
  end if;

  update public.time_off_requests
     set start_date = _start,
         end_date = _end,
         kind = _kind,
         note = nullif(trim(coalesce(_note, '')), ''),
         status = new_status,
         approval_stage = case when new_status = 'pending' then r.approval_stage else null end
   where id = _request
   returning * into after_row;

  if new_status = 'approved'
     and (r.status <> 'approved' or r.start_date <> _start or r.end_date <> _end) then
    select coalesce(nullif(c.timezone, ''), 'UTC') into tz from public.companies c where c.id = r.company_id;

    update public.shifts sh
       set employee_id = null
     where sh.employee_id = r.employee_id
       and sh.company_id = r.company_id
       and sh.ends_at > now()
       and (sh.starts_at at time zone tz)::date <= _end
       and (sh.ends_at   at time zone tz)::date >= _start;
    get diagnostics opened = row_count;
  end if;

  insert into public.audit_logs (company_id, actor_id, action, entity_type, entity_id, before, after)
  values (r.company_id, caller, 'time_off.edited', 'time_off', r.id, to_jsonb(r),
          to_jsonb(after_row) || jsonb_build_object('shifts_opened', opened));

  insert into public.notifications (user_id, type, title, body, link, company_id)
  select r.employee_id, 'time_off_edited', 'Time off changed',
         public.request_summary('time_off', r.id) || ' was changed by '
           || public.member_name(caller) || ' (now ' || new_status || ').',
         '/time-off', r.company_id
   where r.employee_id <> caller;

  return opened;
end; $$;

revoke all on function public.edit_time_off(uuid, date, date, text, text, text) from public, anon;
grant execute on function public.edit_time_off(uuid, date, date, text, text, text) to authenticated;

-- -------------------------------------------------------------- trades ----

create or replace function public.edit_trade(_trade uuid, _status text)
returns public.shift_trades
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  t public.shift_trades;
  after_row public.shift_trades;
  admin boolean;
  from_shift public.shifts;
  to_shift public.shifts;
  blocker text;
  new_status text := nullif(trim(coalesce(_status, '')), '');
  moved int := 0;
begin
  if caller is null then raise exception 'not authenticated'; end if;

  select * into t from public.shift_trades where id = _trade for update;
  if not found then raise exception 'trade not found'; end if;

  admin := public.is_company_manager(caller, t.company_id);
  if not (admin
          or public.supervises(caller, t.from_employee_id)
          or public.supervises(caller, t.to_employee_id)) then
    raise exception 'only an admin or a supervisor of someone in this trade can edit it';
  end if;

  if new_status not in ('approved', 'denied', 'cancelled') then
    raise exception 'A trade can be set to Approved, Denied or Cancelled.';
  end if;
  if new_status = t.status then return t; end if;
  if new_status = 'approved' and not admin then
    raise exception 'Only an admin can approve a trade.';
  end if;

  if new_status = 'approved' then
    perform public.require_capability(t.company_id, 'shift_trades', 'Shift trades');

    select * into from_shift from public.shifts where id = t.shift_id for update;
    if not found then raise exception 'the shift being traded no longer exists'; end if;
    if from_shift.employee_id is distinct from t.from_employee_id then
      raise exception 'that shift is no longer assigned to the employee who offered it';
    end if;
    if t.to_shift_id is not null then
      select * into to_shift from public.shifts where id = t.to_shift_id for update;
      if not found then raise exception 'the shift offered in return no longer exists'; end if;
      if to_shift.employee_id is distinct from t.to_employee_id then
        raise exception 'the shift offered in return is no longer assigned to that employee';
      end if;
    end if;
    if not public.is_member(t.to_employee_id, t.company_id) then
      raise exception 'Cannot approve: both employees must belong to the same company.';
    end if;

    update public.shifts set employee_id = t.to_employee_id where id = t.shift_id;
    if t.to_shift_id is not null then
      update public.shifts set employee_id = t.from_employee_id where id = t.to_shift_id;
    end if;

    select c.message into blocker
      from public.check_shift_conflicts(t.to_employee_id, from_shift.starts_at, from_shift.ends_at,
                                        from_shift.position_id, from_shift.id) c
     where c.severity = 'error' limit 1;
    if blocker is not null then raise exception 'Cannot approve: %', blocker; end if;

    if t.to_shift_id is not null then
      select c.message into blocker
        from public.check_shift_conflicts(t.from_employee_id, to_shift.starts_at, to_shift.ends_at,
                                          to_shift.position_id, to_shift.id) c
       where c.severity = 'error' limit 1;
      if blocker is not null then raise exception 'Cannot approve: %', blocker; end if;
    end if;
    moved := 1;

  elsif t.status = 'approved' then
    -- Undo the swap for shifts still ahead, if nobody has moved them since.
    select * into from_shift from public.shifts where id = t.shift_id for update;
    if found and from_shift.ends_at > now() then
      if from_shift.employee_id is distinct from t.to_employee_id then
        raise exception 'Can''t undo this trade: the shift % has been reassigned since. Fix it on the schedule.',
          to_char(from_shift.starts_at, 'Mon DD');
      end if;
      update public.shifts set employee_id = t.from_employee_id where id = t.shift_id;
      moved := 1;
    end if;
    if t.to_shift_id is not null then
      select * into to_shift from public.shifts where id = t.to_shift_id for update;
      if found and to_shift.ends_at > now() then
        if to_shift.employee_id is distinct from t.from_employee_id then
          raise exception 'Can''t undo this trade: the shift % has been reassigned since. Fix it on the schedule.',
            to_char(to_shift.starts_at, 'Mon DD');
        end if;
        update public.shifts set employee_id = t.to_employee_id where id = t.to_shift_id;
        moved := 1;
      end if;
    end if;
  end if;

  update public.shift_trades set status = new_status, approval_stage = null
   where id = _trade returning * into after_row;

  insert into public.audit_logs (company_id, actor_id, action, entity_type, entity_id, before, after)
  values (t.company_id, caller, 'shift_trade.edited', 'shift_trade', t.id, to_jsonb(t),
          to_jsonb(after_row) || jsonb_build_object('shifts_moved', moved = 1));

  insert into public.notifications (user_id, type, title, body, link, company_id)
  select u, 'trade_edited', 'Shift trade changed',
         public.request_summary('shift_trade', t.id) || ' was changed to ' || new_status
           || ' by ' || public.member_name(caller) || '.',
         '/trades', t.company_id
    from (values (t.from_employee_id), (t.to_employee_id)) x(u)
   where u <> caller;

  return after_row;
end; $$;

revoke all on function public.edit_trade(uuid, text) from public, anon;
grant execute on function public.edit_trade(uuid, text) to authenticated;

commit;

notify pgrst, 'reload schema';
