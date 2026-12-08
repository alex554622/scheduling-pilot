-- Take one day out of a time-off request, approved or not.
--
-- remove_time_off_day(_request, _day) returns the id of the second request
-- when the day split the range in two, otherwise null.
--
--   the request is that one day only     it is cancelled
--   the day is its first or last day     the range is shortened by that day
--   the day is in the middle             the request keeps the days before it,
--                                        and a new request with the same type,
--                                        note and status takes the days after
--
-- Who: the same people as edit_time_off - a company admin, or a supervisor of
-- the person. The schedule's Vacation cells use it ("Remove this day").
--
-- Shifts opened when the request was approved are not handed back, as with
-- edit_time_off: someone may have picked them up. The edit goes in audit_logs
-- ('time_off.day_removed', the row before and after, plus the new row when it
-- split) and the person is told.
--
-- Run after 20261223120000_edit_answered_requests.sql.
-- Re-runnable; applied by hand in Studio.
--
-- Rollback:
--   drop function if exists public.remove_time_off_day(uuid, date);
--   notify pgrst, 'reload schema';

begin;

create or replace function public.remove_time_off_day(_request uuid, _day date)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  r public.time_off_requests;
  after_row public.time_off_requests;
  second_row public.time_off_requests;
begin
  if caller is null then raise exception 'not authenticated'; end if;

  select * into r from public.time_off_requests where id = _request for update;
  if not found then raise exception 'request not found'; end if;

  if not (public.is_company_manager(caller, r.company_id)
          or public.supervises(caller, r.employee_id)) then
    raise exception 'only an admin or a supervisor of this person can edit this request';
  end if;
  if r.status in ('denied', 'cancelled') then
    raise exception 'This time off was already withdrawn.';
  end if;
  if _day is null or _day < r.start_date or _day > r.end_date then
    raise exception 'That day is not part of this time off.';
  end if;

  if r.start_date = r.end_date then
    update public.time_off_requests
       set status = 'cancelled', approval_stage = null
     where id = r.id returning * into after_row;
  elsif _day = r.start_date then
    update public.time_off_requests set start_date = _day + 1
     where id = r.id returning * into after_row;
  elsif _day = r.end_date then
    update public.time_off_requests set end_date = _day - 1
     where id = r.id returning * into after_row;
  else
    update public.time_off_requests set end_date = _day - 1
     where id = r.id returning * into after_row;
    -- Written as the definer, so the insert guard leaves the status alone; an
    -- approved half is not routed for approval again.
    insert into public.time_off_requests
      (company_id, employee_id, start_date, end_date, kind, note, status, approval_stage)
    values
      (r.company_id, r.employee_id, _day + 1, r.end_date, r.kind, r.note, r.status, r.approval_stage)
    returning * into second_row;
  end if;

  insert into public.audit_logs (company_id, actor_id, action, entity_type, entity_id, before, after)
  values (r.company_id, caller, 'time_off.day_removed', 'time_off', r.id, to_jsonb(r),
          to_jsonb(after_row)
            || jsonb_build_object('removed_day', _day)
            || case when second_row.id is null then '{}'::jsonb
                    else jsonb_build_object('split_into', to_jsonb(second_row)) end);

  insert into public.notifications (user_id, type, title, body, link, company_id)
  select r.employee_id, 'time_off_edited', 'Time off changed',
         public.request_summary('time_off', r.id) || ': '
           || to_char(_day, 'Mon DD') || ' was taken out by ' || public.member_name(caller) || '.',
         '/time-off', r.company_id
   where r.employee_id <> caller;

  return second_row.id;
end; $$;

revoke all on function public.remove_time_off_day(uuid, date) from public, anon;
grant execute on function public.remove_time_off_day(uuid, date) to authenticated;

commit;

notify pgrst, 'reload schema';
