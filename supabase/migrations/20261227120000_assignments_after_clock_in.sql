-- Clock-in assignments, second pass.
--
--   * A position can have its own assignments (clock_assignments.position_id).
--     People in a position that has its own list pick from that list; everyone
--     else picks from the company's list (position_id null).
--   * The switch can be set per position too (Position rules → "Ask for an
--     assignment after clock-in", key ask_assignment_at_clock_in, merged by
--     member_rules() like the other position rules). Nothing to add for that.
--   * The assignment is picked after clocking in, any time while that stretch
--     is still open, and can be changed until clock-out.
--   * The timecard reads it from the clock-in and shows it on that day with
--     the stretch's hours ("Assignment: Patrol · 6h 00m"), so it no longer
--     writes a separate note. The notes the first version wrote are removed,
--     since the card now shows the same thing with the hours.
--
-- Run after 20261226120000_clock_in_assignments.sql.
-- Re-runnable; applied by hand in Studio.

begin;

alter table public.clock_assignments
  add column if not exists position_id uuid references public.positions(id) on delete cascade;

drop index if exists public.clock_assignments_name_unique;
create unique index if not exists clock_assignments_name_unique2
  on public.clock_assignments (
    company_id,
    coalesce(position_id, '00000000-0000-0000-0000-000000000000'::uuid),
    lower(trim(name))
  );

-- The assignments a person picks from: their position's own list when it has
-- one, the company's list otherwise.
create or replace function public.assignments_for(_user uuid, _company uuid)
returns setof public.clock_assignments
language sql stable security definer set search_path = public
as $$
  with pos as (
    select m.position_id from public.company_memberships m
     where m.user_id = _user and m.company_id = _company
     limit 1
  ), own as (
    select a.* from public.clock_assignments a, pos
     where a.company_id = _company and a.position_id = pos.position_id
  )
  select * from own
  union all
  select a.* from public.clock_assignments a
   where a.company_id = _company and a.position_id is null
     and not exists (select 1 from own)
  order by sort_order, name;
$$;

revoke all on function public.assignments_for(uuid, uuid) from public, anon;
grant execute on function public.assignments_for(uuid, uuid) to authenticated;

-- My assignments in my current company, for the time clock.
create or replace function public.my_assignments()
returns setof public.clock_assignments
language sql stable security definer set search_path = public
as $$
  select * from public.assignments_for(auth.uid(), public.current_company_id());
$$;

revoke all on function public.my_assignments() from public, anon;
grant execute on function public.my_assignments() to authenticated;

-- Pick or change the assignment of the stretch the caller is on.
create or replace function public.set_punch_assignment(_punch uuid, _assignment uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  p public.time_punches;
  a public.clock_assignments;
begin
  if uid is null then raise exception 'not authenticated'; end if;

  select * into p from public.time_punches where id = _punch for update;
  if p.id is null then raise exception 'punch not found'; end if;
  if p.user_id <> uid then raise exception 'you can only change your own time'; end if;
  if p.kind <> 'in' then raise exception 'an assignment goes on a clock-in'; end if;
  -- Only the stretch they are on now: no clock-in or clock-out after it.
  if exists (
    select 1 from public.time_punches q
     where q.user_id = uid and q.company_id = p.company_id
       and q.kind in ('in', 'out')
       and (q.at, q.created_at, q.id) > (p.at, p.created_at, p.id)
  ) then
    raise exception 'That shift is over. Ask an admin to change its assignment.';
  end if;

  select * into a from public.assignments_for(uid, p.company_id) x where x.id = _assignment;
  if a.id is null then raise exception 'That assignment isn''t one you can pick.'; end if;

  update public.time_punches set assignment = a.name where id = p.id;
end; $$;

revoke all on function public.set_punch_assignment(uuid, uuid) from public, anon;
grant execute on function public.set_punch_assignment(uuid, uuid) to authenticated;

-- The first version's notes: the card shows the assignment with its hours now.
delete from public.timecard_notes n
 where n.kind = 'day'
   and n.note like 'Assignment: %'
   and n.created_by = n.user_id
   and exists (select 1 from public.time_punches p
                where p.user_id = n.user_id
                  and p.assignment = substr(n.note, length('Assignment: ') + 1));

commit;

notify pgrst, 'reload schema';
