-- Preset holidays. On a holiday, a timecard day counts by itself:
--   * scheduled but no clock-in  -> "Holiday", for the scheduled hours
--   * clocked in                 -> "Holiday Worked= OH", for the hours worked
-- A pay type set by hand on the day still wins. The app works this out when
-- it reads the card; nothing is written to timecard_day_codes.
--
-- position_id null = the whole company; otherwise only people in that
-- position. Only company admins (and super admins) add or remove holidays;
-- everyone in the company can read them so their own card adds up.

begin;

create table if not exists public.company_holidays (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  day date not null,
  name text not null check (length(trim(name)) between 1 and 80),
  position_id uuid references public.positions(id) on delete cascade,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
create unique index if not exists company_holidays_unique
  on public.company_holidays (company_id, day, coalesce(position_id, '00000000-0000-0000-0000-000000000000'::uuid));
create index if not exists company_holidays_company_day on public.company_holidays (company_id, day);
alter table public.company_holidays enable row level security;

drop policy if exists company_holidays_view on public.company_holidays;
create policy company_holidays_view on public.company_holidays for select to authenticated
  using (
    public.is_member(auth.uid(), company_id)
    or public.has_role(auth.uid(), 'super_admin')
    or public.has_role(auth.uid(), 'company_admin', company_id)
  );

drop policy if exists company_holidays_manage on public.company_holidays;
create policy company_holidays_manage on public.company_holidays for all to authenticated
  using (
    public.has_role(auth.uid(), 'super_admin')
    or public.has_role(auth.uid(), 'company_admin', company_id)
  )
  with check (
    public.has_role(auth.uid(), 'super_admin')
    or public.has_role(auth.uid(), 'company_admin', company_id)
  );

grant select, insert, update, delete on public.company_holidays to authenticated;
grant all on public.company_holidays to service_role;

commit;

notify pgrst, 'reload schema';
