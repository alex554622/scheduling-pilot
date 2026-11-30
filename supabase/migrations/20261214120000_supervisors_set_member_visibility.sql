-- Supervisors set "Shows up on" for the people they run.
--
-- Until now only a company admin could write member_visibility. A supervisor
-- may now set it for anyone shown under a department they run (the same people
-- they schedule: their department, or the department their position places
-- them in), never for themselves and never for an admin.
--
-- Run after 20261213120000_calexico_pd_shift_templates.sql. Re-runnable;
-- applied by hand in Studio.

begin;

create or replace function public.can_set_visibility(_viewer uuid, _person uuid, _company uuid)
returns boolean language sql stable security definer set search_path = public
as $$
  select _viewer is not null and _person is not null and (
       public.has_role(_viewer, 'super_admin'::public.app_role)
    or public.has_role(_viewer, 'company_admin'::public.app_role, _company)
    or (public.is_supervisor(_viewer, _company)
        and _viewer <> _person
        and public.is_member(_person, _company)
        and not public.is_company_manager(_person, _company)
        and (public.supervises(_viewer, _person)
             or public.can_manage_department(
                  _viewer, _company, public.schedule_department(_person, _company))))
  );
$$;
revoke all on function public.can_set_visibility(uuid, uuid, uuid) from public, anon;
grant execute on function public.can_set_visibility(uuid, uuid, uuid) to authenticated;

drop policy if exists member_visibility_manage on public.member_visibility;
create policy member_visibility_manage on public.member_visibility for all to authenticated
  using (public.can_set_visibility(auth.uid(), user_id, company_id))
  with check (public.can_set_visibility(auth.uid(), user_id, company_id));

commit;

notify pgrst, 'reload schema';
