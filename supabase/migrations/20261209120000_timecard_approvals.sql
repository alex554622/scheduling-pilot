-- Timecard approval: an admin, or a supervisor allowed to edit a person's
-- timecard, marks that person's pay period (the week or two weeks shown on the
-- Timecards page) as approved, and can take the approval back.
--
-- Run AFTER 20261206120000_position_rules.sql (and so after
-- 20261122130000_multi_company_supervisor_scope.sql and the audit log).
--
-- 1. timecard_approvals: one row per approved period, per person and company.
--    period_start and period_end are the first and last day of the card, both
--    included, as days in the company's time zone. A period runs 1 to 14 days,
--    can't start in the future, and can't overlap another approved period of
--    the same person. Approving is an insert; un-approving deletes the row.
--    Rows are never updated. Every approval and un-approval is in audit_logs
--    (entity 'timecard_approval', action .insert / .delete), with who did it.
--
--    Who may: the same people who may fix the card (can_manage_timecard, as
--    the timecard_notes policy uses it): company admins, super admins, and a
--    supervisor for the people they supervise while the company lets
--    supervisors edit timecards. A supervisor never approves their own card.
--    Reading: the person themselves, their admins and their supervisors.
--
-- 2. An approved period is locked. Adding, changing, moving or deleting a punch
--    on a shift that starts on an approved day is refused, and so is
--    correcting the automatic meal break of such a shift. Un-approve the
--    period first, fix it, and approve it again; both steps are in the audit
--    log. Not locked:
--      * live punches — clocking in or out, or a break, as it happens (a punch
--        inserted at the current time). Someone still on the clock when their
--        period was approved can always clock out;
--      * the database's own jobs and cascades (no signed-in user, or a delete
--        that comes from removing the person or the company);
--      * the employee's own meal-break report, which changes no hours by itself;
--      * notes and OT slips, which are commentary on the card, not its hours.
--    A shift belongs to the day it was clocked in (as on the card), so the
--    clock-out of a shift started on the last night of an approved period is
--    locked too, though it falls on the next day.
--
-- Re-runnable. Paste the whole file into the Studio SQL editor.

begin;

do $$
begin
  if to_regprocedure('public.can_manage_timecard(uuid, uuid)') is null
     or to_regprocedure('public.supervises(uuid, uuid)') is null
     or to_regprocedure('public.is_member(uuid, uuid)') is null
     or to_regprocedure('public.write_audit_log()') is null
     or to_regclass('public.meal_break_adjustments') is null then
    raise exception 'supervisor scope, audit log or position rules migrations are missing; apply those first';
  end if;
end;
$$;

-- ---------------------------------------------------------------- table ----

