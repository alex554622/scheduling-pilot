-- Shift templates: a set order, supervisors may manage them, and the
-- Calexico Police Department's templates.
--
--   * sort_order: templates listed in the order they were set up, not by
--     start time. Templates without one (any made in the app) follow, by
--     start time as before.
--   * templates_admin_manage now also lets a supervisor of the company add,
--     change and delete templates. Viewing is unchanged.
--   * The Calexico Police Department gets its templates, only that company.
--     Existing templates with the same name are left as they are.
--
-- Run after 20261212120000_supervisors_change_company_rules.sql. Re-runnable;
-- applied by hand in Studio.

begin;

alter table public.shift_templates add column if not exists sort_order integer;

drop policy if exists "templates_admin_manage" on public.shift_templates;
create policy "templates_admin_manage" on public.shift_templates for all to authenticated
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

do $$
declare
  _company uuid;
  _matches int;
begin
  select count(*), min(id::text)::uuid into _matches, _company
    from public.companies where name ilike 'Calexico Police%';
  if _matches <> 1 then
    raise exception 'Expected one company named like "Calexico Police%%", found %', _matches;
  end if;

  insert into public.shift_templates (company_id, name, start_time, end_time, sort_order)
  select _company, v.name, v.start_time::time, v.end_time::time, v.sort_order
  from (values
    (1,  'Team #1 (1900–0700)',                                          '19:00', '07:00'),
    (2,  'Team #2 (0700-1900)',                                          '07:00', '19:00'),
    (3,  'Team #3 (1900-0700)',                                          '19:00', '07:00'),
    (4,  'Team #4 (0700-1900)',                                          '07:00', '19:00'),
    (5,  'Investigations (0800-1700) Monday thru Friday',               '08:00', '17:00'),
    (6,  'SRO (0800-1700) Monday thru Friday',                          '08:00', '17:00'),
    (7,  'NTF (0700-1600) Monday thru Friday',                          '07:00', '16:00'),
    (8,  'H.S.I. (0800-1700) Monday thru Friday',                       '08:00', '17:00'),
    (9,  'Det. V. Garate',                                               '08:00', '17:00'),
    (10, 'EVIDENCE (0700-1600) Monday thru Friday',                     '07:00', '16:00'),
    (11, 'Animal Control (0600-1600)',                                   '06:00', '16:00'),
    (12, 'J. Castillo (0600-1600) Wednesday thru Saturday',             '06:00', '16:00'),
    (13, 'N. Frausto Aguilar (0600-1600) Monday thru Thursday',         '06:00', '16:00'),
    (14, 'ADMINISTRATION (0800-1700) (Monday thru Friday)',             '08:00', '17:00'),
    (15, 'Executive Assistant M. Gutierrez (0800-1700) (Monday thru Friday)', '08:00', '17:00'),
    (16, 'CODE ENFORCEMENT (0730-1700) Monday thru Friday',             '07:30', '17:00')
  ) as v(sort_order, name, start_time, end_time)
  on conflict (company_id, name) do nothing;
end $$;

commit;

notify pgrst, 'reload schema';
