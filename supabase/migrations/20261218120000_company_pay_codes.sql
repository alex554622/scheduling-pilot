-- Each company's own list of pay codes for timecard notes.
--
-- 20261217120000_timecard_pay_codes.sql let a note carry a pay code from a
-- list built into the app. This makes the list the company's: admins and
-- supervisors add and remove codes from the timecard's Notes section.
--
--   category    'time_off' or 'pay_category' — the dropdown's two groups
--   label       the code as it shows and prints, e.g. 'Brevmnt=BV'
--   sort_order  the order in the dropdown
--
-- A company with no rows sees the app's standard list (the PD scheduling
-- sheet). The first change saves that list here with the change applied, so
-- nothing is written for a company until someone edits its codes.
--
-- Removing a code leaves the notes already filed under it alone: a note keeps
-- the code as text, so old cards still read and total the same.
--
-- Run after 20261217120000_timecard_pay_codes.sql. Re-runnable; applied by
-- hand in Studio.

begin;

create table if not exists public.pay_codes (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  category text not null check (category in ('time_off', 'pay_category')),
  label text not null check (length(trim(label)) between 1 and 80),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (company_id, category, label)
);
create index if not exists pay_codes_company_idx on public.pay_codes(company_id, category, sort_order);
alter table public.pay_codes enable row level security;

-- Anyone in the company can read the list; the dropdown is on every card.
drop policy if exists pay_codes_view on public.pay_codes;
create policy pay_codes_view on public.pay_codes for select to authenticated
  using (
    public.is_member(auth.uid(), company_id)
    or public.has_role(auth.uid(), 'super_admin')
  );

-- Only admins and supervisors change it.
drop policy if exists pay_codes_manage on public.pay_codes;
create policy pay_codes_manage on public.pay_codes for all to authenticated
  using (
    public.has_role(auth.uid(), 'super_admin')
    or public.has_role(auth.uid(), 'company_admin', company_id)
    or public.is_supervisor(auth.uid(), company_id)
  )
  with check (
    public.has_role(auth.uid(), 'super_admin')
    or public.has_role(auth.uid(), 'company_admin', company_id)
    or public.is_supervisor(auth.uid(), company_id)
  );

grant select, insert, update, delete on public.pay_codes to authenticated;
grant all on public.pay_codes to service_role;

commit;

notify pgrst, 'reload schema';
