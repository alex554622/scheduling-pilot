-- Plans differ in features, not only in headcount and storage.
--
--   Starter        10 employees   scheduling only (design + post schedules)
--   Professional   20 employees   everything except GPS location rules and shared clock-in
--   Business       60 employees   everything
--   Enterprise    150 employees   everything
--   Custom         set per deal   everything
--
-- Shared clock-in (a tablet or time clock the whole team punches on) becomes
-- its own capability, `shared_clock_in`, so a plan can have the time clock
-- without it. It is enforced in two places:
--   * kiosk_devices: a company without it cannot add a device.
--   * kiosk_resolve: an existing device stops accepting punches (kiosk_state
--     and kiosk_punch both go through it), with a plain message on screen.
--
-- A super admin can change any of this afterwards on Platform → Plans → Edit
-- plan: features, employee limit, storage and prices.
--
-- Rollback:
--   drop trigger if exists kiosk_devices_require_plan on public.kiosk_devices;
--   drop function if exists public.kiosk_devices_require_plan();
--   drop function public.kiosk_resolve(text, text);
--   alter function public.kiosk_resolve_base(text, text) rename to kiosk_resolve;
--   revoke all on function public.kiosk_resolve(text, text) from public, anon, authenticated;
--   update public.pricing_plans
--      set capabilities = (select jsonb_object_agg(key, true) from jsonb_each(public.default_plan_capabilities())),
--          max_employees = case code when 'starter' then 15 when 'professional' then 30
--                                    when 'business' then 75 when 'enterprise' then 150 end
--    where code in ('starter', 'professional', 'business', 'enterprise', 'custom_enterprise');
--   (default_plan_capabilities may keep 'shared_clock_in'; nothing reads it once the gates are gone.)

-- ---- the capability list ----

create or replace function public.default_plan_capabilities()
returns jsonb language sql immutable
as $$
  select jsonb_build_object(
    'schedule_design',  false,  -- build and edit shifts
    'schedule_publish', false,  -- release a schedule to staff
    'auto_scheduling',  false,  -- the schedule generator
    'org_structure',    false,  -- departments, locations, positions
    'availability',     false,
    'time_clock',       false,  -- clock in / out, breaks
    'geofence',         false,  -- location rules on punches
    'shared_clock_in',  false,  -- a shared tablet / time clock, face or PIN
    'timecards',        false,  -- timecards, printing, CSV
    'shift_trades',     false,
    'time_off',         false,
    'reports',          false,
    'audit_log',        false
  );
$$;

-- Any plan that has the time clock today keeps shared clock-in, so old and
-- custom plans lose nothing. The plans on sale are set explicitly below.
update public.pricing_plans
   set capabilities = capabilities || jsonb_build_object('shared_clock_in', true)
 where coalesce((capabilities ->> 'time_clock')::boolean, false)
   and not (capabilities ? 'shared_clock_in');

-- ---- the plans on sale ----

-- Starter: scheduling only.
update public.pricing_plans
   set capabilities = public.default_plan_capabilities() || jsonb_build_object(
         'schedule_design',  true,
         'schedule_publish', true),
       max_employees = 10,
       capacity = 'Up to 10 employees'
 where code = 'starter';

-- Professional: everything except GPS location rules and shared clock-in.
update public.pricing_plans
   set capabilities = (select jsonb_object_agg(key, true) from jsonb_each(public.default_plan_capabilities()))
                      || jsonb_build_object('geofence', false, 'shared_clock_in', false),
       max_employees = 20,
       capacity = 'Up to 20 employees'
 where code = 'professional';

update public.pricing_plans
   set capabilities = (select jsonb_object_agg(key, true) from jsonb_each(public.default_plan_capabilities())),
       max_employees = 60,
       capacity = 'Up to 60 employees'
 where code = 'business';

update public.pricing_plans
   set capabilities = (select jsonb_object_agg(key, true) from jsonb_each(public.default_plan_capabilities())),
       max_employees = 150,
       capacity = 'Up to 150 employees'
 where code = 'enterprise';

update public.pricing_plans
   set capabilities = (select jsonb_object_agg(key, true) from jsonb_each(public.default_plan_capabilities()))
 where code = 'custom_enterprise';

-- ---- shared clock-in: adding a device ----

create or replace function public.kiosk_devices_require_plan()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  perform public.require_capability(NEW.company_id, 'shared_clock_in', 'Shared clock-in');
  return NEW;
end;
$$;

drop trigger if exists kiosk_devices_require_plan on public.kiosk_devices;
create trigger kiosk_devices_require_plan
  before insert on public.kiosk_devices
  for each row execute function public.kiosk_devices_require_plan();

-- ---- shared clock-in: using a device ----

-- Keep the existing body as kiosk_resolve_base and put the plan check in
-- front of it, so the face/PIN logic is not copied a fourth time.
do $$
begin
  if not exists (
    select 1 from pg_proc p join pg_namespace n on n.oid = p.pronamespace
     where n.nspname = 'public' and p.proname = 'kiosk_resolve_base'
  ) then
    alter function public.kiosk_resolve(text, text) rename to kiosk_resolve_base;
  end if;
end $$;

create or replace function public.kiosk_resolve(_token text, _code text)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  r jsonb;
begin
  r := public.kiosk_resolve_base(_token, _code);
  if coalesce((r ->> 'ok')::boolean, false)
     and not public.company_has_capability((r ->> 'company_id')::uuid, 'shared_clock_in') then
    return jsonb_build_object('ok', false,
      'message', 'Shared clock-in is not included in your plan. Clock in from your own phone instead.');
  end if;
  return r;
end;
$$;

revoke all on function public.kiosk_resolve_base(text, text) from public, anon, authenticated;
revoke all on function public.kiosk_resolve(text, text) from public, anon, authenticated;

notify pgrst, 'reload schema';
