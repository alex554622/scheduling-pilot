-- A pay type on each day of a time card.
--
-- An admin or supervisor picks a pay code on a day's line ("Regular
-- Earnings= P", "Brevmnt=BV", "Sick") and that day's hours count under it.
-- The Notes section at the foot of the card then shows only the breakdown:
-- each code and its hours for the period.
--
--   day       the card's day, as the timecard groups punches (the day the
--             shift was clocked in on)
--   pay_code  the code as picked from the company's list (see pay_codes)
--   hours     null: the hours worked that day, read live from the punches, so
--             a corrected punch moves the total with it. Set only for a day
--             with nothing punched (a Bereavement or Sick day), where there
--             are no worked hours to count.
--
-- One code per person per day. The pay-code notes from 20261217120000 stay
-- readable and still count in the breakdown; new codes go on the day.
--
-- Who can see and change it follows timecard_notes exactly: the person reads
-- their own; admins, and supervisors who may manage that person's timecard,
-- change it.
--
-- Run after 20261218120000_company_pay_codes.sql. Re-runnable; applied by
-- hand in Studio.

begin;

create table if not exists public.timecard_day_codes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  day date not null,
  pay_code text not null check (length(trim(pay_code)) between 1 and 80),
  hours numeric(5, 2) check (hours is null or (hours > 0 and hours <= 24)),
  set_by uuid default auth.uid() references auth.users(id) on delete set null,
  updated_at timestamptz not null default now(),
  unique (user_id, day)
);
create index if not exists timecard_day_codes_company_idx on public.timecard_day_codes(company_id, day);
alter table public.timecard_day_codes enable row level security;

drop policy if exists timecard_day_codes_view on public.timecard_day_codes;
create policy timecard_day_codes_view on public.timecard_day_codes for select to authenticated
  using (
    (user_id = auth.uid() and company_id = public.current_company_id())
    or public.has_role(auth.uid(), 'super_admin')
    or public.has_role(auth.uid(), 'company_admin', company_id)
    or (company_id = public.current_company_id() and public.supervises(auth.uid(), user_id))
  );

drop policy if exists timecard_day_codes_manage on public.timecard_day_codes;
create policy timecard_day_codes_manage on public.timecard_day_codes for all to authenticated
  using (
    public.has_role(auth.uid(), 'super_admin')
    or public.has_role(auth.uid(), 'company_admin', company_id)
    or (company_id = public.current_company_id() and public.can_manage_timecard(auth.uid(), user_id))
  )
  with check (
    public.has_role(auth.uid(), 'super_admin')
    or public.has_role(auth.uid(), 'company_admin', company_id)
    or (public.can_manage_timecard(auth.uid(), user_id)
        and company_id = public.current_company_id()
        and public.is_member(user_id, company_id))
  );

grant select, insert, update, delete on public.timecard_day_codes to authenticated;
grant all on public.timecard_day_codes to service_role;

commit;

notify pgrst, 'reload schema';
