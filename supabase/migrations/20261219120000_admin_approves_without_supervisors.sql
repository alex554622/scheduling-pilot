-- An admin can give the final answer on a request at any time.
--
-- Two parts. First, a request with no supervisor on it goes to the admins
-- straight away (below). Second, an admin may approve even while a supervisor
-- is still to answer: the supervisors skipped are logged and told (see "admin
-- may skip supervisors" further down). Supervisors still answer as before
-- while the admin has not.
--
-- A request goes to the supervisors who cover the employee's department. When
-- there are none (a department without a supervisor, or a company with only
-- admins and employees), 20261128120000_request_approval_chain.sql already
-- skips that step: route_request() marks the request approval_stage = 'admin'
-- and decide_time_off() / approve_trade() let an admin approve it.
--
-- A pending request can still end up with no stage at all, for example one
-- made while the routing trigger was missing on the server. Such a request
-- waited on nobody, but the app read "no stage" as "not the admin's turn yet"
-- and gave the admin no Approve button. This:
--
--   * lets advance_stalled_requests() route those properly: to the
--     department's supervisors if it has any, else straight to the admins;
--   * puts the time-off routing trigger back, in case it is missing;
--   * runs the fix once over every company, so nothing pending stays stuck.
--
-- Run after 20261128120000_request_approval_chain.sql. Re-runnable; applied by
-- hand in Studio.

begin;

create or replace function public.advance_stalled_requests(_company uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  rid uuid;
begin
  -- Never routed: route it now — to its supervisors if it has any, else to
  -- the admins. Skipping the routing would skip supervisors who do exist.
  for rid in select r.id from public.time_off_requests r
              where r.company_id = _company and r.status = 'pending' and r.approval_stage is null
  loop
    perform public.route_request('time_off', rid);
  end loop;
  for rid in select t.id from public.shift_trades t
              where t.company_id = _company and t.status = 'pending_supervisor' and t.approval_stage is null
  loop
    perform public.route_request('shift_trade', rid);
  end loop;

  -- Waiting on supervisors who are no longer there: on to the admins.
  for rid in select r.id from public.time_off_requests r
              where r.company_id = _company and r.status = 'pending'
                and r.approval_stage = 'supervisors'
  loop
    if not exists (select 1 from public.outstanding_supervisors('time_off', rid)) then
      update public.time_off_requests set approval_stage = 'admin' where id = rid;
      perform public.notify_company_admins(_company, 'approval_needed', 'Final approval needed',
        public.request_summary('time_off', rid) || ' is ready for your final approval.', '/time-off');
    end if;
  end loop;

  for rid in select t.id from public.shift_trades t
              where t.company_id = _company and t.status = 'pending_supervisor'
                and t.approval_stage = 'supervisors'
  loop
    if not exists (select 1 from public.outstanding_supervisors('shift_trade', rid)) then
      update public.shift_trades set approval_stage = 'admin' where id = rid;
      perform public.notify_company_admins(_company, 'approval_needed', 'Final approval needed',
        public.request_summary('shift_trade', rid) || ' is ready for your final approval.', '/trades');
    end if;
  end loop;
end; $$;

-- A new time-off request goes to its supervisors, or straight to the admins
-- when it has none. Same as 20261128120000; re-created in case it is missing.
create or replace function public.time_off_route_on_insert()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if new.status = 'pending' then
    perform public.route_request('time_off', new.id);
  end if;
  return null;
end; $$;

drop trigger if exists time_off_route_on_insert on public.time_off_requests;
create trigger time_off_route_on_insert
  after insert on public.time_off_requests
  for each row execute function public.time_off_route_on_insert();

-- Route anything pending that never was, and move on anything waiting on
-- supervisors who are gone.
do $$
declare
  cid uuid;
begin
  for cid in
    select company_id from public.time_off_requests
     where status = 'pending' and approval_stage is distinct from 'admin'
    union
    select company_id from public.shift_trades
     where status = 'pending_supervisor' and approval_stage is distinct from 'admin'
  loop
    perform public.advance_stalled_requests(cid);
  end loop;
end $$;

-- ---------------------------------------- admin may skip supervisors ----
--
-- An admin's final answer no longer waits for the supervisors. They may
-- approve a request (or a trade) while a supervisor is still to answer; the
-- supervisors who were skipped are named in the audit log and told the
-- outcome, as everyone on a request is. Otherwise these are unchanged from
-- 20261128120000_request_approval_chain.sql.

create or replace function public.decide_time_off(
  _request uuid, _approve boolean, _comment text default null
) returns int
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  r public.time_off_requests;
  tz text;
  opened int := 0;
  waiting text;
  note text := nullif(trim(coalesce(_comment, '')), '');
begin
  if caller is null then raise exception 'not authenticated'; end if;

  select * into r from public.time_off_requests where id = _request for update;
  if not found then raise exception 'request not found'; end if;
  if not public.is_company_manager(caller, r.company_id) then
    raise exception 'only a company admin gives the final answer';
  end if;
  if r.status <> 'pending' then raise exception 'this request has already been answered'; end if;

  -- An admin may answer before the supervisors have. Whoever was still to
  -- answer is named in the audit log; record_admin_decision tells them.
  select string_agg(public.member_name(o), ', ') into waiting
    from public.outstanding_supervisors('time_off', _request) o;
  if waiting is not null then
    insert into public.audit_logs (company_id, actor_id, action, entity_type, entity_id, after)
    values (r.company_id, caller, 'time_off.admin_skipped_supervisors', 'time_off', _request,
            jsonb_build_object('waiting_on', waiting, 'approved', _approve));
  end if;

  update public.time_off_requests
     set status = case when _approve then 'approved' else 'denied' end,
         approval_stage = null
   where id = _request;

  if _approve then
    select coalesce(c.timezone, 'UTC') into tz from public.companies c where c.id = r.company_id;

    update public.shifts sh
       set employee_id = null
     where sh.employee_id = r.employee_id
       and sh.company_id = r.company_id
       and sh.ends_at > now()
       and (sh.starts_at at time zone tz)::date <= r.end_date
       and (sh.ends_at   at time zone tz)::date >= r.start_date;
    get diagnostics opened = row_count;
  end if;

  perform public.record_admin_decision('time_off', _request, r.company_id, _approve, note);
  return opened;
end; $$;

-- ---------------------------------------------------- admin: trade final ----


create or replace function public.approve_trade(
  _trade uuid, _approve boolean, _comment text default null
) returns public.shift_trades
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  t public.shift_trades;
  from_shift public.shifts;
  to_shift public.shifts;
  blocker text;
  waiting text;
  note text := nullif(trim(coalesce(_comment, '')), '');
begin
  if caller is null then raise exception 'not authenticated'; end if;

  select * into t from public.shift_trades where id = _trade for update;
  if not found then raise exception 'trade not found'; end if;
  if not public.is_company_manager(caller, t.company_id) then
    raise exception 'only a company admin gives the final answer';
  end if;
  if t.status <> 'pending_supervisor' then
    raise exception 'this trade is not waiting for approval';
  end if;

  perform public.require_capability(t.company_id, 'shift_trades', 'Shift trades');

  if not _approve then
    update public.shift_trades set status = 'denied', approval_stage = null
     where id = _trade returning * into t;
    perform public.record_admin_decision('shift_trade', _trade, t.company_id, false, note);
    return t;
  end if;

  -- An admin may approve before the supervisors have; see decide_time_off.
  select string_agg(public.member_name(o), ', ') into waiting
    from public.outstanding_supervisors('shift_trade', _trade) o;
  if waiting is not null then
    insert into public.audit_logs (company_id, actor_id, action, entity_type, entity_id, after)
    values (t.company_id, caller, 'shift_trade.admin_skipped_supervisors', 'shift_trade', _trade,
            jsonb_build_object('waiting_on', waiting, 'approved', true));
  end if;

  select * into from_shift from public.shifts where id = t.shift_id for update;
  if not found then raise exception 'the shift being traded no longer exists'; end if;

  -- The roster can move between proposing and approving, so confirm the shift
  -- is still the proposer's rather than trusting what was true last week.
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

  -- Swap first, then validate the result.
  update public.shifts set employee_id = t.to_employee_id where id = t.shift_id;
  if t.to_shift_id is not null then
    update public.shifts set employee_id = t.from_employee_id where id = t.to_shift_id;
  end if;

  -- Refuse anything the scheduler itself would refuse. Warnings are advisory
  -- and pass; only a hard error blocks the swap (and undoes the updates above).
  select c.message into blocker
    from public.check_shift_conflicts(t.to_employee_id, from_shift.starts_at, from_shift.ends_at,
                                      from_shift.position_id, from_shift.id) c
   where c.severity = 'error'
   limit 1;
  if blocker is not null then
    raise exception 'Cannot approve: %', blocker;
  end if;

  if t.to_shift_id is not null then
    select c.message into blocker
      from public.check_shift_conflicts(t.from_employee_id, to_shift.starts_at, to_shift.ends_at,
                                        to_shift.position_id, to_shift.id) c
     where c.severity = 'error'
     limit 1;
    if blocker is not null then
      raise exception 'Cannot approve: %', blocker;
    end if;
  end if;

  update public.shift_trades set status = 'approved', approval_stage = null
   where id = _trade returning * into t;

  insert into public.audit_logs (company_id, actor_id, action, entity_type, entity_id, after)
  values (t.company_id, caller, 'shift_trade.approved', 'shift_trade', t.id,
          jsonb_build_object('shift_id', t.shift_id, 'to_shift_id', t.to_shift_id,
                             'from_employee', t.from_employee_id, 'to_employee', t.to_employee_id));

  perform public.record_admin_decision('shift_trade', _trade, t.company_id, true, note);
  return t;
end; $$;

commit;

notify pgrst, 'reload schema';
