-- Assignments picked at clock-in.
--
-- Company rules → "Ask for an assignment at clock-in" (settings key
-- ask_assignment_at_clock_in). When it is on, the time clock asks the person
-- to pick one of the company's assignments before clocking in, and the pick
-- goes on that day of their timecard as a note: "Assignment: <name>".
--
--   clock_assignments           the company's list; admins add and remove.
--   time_punches.assignment     the name picked, kept on the clock-in.
--   set_punch_assignment()      called right after clock_punch, like
--                               set_punch_location(); writes both.
--
-- Removing an assignment from the list leaves past notes and punches alone:
-- they keep the name as text.
--
-- Run after 20261225120000_unique_company_names.sql.
-- Re-runnable; applied by hand in Studio.

begin;

create table if not exists public.clock_assignments (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  name text not null check (length(trim(name)) between 1 and 80),
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
create unique index if not exists clock_assignments_name_unique
  on public.clock_assignments (company_id, lower(trim(name)));
create index if not exists clock_assignments_company_idx
  on public.clock_assignments (company_id, sort_order);
alter table public.clock_assignments enable row level security;

-- Everyone in the company reads the list: it is the clock-in picker.
drop policy if exists clock_assignments_view on public.clock_assignments;
create policy clock_assignments_view on public.clock_assignments for select to authenticated
  using (
    public.is_member(auth.uid(), company_id)
    or public.has_role(auth.uid(), 'super_admin')
  );

-- Admins change it.
drop policy if exists clock_assignments_manage on public.clock_assignments;
create policy clock_assignments_manage on public.clock_assignments for all to authenticated
  using (
    public.has_role(auth.uid(), 'super_admin')
    or public.has_role(auth.uid(), 'company_admin', company_id)
  )
  with check (
    public.has_role(auth.uid(), 'super_admin')
    or public.has_role(auth.uid(), 'company_admin', company_id)
  );

grant select, insert, update, delete on public.clock_assignments to authenticated;
grant all on public.clock_assignments to service_role;

alter table public.time_punches add column if not exists assignment text;

-- File the assignment on the clock-in the caller just made, and note it on
-- that day of their timecard.
create or replace function public.set_punch_assignment(_punch uuid, _assignment uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  p public.time_punches;
  a public.clock_assignments;
  tz text;
  day date;
begin
  if uid is null then raise exception 'not authenticated'; end if;

  select * into p from public.time_punches where id = _punch for update;
  if p.id is null then raise exception 'punch not found'; end if;
  if p.user_id <> uid then raise exception 'you can only change your own time'; end if;
  if p.kind <> 'in' then raise exception 'an assignment goes on a clock-in'; end if;
  -- Only the clock-in just made, not one from another day.
  if p.created_at < now() - interval '15 minutes' then
    raise exception 'pick the assignment when you clock in';
  end if;
  -- Once per clock-in, so a retry doesn't add a second note.
  if p.assignment is not null then return; end if;

  select * into a from public.clock_assignments
   where id = _assignment and company_id = p.company_id;
  if a.id is null then raise exception 'that assignment is not in this company'; end if;

  update public.time_punches set assignment = a.name where id = p.id;

  select coalesce(nullif(c.timezone, ''), 'UTC') into tz from public.companies c where c.id = p.company_id;
  day := (p.at at time zone tz)::date;

  insert into public.timecard_notes (company_id, user_id, note_date, note, kind, created_by, author_name)
  values (p.company_id, uid, day, 'Assignment: ' || a.name, 'day', uid, public.member_name(uid));
end; $$;

revoke all on function public.set_punch_assignment(uuid, uuid) from public, anon;
grant execute on function public.set_punch_assignment(uuid, uuid) to authenticated;

commit;

notify pgrst, 'reload schema';