create table if not exists public.timecard_approvals (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies(id) on delete cascade,
  user_id      uuid not null references auth.users(id) on delete cascade,
  period_start date not null,
  period_end   date not null,
  approved_by  uuid references auth.users(id) on delete set null,
  -- The approver's name when they approved, so the employee's own card (which
  -- can't read the roster) and a card printed after they leave both say who.
  approved_by_name text,
  approved_at  timestamptz not null default now(),
  constraint timecard_approvals_range check (period_end >= period_start and period_end - period_start < 14),
  unique (company_id, user_id, period_start)
);
alter table public.timecard_approvals add column if not exists approved_by_name text;
create index if not exists timecard_approvals_user_idx
  on public.timecard_approvals (user_id, company_id, period_start, period_end);

-- The company's calendar day for an instant.
create or replace function public.company_day(_company uuid, _at timestamptz)
returns date language sql stable security definer set search_path = public
as $$
  select (_at at time zone coalesce(
            (select nullif(c.timezone, '') from public.companies c where c.id = _company), 'UTC'))::date;
$$;
revoke all on function public.company_day(uuid, timestamptz) from public, anon;
grant execute on function public.company_day(uuid, timestamptz) to authenticated;

create or replace function public.timecard_approvals_guard()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'UPDATE' then
    raise exception 'an approval can''t be changed; un-approve the period and approve it again';
  end if;
  if not public.is_member(new.user_id, new.company_id) then
    raise exception 'that person is not in that company';
  end if;
  if new.period_end < new.period_start or new.period_end - new.period_start >= 14 then
    raise exception 'a pay period runs one or two weeks';
  end if;
  if new.period_start > public.company_day(new.company_id, now()) then
    raise exception 'A pay period can''t be approved before it starts.';
  end if;
  if exists (select 1 from public.timecard_approvals a
              where a.user_id = new.user_id and a.company_id = new.company_id
                and a.period_start <= new.period_end and a.period_end >= new.period_start) then
    raise exception 'Part of this pay period is already approved. Un-approve that period first.';
  end if;
  new.approved_by := coalesce(auth.uid(), new.approved_by);
  new.approved_by_name := coalesce(
    (select nullif(trim(p.full_name), '') from public.profiles p where p.id = new.approved_by),
    nullif(trim(new.approved_by_name), ''));
  new.approved_at := now();
  return new;
end; $$;

drop trigger if exists timecard_approvals_guard on public.timecard_approvals;
create trigger timecard_approvals_guard
  before insert or update on public.timecard_approvals
  for each row execute function public.timecard_approvals_guard();

drop trigger if exists trg_audit_timecard_approvals on public.timecard_approvals;
create trigger trg_audit_timecard_approvals
  after insert or update or delete on public.timecard_approvals
  for each row execute function public.write_audit_log('timecard_approval');

alter table public.timecard_approvals enable row level security;
revoke all on public.timecard_approvals from anon;
revoke update on public.timecard_approvals from authenticated;
grant select, insert, delete on public.timecard_approvals to authenticated;
grant all on public.timecard_approvals to service_role;

drop policy if exists timecard_approvals_select on public.timecard_approvals;
create policy timecard_approvals_select on public.timecard_approvals for select to authenticated
  using (
    user_id = auth.uid()
    or public.has_role(auth.uid(), 'super_admin')
    or public.has_role(auth.uid(), 'company_admin', company_id)
    or public.supervises(auth.uid(), user_id)
  );

-- As timecard_notes_manage. supervises() is false for oneself, so a supervisor
-- never approves their own card.
drop policy if exists timecard_approvals_insert on public.timecard_approvals;
create policy timecard_approvals_insert on public.timecard_approvals for insert to authenticated
  with check (
    public.has_role(auth.uid(), 'super_admin')
    or public.has_role(auth.uid(), 'company_admin', company_id)
    or (public.can_manage_timecard(auth.uid(), user_id)
        and user_id <> auth.uid()
        and company_id = public.current_company_id()
        and public.is_member(user_id, company_id))
  );

drop policy if exists timecard_approvals_delete on public.timecard_approvals;
create policy timecard_approvals_delete on public.timecard_approvals for delete to authenticated
  using (
    public.has_role(auth.uid(), 'super_admin')
    or public.has_role(auth.uid(), 'company_admin', company_id)
    or (company_id = public.current_company_id()
        and user_id <> auth.uid()
        and public.can_manage_timecard(auth.uid(), user_id))
  );

-- ------------------------------------------------------------ the lock ----

-- The day the shift holding this punch was clocked in: the punch's own day for
-- a clock-in, else the day of the latest clock-in up to a day before it.
create or replace function public.punch_shift_day(_user uuid, _company uuid, _kind text, _at timestamptz)
returns date language sql stable security definer set search_path = public
as $$
  select public.company_day(_company, coalesce(
    case when _kind = 'in' then _at end,
    (select tp.at from public.time_punches tp
      where tp.user_id = _user and tp.company_id = _company and tp.kind = 'in'
        and tp.at <= _at and tp.at > _at - interval '24 hours'
      order by tp.at desc limit 1),
    _at));
$$;
revoke all on function public.punch_shift_day(uuid, uuid, text, timestamptz) from public, anon, authenticated;

create or replace function public.timecard_day_approved(_user uuid, _company uuid, _day date)
returns boolean language sql stable security definer set search_path = public
as $$
  select exists (select 1 from public.timecard_approvals a
                  where a.user_id = _user and a.company_id = _company
                    and _day between a.period_start and a.period_end);
$$;
revoke all on function public.timecard_day_approved(uuid, uuid, date) from public, anon;
grant execute on function public.timecard_day_approved(uuid, uuid, date) to authenticated;

create or replace function public.lock_approved_punches()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  -- The database's own jobs, and deletes cascading from a person or company.
  if auth.uid() is null or pg_trigger_depth() > 1 then return coalesce(new, old); end if;
  -- A punch made as it happens.
  if tg_op = 'INSERT' and new.at >= now() - interval '5 minutes' then return new; end if;

  if tg_op in ('UPDATE', 'DELETE')
     and public.timecard_day_approved(old.user_id, old.company_id,
           public.punch_shift_day(old.user_id, old.company_id, old.kind, old.at)) then
    raise exception 'This pay period is approved. Un-approve it before changing its punches.';
  end if;
  if tg_op in ('INSERT', 'UPDATE')
     and public.timecard_day_approved(new.user_id, new.company_id,
           public.punch_shift_day(new.user_id, new.company_id, new.kind, new.at)) then
    raise exception 'This pay period is approved. Un-approve it before changing its punches.';
  end if;
  return coalesce(new, old);
end; $$;

drop trigger if exists lock_approved_punches on public.time_punches;
create trigger lock_approved_punches
  before insert or update or delete on public.time_punches
  for each row execute function public.lock_approved_punches();

-- A manager's meal-break correction changes the hours; the employee's report
-- does not.
create or replace function public.lock_approved_meal_deductions()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  p public.time_punches;
begin
  if auth.uid() is null or pg_trigger_depth() > 1 then return coalesce(new, old); end if;
  if tg_op = 'DELETE' then return old; end if;
  if tg_op = 'UPDATE' and new.deduct_minutes is not distinct from old.deduct_minutes then return new; end if;
  if tg_op = 'INSERT' and new.deduct_minutes is null and new.decided_by is null then return new; end if;
  select * into p from public.time_punches where id = new.in_punch_id;
  if p.id is not null
     and public.timecard_day_approved(p.user_id, p.company_id, public.company_day(p.company_id, p.at)) then
    raise exception 'This pay period is approved. Un-approve it before changing its punches.';
  end if;
  return new;
end; $$;

drop trigger if exists lock_approved_meal_deductions on public.meal_break_adjustments;
create trigger lock_approved_meal_deductions
  before insert or update or delete on public.meal_break_adjustments
  for each row execute function public.lock_approved_meal_deductions();

commit;

notify pgrst, 'reload schema';
