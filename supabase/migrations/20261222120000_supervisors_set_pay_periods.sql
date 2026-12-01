-- Pay periods: admins and supervisors both set them.
--
-- Two Company rules keys in companies.settings (no schema change):
--   week_start_day    0-6, the day each week starts (Sunday = 0)
--   pay_period_week1  "YYYY-MM-DD", any day in a week that is week 1 of a
--                     bi-weekly pay period; "" = none set
--
-- save_company_rules() let a supervisor write only the keys an admin opened
-- to them. These two are now always open to supervisors; everything else is
-- as before. Run after 20261212120000_supervisors_change_company_rules.sql.
-- Re-runnable; applied by hand in Studio.

begin;

create or replace function public.save_company_rules(_rules jsonb)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  cid uuid := public.current_company_id();
  allowed jsonb;
  k text;
begin
  if caller is null then raise exception 'not authenticated'; end if;
  if cid is null then raise exception 'Pick a company first.'; end if;
  if _rules is null or jsonb_typeof(_rules) <> 'object' then
    raise exception 'Nothing to save.';
  end if;

  if not public.is_company_manager(caller, cid) then
    if not public.is_supervisor(caller, cid) then
      raise exception 'not authorized';
    end if;
    select coalesce(c.settings -> 'supervisor_rule_keys', '[]'::jsonb) into allowed
      from public.companies c where c.id = cid;
    if jsonb_typeof(allowed) <> 'array' then allowed := '[]'::jsonb; end if;
    -- Pay periods are always the supervisors' to set.
    allowed := allowed || '["week_start_day", "pay_period_week1"]'::jsonb;
    for k in select jsonb_object_keys(_rules) loop
      if k = 'supervisor_rule_keys' or k like 'supervisors\_%' or not (allowed ? k) then
        raise exception 'Only an admin can change "%".', k;
      end if;
      -- A rule is a plain value; nothing nested goes into the settings.
      if jsonb_typeof(_rules -> k) not in ('boolean', 'number', 'string', 'null') then
        raise exception 'That isn''t a value "%" can take.', k;
      end if;
    end loop;
    if _rules ? 'week_start_day' and not (
      jsonb_typeof(_rules -> 'week_start_day') = 'number'
      and (_rules ->> 'week_start_day')::numeric between 0 and 6
    ) then
      raise exception 'The week has to start on a day from Sunday to Saturday.';
    end if;
    if _rules ? 'pay_period_week1' and coalesce(_rules ->> 'pay_period_week1', '') <> ''
       and (_rules ->> 'pay_period_week1') !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'Week 1 has to be a date.';
    end if;
  end if;

  update public.companies
     set settings = coalesce(settings, '{}'::jsonb) || _rules
   where id = cid;
end; $$;
revoke all on function public.save_company_rules(jsonb) from public, anon;
grant execute on function public.save_company_rules(jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';
