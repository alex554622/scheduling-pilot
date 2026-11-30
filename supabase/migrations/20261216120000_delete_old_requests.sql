-- Delete old time-off requests and shift trades.
--
-- delete_requests(_type, _ids) deletes the rows the caller may delete and
-- skips the rest, returning how many went. Each deletion is written to
-- audit_logs with the row as it was, and its approval trail goes with it.
--
-- Who may delete what:
--
--   time off, denied or cancelled
--       the employee, a supervisor of theirs, or an admin
--   time off, approved or pending, whose last day is before today
--       an admin only (an approved one also leaves the person's timecards)
--   time off still current or ahead and not finished
--       nobody: it is withdrawn or denied the normal way first
--
--   shift trade, declined / denied / cancelled / approved, or whose shift has
--   ended or is gone
--       either person in it, a supervisor of either, or an admin
--
-- Deleting an approved trade changes no shifts: approval already moved them.
--
-- Run after 20261215120000_shift_position_follows_employee_and_training.sql.
-- Re-runnable; applied by hand in Studio.

begin;

create or replace function public.delete_requests(_type text, _ids uuid[])
returns integer
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  r public.time_off_requests;
  tr public.shift_trades;
  today date;
  admin boolean;
  finished boolean;
  done integer := 0;
  rid uuid;
begin
  if caller is null then raise exception 'not authenticated'; end if;
  if _type not in ('time_off', 'shift_trade') then
    raise exception 'unknown request type: %', _type;
  end if;

  foreach rid in array coalesce(_ids, '{}'::uuid[]) loop
    if _type = 'time_off' then
      select * into r from public.time_off_requests t where t.id = rid for update;
      continue when not found;

      admin := public.is_company_manager(caller, r.company_id);
      select coalesce((now() at time zone coalesce(nullif(c.timezone, ''), 'UTC'))::date, current_date)
        into today from public.companies c where c.id = r.company_id;
      finished := r.status in ('denied', 'cancelled');

      continue when not (
        (finished and (admin
                       or r.employee_id = caller
                       or public.supervises(caller, r.employee_id)))
        or (admin and r.status in ('approved', 'pending') and r.end_date < today)
      );

      delete from public.request_approvals a
       where a.request_type = 'time_off' and a.request_id = r.id;
      delete from public.time_off_requests t where t.id = r.id;
      insert into public.audit_logs (company_id, actor_id, action, entity_type, entity_id, before)
      values (r.company_id, caller, 'time_off.deleted', 'time_off', r.id, to_jsonb(r));
      done := done + 1;

    else
      select * into tr from public.shift_trades t where t.id = rid for update;
      continue when not found;

      admin := public.is_company_manager(caller, tr.company_id);
      finished := tr.status in ('declined', 'denied', 'cancelled', 'approved')
        or not exists (select 1 from public.shifts s
                        where s.id = tr.shift_id and s.ends_at > now());

      continue when not (
        finished and (admin
                      or caller in (tr.from_employee_id, tr.to_employee_id)
                      or public.supervises(caller, tr.from_employee_id)
                      or public.supervises(caller, tr.to_employee_id))
      );

      delete from public.request_approvals a
       where a.request_type = 'shift_trade' and a.request_id = tr.id;
      delete from public.shift_trades t where t.id = tr.id;
      insert into public.audit_logs (company_id, actor_id, action, entity_type, entity_id, before)
      values (tr.company_id, caller, 'shift_trade.deleted', 'shift_trade', tr.id, to_jsonb(tr));
      done := done + 1;
    end if;
  end loop;

  return done;
end;
$$;

revoke all on function public.delete_requests(text, uuid[]) from public, anon;
grant execute on function public.delete_requests(text, uuid[]) to authenticated;

commit;

notify pgrst, 'reload schema';
