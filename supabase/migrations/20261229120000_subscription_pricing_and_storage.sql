-- Subscription pricing, storage add-ons and per-company storage (phase 1).
--
-- What this adds:
-- * Five public plans (Starter, Professional, Business, Enterprise, Custom
--   Enterprise), each with an employee cap, included storage in GB and four
--   prices: USD and MXN, monthly and annual. Prices live in `plan_prices` as
--   integer cents, never floats.
-- * Storage add-ons (5/10/25/50/100 GB), priced monthly in USD and MXN. A
--   company admin asks for one; a platform admin approves it. They combine.
-- * A billing country per company: MX pays in MXN, anything else in USD.
-- * `company_plan_summary(company)`: plan, price, employees used vs cap, and
--   storage used vs allowance (included + approved add-ons + complimentary).
--   Read-only. Nothing here blocks an upload.
--
-- What it keeps:
-- * The old Basic, Pro and Enterprise rows stay, hidden from the public page
--   and marked legacy, so every company on them keeps exactly the employee cap
--   and capabilities it has today, and old invoices still point at them.
--   Moving existing companies to the new plans is a later, previewed step.
-- * Old Enterprise is renamed "Enterprise (legacy)" because the new plan is
--   also called Enterprise, and the free trial looks its plan up by name. The
--   trial setting is renamed with it, so trials grant what they did before.
--
-- Employee caps: a company a platform admin moves onto a new plan gets that
-- plan's cap through the existing `company_seat_limit` check, as with any plan
-- change today. Storage is shown, not enforced.
--
-- Re-runnable; applied by hand in Studio.
--
-- Rollback (in this order):
--   drop function if exists public.company_plan_summary(uuid);
--   drop function if exists public.request_storage_addon(uuid, uuid, int);
--   drop function if exists public.set_storage_addon_status(uuid, text, text);
--   drop function if exists public.set_company_billing_profile(uuid, text, text, numeric, numeric, int);
--   drop function if exists public.company_storage_used_bytes(uuid);
--   drop function if exists public.billing_currency(text);
--   drop table if exists public.company_storage_addons, public.storage_addon_prices,
--     public.storage_addons, public.plan_prices;
--   delete from public.pricing_plans where code in
--     ('starter','professional','business','enterprise','custom_enterprise');
--   update public.pricing_plans set name = 'Enterprise', active = true where code = 'legacy_enterprise';
--   update public.pricing_plans set active = true where code in ('legacy_basic','legacy_pro');
--   update public.app_settings set value = '"Enterprise"' where key = 'trial_plan' and value = '"Enterprise (legacy)"';
--   alter table public.pricing_plans drop column if exists code, drop column if exists storage_gb,
--     drop column if exists is_legacy, drop column if exists is_custom, drop column if exists description;
--   alter table public.company_subscriptions drop column if exists billing_interval,
--     drop column if exists complimentary_storage_gb, drop column if exists storage_gb_override,
--     drop column if exists price_override_cents;
--   alter table public.companies drop column if exists billing_country;
--   alter table public.invoices drop column if exists currency, drop column if exists billing_interval;
--   then re-run 20260908150000_billing_cycle_and_invoices.sql for the old mark_subscription_paid,
--   and the guard_company_platform_columns function from 20260930150000_company_review_and_directory.sql
--   (before dropping companies.billing_country, or the trigger fails on every company update).
--
-- Deploy order: paste this into Studio BEFORE redeploying the app. The new
-- pricing section and Subscription & Storage page read these tables; on the
-- old schema they come up empty.

-- ---------------------------------------------------------------------------
-- Plans
-- ---------------------------------------------------------------------------

alter table public.pricing_plans
  add column if not exists code text,
  -- Included storage. Null = none set (legacy plans, Custom Enterprise until configured).
  add column if not exists storage_gb numeric(10, 2) check (storage_gb is null or storage_gb >= 0),
  add column if not exists is_legacy boolean not null default false,
  add column if not exists is_custom boolean not null default false,
  add column if not exists description text not null default '';

create unique index if not exists pricing_plans_code_key on public.pricing_plans (code) where code is not null;

