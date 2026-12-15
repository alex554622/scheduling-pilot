-- Stop copying one company's details onto the shared profile.
--
-- HOW TO APPLY: open Studio (supabase.schedulingpilot.com) -> SQL editor,
-- check you are in the scheduling-pilot project
-- (select string_agg(name, ', ') from public.companies shows your companies),
-- paste this whole file and press Run. It is safe to run again.
-- Run after 20270104120000_company_isolation.sql.
--
-- The bug: a person's profile is shared by every company they belong to, and
-- it carried a copy of their details in the company they last selected: job
-- title, position, department, employee code, weekly hour limit and active
-- flag. An admin in company B looking at that person read company A's
-- details.
--
-- Those details live per company in company_memberships, and the app reads
-- them from there (the company_members view), so the copy is no longer
-- needed. From now on the profile holds none of them: the title, position,
-- department and code are empty, the weekly limit is the default 40 and the
-- active flag is on, for everyone.
--
-- Older app builds still on phones may write those fields on the profile.
-- Such a write still reaches the person's membership in the company the
-- profile points at, as before, but only for the fields that actually
-- changed, so a blank sent back by an old form never wipes a real value. The
-- profile itself stays empty.
--
-- Nothing in company_memberships is changed by this file.

begin;

-- ------------------------------------------- profile -> membership --

create or replace function public.profiles_membership_mirror()
returns trigger language plpgsql security definer set search_path = public
as $$
declare
  m public.company_memberships;
  admin boolean;
begin
  if new.company_id is distinct from old.company_id then
    if new.company_id is not null then
      select * into m from public.company_memberships
       where user_id = new.id and company_id = new.company_id;
      if m.id is null or m.status <> 'active' then
        raise exception 'not an active member of that company';
      end if;
    end if;
  elsif pg_trigger_depth() <= 1 and new.company_id is not null then
    -- An older app build writing per-company fields: send what changed to
    -- the membership in the company this profile points at.
    admin := auth.uid() is null
             or public.has_role(auth.uid(), 'company_admin'::public.app_role, new.company_id)
             or public.has_role(auth.uid(), 'super_admin'::public.app_role);
    if admin then
      update public.company_memberships
         set department_id    = case when new.department_id is distinct from old.department_id
                                     then new.department_id else department_id end,
             position         = case when new.position is distinct from old.position
                                     then new.position else position end,
             position_id      = case when new.position_id is distinct from old.position_id
                                     then new.position_id else position_id end,
             employee_code    = case when new.employee_code is distinct from old.employee_code
                                     then new.employee_code else employee_code end,
             max_weekly_hours = case when new.max_weekly_hours is distinct from old.max_weekly_hours
                                     then new.max_weekly_hours else max_weekly_hours end,
             is_active        = case when new.is_active is distinct from old.is_active
                                     then new.is_active else is_active end
       where user_id = new.id and company_id = new.company_id;
    elsif new.id = auth.uid() and new.position is distinct from old.position then
      -- An employee may still change their own job title, as before.
      update public.company_memberships set position = new.position
       where user_id = new.id and company_id = new.company_id;
    end if;
  end if;

  -- The profile itself never keeps a company's details.
  new.department_id    := null;
  new.position         := null;
  new.position_id      := null;
  new.employee_code    := null;
  new.max_weekly_hours := 40;
  new.is_active        := true;
  return new;
end; $$;

-- ------------------------------------------- membership -> profile --

create or replace function public.memberships_to_profile()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  if pg_trigger_depth() > 1 then return null; end if;
  -- Details are no longer copied onto the profile. Leaving a company still
  -- moves the profile's selected company to one the person is still in.
  if new.status <> 'active' then
    perform public.reselect_company(new.user_id);
  end if;
  return null;
end; $$;

-- ---------------------------------------------------- empty the copies --
-- Straight to the table: the triggers above would otherwise read the clearing
-- as an edit and pass it on to the memberships.

alter table public.profiles disable trigger profiles_block_self_position;
alter table public.profiles disable trigger profiles_membership_mirror;

update public.profiles
   set department_id = null, position = null, position_id = null,
       employee_code = null, max_weekly_hours = 40, is_active = true
 where department_id is not null or position is not null or position_id is not null
    or employee_code is not null or max_weekly_hours is distinct from 40
    or is_active is distinct from true;

alter table public.profiles enable trigger profiles_block_self_position;
alter table public.profiles enable trigger profiles_membership_mirror;

commit;
