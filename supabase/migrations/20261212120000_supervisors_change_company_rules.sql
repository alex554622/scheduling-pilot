-- Company rules (once "App rules"): supervisors change what an admin lets them.
--
-- companies.settings holds the Company rules, and only a company admin may
-- write it (policy company_admin_update). An admin now ticks, under "What
-- supervisors can do", which groups of rules supervisors may change; the keys
-- of those groups are kept in settings.supervisor_rule_keys (a JSON array).
--
-- save_company_rules(_rules) is how a supervisor saves: it merges only those
-- keys into the settings and refuses any other. A supervisor can never change
-- supervisor_rule_keys or any supervisors_* switch, so what a supervisor may
-- do stays the admin's to decide. Admins may call it too (any key).
--
-- New company-wide keys written by the app (no schema change needed, they
-- live in the same jsonb): auto_meal_minutes, auto_meal_after_hours,
-- schedule_overtime, schedule_ot_threshold_minutes (already read through
-- member_rules(), where a position's own rules still win), and
-- paid_meal_breaks, diff_enabled, diff_label, diff_start, diff_end (read by
-- the app for anyone whose position sets no pay rules of its own).
--
-- Run after 20261211120000_future_clock_out_and_supervisor_edits.sql.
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
    for k in select jsonb_object_keys(_rules) loop
      if k = 'supervisor_rule_keys' or k like 'supervisors\_%' or not (allowed ? k) then
        raise exception 'Only an admin can change "%".', k;
      end if;
      -- A rule is a plain value; nothing nested goes into the settings.
      if jsonb_typeof(_rules -> k) not in ('boolean', 'number', 'string', 'null') then
        raise exception 'That isn''t a value "%" can take.', k;
      end if;
    end loop;
  end if;

  update public.companies
     set settings = coalesce(settings, '{}'::jsonb) || _rules
   where id = cid;
end; $$;
revoke all on function public.save_company_rules(jsonb) from public, anon;
grant execute on function public.save_company_rules(jsonb) to authenticated;

commit;

notify pgrst, 'reload schema';