comment on column public.pricing_plans.code is 'Stable identifier. Names are display text and may change.';
comment on column public.pricing_plans.storage_gb is 'Storage included with the plan, in decimal GB (1 GB = 1,000,000,000 bytes).';
comment on column public.pricing_plans.is_legacy is 'Retired from sale. Kept so companies on it and their invoices keep working.';
comment on column public.pricing_plans.is_custom is 'Sold by quote. Employees, storage and price are set per company.';

-- Tag and retire the original three. Matched by name only while untagged, so a
-- re-run never touches them again.
update public.pricing_plans
   set code = 'legacy_basic', is_legacy = true, active = false, featured = false
 where code is null and lower(name) = 'basic';
update public.pricing_plans
   set code = 'legacy_pro', is_legacy = true, active = false, featured = false
 where code is null and lower(name) = 'pro';
update public.pricing_plans
   set code = 'legacy_enterprise', is_legacy = true, active = false, featured = false,
       name = 'Enterprise (legacy)'
 where code is null and lower(name) = 'enterprise';

-- The trial follows its plan to the new name.
update public.app_settings
   set value = to_jsonb('Enterprise (legacy)'::text), updated_at = now()
 where key = 'trial_plan' and lower(value #>> '{}') = 'enterprise';

-- The five plans on sale. Capabilities: everything, as on Pro and Enterprise
-- today; the plans differ in employees and storage. `price_cents` mirrors the
-- USD monthly price so the platform's MRR estimate keeps working.
insert into public.pricing_plans
  (code, name, description, price_cents, capacity, features, featured, active, sort_order,
   capabilities, max_employees, storage_gb, is_custom)
select v.code, v.name, v.description, v.price_cents,
       case when v.max_employees is null then 'Custom' else 'Up to ' || v.max_employees || ' employees' end,
       '[]'::jsonb, v.featured, true, v.sort_order,
       (select jsonb_object_agg(key, true) from jsonb_each(public.default_plan_capabilities())),
       v.max_employees, v.storage_gb, v.is_custom
  from (values
    ('starter',           'Starter',           'For small teams getting started.',            999, false, 10,  15,   3.00::numeric, false),
    ('professional',      'Professional',      'For growing teams.',                         1499, true,  20,  30,   5.00, false),
    ('business',          'Business',          'For multi-department operations.',           2999, false, 30,  75,  15.00, false),
    ('enterprise',        'Enterprise',        'For large teams.',                           4999, false, 40, 150,  30.00, false),
    ('custom_enterprise', 'Custom Enterprise', 'Employees, storage and price set to fit.',      0, false, 50, null, null,  true)
  ) as v(code, name, description, price_cents, featured, sort_order, max_employees, storage_gb, is_custom)
 where not exists (select 1 from public.pricing_plans p where p.code = v.code);

-- One recommended plan.
update public.pricing_plans set featured = coalesce(code = 'professional', false)
 where featured is distinct from coalesce(code = 'professional', false);

-- ---- prices ----

create table if not exists public.plan_prices (
  id uuid primary key default gen_random_uuid(),
  plan_id uuid not null references public.pricing_plans(id) on delete cascade,
  currency text not null check (currency in ('USD', 'MXN')),
  billing_interval text not null check (billing_interval in ('month', 'year')),
  amount_cents int not null check (amount_cents >= 0),
  updated_at timestamptz not null default now(),
  unique (plan_id, currency, billing_interval)
);

comment on table public.plan_prices is 'Price per plan, currency and interval, in integer cents. Taxes (e.g. IVA) are added on the invoice, not included here.';

alter table public.plan_prices enable row level security;

drop policy if exists plan_prices_read on public.plan_prices;
create policy plan_prices_read on public.plan_prices for select to anon, authenticated
  using (exists (select 1 from public.pricing_plans p where p.id = plan_id
                  and (p.active or public.has_role(auth.uid(), 'super_admin'::app_role))));

drop policy if exists plan_prices_super_admin_write on public.plan_prices;
create policy plan_prices_super_admin_write on public.plan_prices for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin'::app_role))
  with check (public.has_role(auth.uid(), 'super_admin'::app_role));

grant select on public.plan_prices to anon, authenticated;
grant insert, update, delete on public.plan_prices to authenticated;

-- Annual = 10 months (two months free).
insert into public.plan_prices (plan_id, currency, billing_interval, amount_cents)
select p.id, v.currency, v.billing_interval, v.amount_cents
  from (values
    ('starter',      'USD', 'month',    999), ('starter',      'USD', 'year',   9990),
    ('starter',      'MXN', 'month',  11900), ('starter',      'MXN', 'year', 119000),
    ('professional', 'USD', 'month',   1499), ('professional', 'USD', 'year',  14990),
    ('professional', 'MXN', 'month',  17900), ('professional', 'MXN', 'year', 179000),
    ('business',     'USD', 'month',   2999), ('business',     'USD', 'year',  29990),
    ('business',     'MXN', 'month',  35900), ('business',     'MXN', 'year', 359000),
    ('enterprise',   'USD', 'month',   4999), ('enterprise',   'USD', 'year',  49990),
    ('enterprise',   'MXN', 'month',  59900), ('enterprise',   'MXN', 'year', 599000)
  ) as v(code, currency, billing_interval, amount_cents)
  join public.pricing_plans p on p.code = v.code
on conflict (plan_id, currency, billing_interval) do nothing;

-- ---------------------------------------------------------------------------
-- Storage add-ons
-- ---------------------------------------------------------------------------

create table if not exists public.storage_addons (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  gb numeric(10, 2) not null check (gb > 0),
  active boolean not null default true,
  sort_order int not null default 0,
  created_at timestamptz not null default now()
);

create table if not exists public.storage_addon_prices (
  id uuid primary key default gen_random_uuid(),
  addon_id uuid not null references public.storage_addons(id) on delete cascade,
  currency text not null check (currency in ('USD', 'MXN')),
  -- Monthly. Add-ons are billed monthly whatever the plan's interval.
  amount_cents int not null check (amount_cents >= 0),
  updated_at timestamptz not null default now(),
  unique (addon_id, currency)
);

alter table public.storage_addons enable row level security;
alter table public.storage_addon_prices enable row level security;

drop policy if exists storage_addons_read on public.storage_addons;
create policy storage_addons_read on public.storage_addons for select to anon, authenticated
  using (active or public.has_role(auth.uid(), 'super_admin'::app_role));
drop policy if exists storage_addons_write on public.storage_addons;
create policy storage_addons_write on public.storage_addons for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin'::app_role))
  with check (public.has_role(auth.uid(), 'super_admin'::app_role));

drop policy if exists storage_addon_prices_read on public.storage_addon_prices;
create policy storage_addon_prices_read on public.storage_addon_prices for select to anon, authenticated
  using (exists (select 1 from public.storage_addons a where a.id = addon_id
                  and (a.active or public.has_role(auth.uid(), 'super_admin'::app_role))));
drop policy if exists storage_addon_prices_write on public.storage_addon_prices;
create policy storage_addon_prices_write on public.storage_addon_prices for all to authenticated
  using (public.has_role(auth.uid(), 'super_admin'::app_role))
  with check (public.has_role(auth.uid(), 'super_admin'::app_role));

grant select on public.storage_addons, public.storage_addon_prices to anon, authenticated;
grant insert, update, delete on public.storage_addons, public.storage_addon_prices to authenticated;

insert into public.storage_addons (code, gb, sort_order) values
  ('storage_5',     5, 1), ('storage_10',   10, 2), ('storage_25', 25, 3),
  ('storage_50',   50, 4), ('storage_100', 100, 5)
on conflict (code) do nothing;

insert into public.storage_addon_prices (addon_id, currency, amount_cents)
select a.id, v.currency, v.amount_cents
  from (values
    ('storage_5',   'USD',  199), ('storage_5',   'MXN',  2500),
    ('storage_10',  'USD',  299), ('storage_10',  'MXN',  3900),
    ('storage_25',  'USD',  599), ('storage_25',  'MXN',  7500),
    ('storage_50',  'USD',  999), ('storage_50',  'MXN', 12500),
    ('storage_100', 'USD', 1799), ('storage_100', 'MXN', 22500)
  ) as v(code, currency, amount_cents)
  join public.storage_addons a on a.code = v.code
on conflict (addon_id, currency) do nothing;

-- A company's add-ons. Only `approved` rows count toward its allowance.
create table if not exists public.company_storage_addons (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  addon_id uuid not null references public.storage_addons(id),
  quantity int not null default 1 check (quantity between 1 and 100),
  status text not null default 'requested'
    check (status in ('requested', 'approved', 'rejected', 'canceled')),
  requested_by uuid references auth.users(id) on delete set null,
  requested_at timestamptz not null default now(),
  decided_by uuid references auth.users(id) on delete set null,
  decided_at timestamptz,
  note text not null default ''
);

create index if not exists company_storage_addons_company_idx
  on public.company_storage_addons (company_id, status);

alter table public.company_storage_addons enable row level security;

drop policy if exists company_storage_addons_read on public.company_storage_addons;
create policy company_storage_addons_read on public.company_storage_addons for select to authenticated
  using (public.has_role(auth.uid(), 'super_admin'::app_role)
      or public.has_role(auth.uid(), 'company_admin'::app_role, company_id));

-- Writes only through the RPCs below.
revoke all on public.company_storage_addons from anon;
grant select on public.company_storage_addons to authenticated;

-- ---------------------------------------------------------------------------
-- Billing country, interval, per-company storage
-- ---------------------------------------------------------------------------

alter table public.companies
  add column if not exists billing_country text
    check (billing_country is null or billing_country ~ '^[A-Z]{2}$');
comment on column public.companies.billing_country is
  'ISO 3166-1 alpha-2. MX pays in MXN; anything else, or unset, in USD.';

alter table public.company_subscriptions
  add column if not exists billing_interval text not null default 'month'
    check (billing_interval in ('month', 'year')),
  add column if not exists complimentary_storage_gb numeric(10, 2) not null default 0
    check (complimentary_storage_gb >= 0),
  -- Custom Enterprise (or a one-off deal): replaces the plan's included storage / price.
  add column if not exists storage_gb_override numeric(10, 2)
    check (storage_gb_override is null or storage_gb_override >= 0),
  add column if not exists price_override_cents int
    check (price_override_cents is null or price_override_cents >= 0);

alter table public.invoices
  add column if not exists currency text not null default 'USD' check (currency in ('USD', 'MXN')),
  add column if not exists billing_interval text check (billing_interval in ('month', 'year'));

-- The billing country sets the currency, so only a platform admin may change
-- it. Same guard as before (20260930150000), plus billing_country.
create or replace function public.guard_company_platform_columns()
returns trigger language plpgsql security definer set search_path = public
as $fn$
begin
  if auth.uid() is null
     or public.has_role(auth.uid(), 'super_admin'::public.app_role) then
    return new;
  end if;

  if new.status                is distinct from old.status
     or new.billing_mode          is distinct from old.billing_mode
     or new.billing_country       is distinct from old.billing_country
     or new.plan                  is distinct from old.plan
     or new.data_retention_months is distinct from old.data_retention_months
     or (new.join_code is distinct from old.join_code and old.join_code is not null)
     or new.created_by            is distinct from old.created_by
     or new.reviewed_at           is distinct from old.reviewed_at
     or new.reviewed_by           is distinct from old.reviewed_by
     or new.review_note           is distinct from old.review_note then
    raise exception 'Only a platform admin can change a company''s status, billing or review.';
  end if;
  return new;
end;
$fn$;
revoke all on function public.guard_company_platform_columns() from public, anon, authenticated;

create or replace function public.billing_currency(_country text)
returns text language sql immutable
as $$ select case when upper(coalesce(_country, '')) = 'MX' then 'MXN' else 'USD' end; $$;

-- Bytes a company holds in Storage. Every bucket keeps files under a folder
-- named by the company id (<company_id>/<file>), so this counts them all.
-- Today that is kiosk slides only; nothing else in the app uploads files.
create or replace function public.company_storage_used_bytes(_company uuid)
returns table (bucket text, bytes bigint, files bigint)
language sql stable security definer set search_path = public, storage
as $$
  select o.bucket_id::text,
         coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint,
         count(*)::bigint
    from storage.objects o
   where split_part(o.name, '/', 1) = _company::text
   group by o.bucket_id;
$$;

revoke all on function public.company_storage_used_bytes(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- The summary the Subscription & Storage screen reads
-- ---------------------------------------------------------------------------

create or replace function public.company_plan_summary(_company uuid)
returns jsonb
language plpgsql stable security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  c public.companies;
  sub public.company_subscriptions;
  plan public.pricing_plans;
  cur text;
  interval_ text;
  price int;
  monthly int;
  included numeric;
  addon_gb numeric;
  comp_gb numeric;
  used bigint;
  employees int;
begin
  if caller is null then raise exception 'not authenticated'; end if;
  if not (public.has_role(caller, 'super_admin'::app_role)
          or public.has_role(caller, 'company_admin'::app_role, _company)) then
    raise exception 'not authorized';
  end if;

  select * into c from public.companies where id = _company;
  if not found then raise exception 'company not found'; end if;

  select * into sub from public.company_subscriptions
   where company_id = _company order by updated_at desc limit 1;
  if sub.plan_id is not null then
    select * into plan from public.pricing_plans where id = sub.plan_id;
  end if;

  cur := public.billing_currency(c.billing_country);
  interval_ := coalesce(sub.billing_interval, 'month');

  select amount_cents into price from public.plan_prices
   where plan_id = plan.id and currency = cur and billing_interval = interval_;
  select amount_cents into monthly from public.plan_prices
   where plan_id = plan.id and currency = cur and billing_interval = 'month';
  if sub.price_override_cents is not null then price := sub.price_override_cents; end if;

  included := coalesce(sub.storage_gb_override, plan.storage_gb, 0);
  comp_gb := coalesce(sub.complimentary_storage_gb, 0);
  select coalesce(sum(a.gb * ca.quantity), 0) into addon_gb
    from public.company_storage_addons ca
    join public.storage_addons a on a.id = ca.addon_id
   where ca.company_id = _company and ca.status = 'approved';

  select coalesce(sum(u.bytes), 0) into used from public.company_storage_used_bytes(_company) u;

  select count(*) into employees from public.company_memberships
   where company_id = _company and status in ('active', 'suspended');

  return jsonb_build_object(
    'company_id', c.id,
    'company_name', c.name,
    'billing_country', c.billing_country,
    'currency', cur,
    'plan', case when plan.id is null then null else jsonb_build_object(
      'id', plan.id, 'code', plan.code, 'name', plan.name,
      'is_legacy', plan.is_legacy, 'is_custom', plan.is_custom,
      'max_employees', plan.max_employees, 'storage_gb', plan.storage_gb) end,
    'subscription', case when sub.id is null then null else jsonb_build_object(
      'status', sub.status,
      'billing_interval', interval_,
      'current_period_end', sub.current_period_end,
      'seats_limit', sub.seats_limit,
      'complimentary_storage_gb', sub.complimentary_storage_gb,
      'storage_gb_override', sub.storage_gb_override,
      'price_override_cents', sub.price_override_cents) end,
    -- Null when the plan has no price in this currency (legacy plans).
    'price_cents', price,
    'monthly_price_cents', monthly,
    'legacy_price_usd_cents', plan.price_cents,
    'employees_used', employees,
    'employee_limit', public.company_seat_limit(_company),
    'storage', jsonb_build_object(
      'included_gb', included,
      'addon_gb', addon_gb,
      'complimentary_gb', comp_gb,
      'allowance_gb', included + addon_gb + comp_gb,
      'used_bytes', used,
      'by_bucket', coalesce((select jsonb_agg(jsonb_build_object('bucket', u.bucket, 'bytes', u.bytes, 'files', u.files))
                               from public.company_storage_used_bytes(_company) u), '[]'::jsonb)
    ),
    'addons', coalesce((
      select jsonb_agg(jsonb_build_object(
               'id', ca.id, 'code', a.code, 'gb', a.gb, 'quantity', ca.quantity,
               'status', ca.status, 'requested_at', ca.requested_at, 'decided_at', ca.decided_at,
               'note', ca.note,
               'price_cents', (select ap.amount_cents from public.storage_addon_prices ap
                                where ap.addon_id = a.id and ap.currency = cur))
             order by ca.requested_at desc)
        from public.company_storage_addons ca
        join public.storage_addons a on a.id = ca.addon_id
       where ca.company_id = _company and ca.status in ('requested', 'approved')), '[]'::jsonb)
  );
end;
$$;

revoke all on function public.company_plan_summary(uuid) from public, anon;
grant execute on function public.company_plan_summary(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- Add-on requests and approvals
-- ---------------------------------------------------------------------------

create or replace function public.request_storage_addon(_company uuid, _addon uuid, _quantity int default 1)
returns public.company_storage_addons
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  row_ public.company_storage_addons;
begin
  if not (public.has_role(caller, 'super_admin'::app_role)
          or public.has_role(caller, 'company_admin'::app_role, _company)) then
    raise exception 'not authorized';
  end if;
  if not exists (select 1 from public.storage_addons where id = _addon and active) then
    raise exception 'that add-on is not available';
  end if;
  insert into public.company_storage_addons (company_id, addon_id, quantity, requested_by)
  values (_company, _addon, greatest(1, coalesce(_quantity, 1)), caller)
  returning * into row_;

  insert into public.audit_logs (company_id, actor_id, action, entity_type, entity_id, after)
  values (_company, caller, 'storage_addon.requested', 'company_storage_addon', row_.id, to_jsonb(row_));
  return row_;
end;
$$;

-- approve / reject: platform admin. cancel: platform admin, or the company
-- admin withdrawing a request that is still pending.
create or replace function public.set_storage_addon_status(_id uuid, _status text, _note text default '')
returns public.company_storage_addons
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  is_super boolean := public.has_role(caller, 'super_admin'::app_role);
  before_ public.company_storage_addons;
  row_ public.company_storage_addons;
begin
  select * into before_ from public.company_storage_addons where id = _id for update;
  if not found then raise exception 'add-on not found'; end if;
  if _status not in ('approved', 'rejected', 'canceled') then raise exception 'bad status'; end if;

  if not is_super then
    if not (public.has_role(caller, 'company_admin'::app_role, before_.company_id)
            and _status = 'canceled' and before_.status = 'requested') then
      raise exception 'not authorized';
    end if;
  end if;

  update public.company_storage_addons
     set status = _status, decided_by = caller, decided_at = now(),
         note = coalesce(nullif(_note, ''), note)
   where id = _id
   returning * into row_;

  insert into public.audit_logs (company_id, actor_id, action, entity_type, entity_id, before, after)
  values (row_.company_id, caller, 'storage_addon.' || _status, 'company_storage_addon', row_.id,
          to_jsonb(before_), to_jsonb(row_));
  return row_;
end;
$$;

-- Platform admin: country, interval and the per-company storage/price knobs.
-- Creates the subscription row if the company has none yet.
create or replace function public.set_company_billing_profile(
  _company uuid,
  _country text,
  _interval text,
  _complimentary_gb numeric,
  _storage_override_gb numeric,
  _price_override_cents int
) returns void
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  before_ jsonb;
  after_ jsonb;
begin
  if not public.has_role(caller, 'super_admin'::app_role) then raise exception 'not authorized'; end if;
  if _interval not in ('month', 'year') then raise exception 'interval must be month or year'; end if;

  select jsonb_build_object('billing_country', c.billing_country,
                            'billing_interval', s.billing_interval,
                            'complimentary_storage_gb', s.complimentary_storage_gb,
                            'storage_gb_override', s.storage_gb_override,
                            'price_override_cents', s.price_override_cents)
    into before_
    from public.companies c
    left join public.company_subscriptions s on s.company_id = c.id
   where c.id = _company;

  update public.companies
     set billing_country = nullif(upper(trim(coalesce(_country, ''))), '')
   where id = _company;

  insert into public.company_subscriptions (company_id, status)
  select _company, 'trialing'
   where not exists (select 1 from public.company_subscriptions where company_id = _company);

  update public.company_subscriptions
     set billing_interval = _interval,
         complimentary_storage_gb = greatest(0, coalesce(_complimentary_gb, 0)),
         storage_gb_override = _storage_override_gb,
         price_override_cents = _price_override_cents,
         updated_at = now()
   where company_id = _company;

  after_ := jsonb_build_object('billing_country', nullif(upper(trim(coalesce(_country, ''))), ''),
                               'billing_interval', _interval,
                               'complimentary_storage_gb', greatest(0, coalesce(_complimentary_gb, 0)),
                               'storage_gb_override', _storage_override_gb,
                               'price_override_cents', _price_override_cents);

  insert into public.audit_logs (company_id, actor_id, action, entity_type, entity_id, before, after)
  values (_company, caller, 'billing_profile.updated', 'company', _company, before_, after_);
end;
$$;

revoke all on function public.request_storage_addon(uuid, uuid, int) from public, anon;
revoke all on function public.set_storage_addon_status(uuid, text, text) from public, anon;
revoke all on function public.set_company_billing_profile(uuid, text, text, numeric, numeric, int) from public, anon;
grant execute on function public.request_storage_addon(uuid, uuid, int) to authenticated;
grant execute on function public.set_storage_addon_status(uuid, text, text) to authenticated;
grant execute on function public.set_company_billing_profile(uuid, text, text, numeric, numeric, int) to authenticated;

-- ---------------------------------------------------------------------------
-- Marking a payment: charge in the company's currency and interval
-- ---------------------------------------------------------------------------

-- Same signature and behaviour as before, except the invoice amount and
-- currency come from `plan_prices` (or the company's price override). A plan
-- with no price in that currency (the legacy plans) falls back to its old USD
-- `price_cents`. On an annual plan, whole years use the annual price; any
-- other number of months uses the monthly price.
create or replace function public.mark_subscription_paid(
  _company uuid,
  _months int default 1,
  _note text default ''
) returns public.invoices
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  sub public.company_subscriptions;
  plan public.pricing_plans;
  cur text;
  monthly int;
  yearly int;
  amount int;
  starts_at timestamptz;
  ends_at timestamptz;
  inv public.invoices;
begin
  if not public.has_role(caller, 'super_admin'::app_role) then
    raise exception 'not authorized';
  end if;
  if _months is null or _months < 1 or _months > 36 then
    raise exception 'months must be between 1 and 36';
  end if;

  select * into sub from public.company_subscriptions
   where company_id = _company order by updated_at desc limit 1 for update;
  if not found then raise exception 'this company has no subscription'; end if;

  select * into plan from public.pricing_plans where id = sub.plan_id;
  select public.billing_currency(billing_country) into cur from public.companies where id = _company;

  select amount_cents into monthly from public.plan_prices
   where plan_id = plan.id and currency = cur and billing_interval = 'month';
  select amount_cents into yearly from public.plan_prices
   where plan_id = plan.id and currency = cur and billing_interval = 'year';

  if sub.price_override_cents is not null then
    -- The override is the price of one billing period.
    amount := case when sub.billing_interval = 'year'
                   then round(sub.price_override_cents * _months / 12.0)::int
                   else sub.price_override_cents * _months end;
  elsif monthly is null and yearly is null then
    cur := 'USD';
    amount := coalesce(plan.price_cents, 0) * _months;
  elsif sub.billing_interval = 'year' and yearly is not null and _months % 12 = 0 then
    amount := yearly * (_months / 12);
  else
    amount := coalesce(monthly, 0) * _months;
  end if;

  starts_at := case
    when sub.current_period_end is null or sub.current_period_end < now() then now()
    else sub.current_period_end
  end;
  ends_at := starts_at + (_months || ' months')::interval;

  update public.company_subscriptions
     set status = 'active',
         current_period_start = starts_at,
         current_period_end = ends_at,
         updated_at = now()
   where id = sub.id;

  update public.companies
     set status = 'active'
   where id = _company and status in ('past_due', 'suspended');

  insert into public.invoices (
    company_id, number, plan_id, plan_name, amount_cents, currency, billing_interval, status,
    period_start, period_end, paid_at, note, created_by
  ) values (
    _company, public.next_invoice_number(), plan.id, coalesce(plan.name, '—'),
    amount, cur, sub.billing_interval, 'paid',
    starts_at, ends_at, now(), coalesce(_note, ''), caller
  )
  returning * into inv;

  return inv;
end;
$$;

revoke all on function public.mark_subscription_paid(uuid, int, text) from public, anon;
grant execute on function public.mark_subscription_paid(uuid, int, text) to authenticated;

notify pgrst, 'reload schema';
