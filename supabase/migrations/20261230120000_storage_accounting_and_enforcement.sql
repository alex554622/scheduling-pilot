-- Storage accounting and enforcement (phase 2).
--
-- What this adds:
-- * Reservations. Before the app uploads a file it reserves the bytes with
--   `reserve_storage`. That takes a per-company lock, so two uploads at once
--   can't both squeeze into the last free megabyte. When the company's
--   enforcement switch is on and the file would not fit, the reservation is
--   refused with a message the uploader sees. After the upload the app commits
--   or releases the reservation.
-- * A server-side check on kiosk-slide uploads: with enforcement on, Storage
--   accepts the file only if a live reservation exists for that exact path.
--   With enforcement off (the default for every company) uploads work as today.
-- * Hourly reconciliation (`reconcile_storage_usage`, run by the server's
--   sweeper): expires reservations left pending for over an hour, measures
--   every company's real bytes, and records since when a company is over.
-- * `storage_overview()` for the Storage Management Center, and
--   `plan_migration_preview()` / `move_company_to_plan()` to move companies off
--   the legacy plans one at a time, after looking at what changes.
-- * The employee check now takes the same kind of per-company lock, so two
--   approvals at once can't both take the last seat.
--
-- Nothing is enforced on any company until a platform admin turns its switch on.
--
-- Re-runnable; applied by hand in Studio.
--
-- Rollback:
--   drop policy if exists kiosk_slides_objects_insert on storage.objects;
--   create policy kiosk_slides_objects_insert on storage.objects for insert to authenticated
--     with check (bucket_id = 'kiosk-slides' and public.can_manage_kiosk_slide_object(name));
--   drop function if exists public.storage_upload_allowed(text, text);
--   drop function if exists public.reserve_storage(uuid, text, text, bigint);
--   drop function if exists public.finish_storage_reservation(uuid, boolean);
--   drop function if exists public.reconcile_storage_usage();
--   drop function if exists public.storage_overview();
--   drop function if exists public.plan_migration_preview();
--   drop function if exists public.move_company_to_plan(uuid, uuid, text);
--   drop function if exists public.set_storage_enforcement(uuid, boolean);
--   drop function if exists public.company_storage_allowance_bytes(uuid);
--   drop table if exists public.storage_reservations, public.company_storage_usage;
--   alter table public.company_subscriptions drop column if exists storage_enforced;
--   then re-run company_plan_summary from 20261229120000 and seat_check from
--   20261122120000_multi_company_memberships.sql.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

alter table public.company_subscriptions
  add column if not exists storage_enforced boolean not null default false;
comment on column public.company_subscriptions.storage_enforced is
  'When true, uploads that would take the company past its storage allowance are refused.';

create table if not exists public.storage_reservations (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  bucket text not null,
  path text not null,
  bytes bigint not null check (bytes >= 0),
  status text not null default 'pending' check (status in ('pending', 'committed', 'released', 'expired')),
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  finished_at timestamptz
);

create index if not exists storage_reservations_pending_idx
  on public.storage_reservations (company_id) where status = 'pending';
create index if not exists storage_reservations_path_idx
  on public.storage_reservations (bucket, path) where status = 'pending';

alter table public.storage_reservations enable row level security;
drop policy if exists storage_reservations_read on public.storage_reservations;
create policy storage_reservations_read on public.storage_reservations for select to authenticated
  using (public.has_role(auth.uid(), 'super_admin'::app_role)
      or public.has_role(auth.uid(), 'company_admin'::app_role, company_id));
revoke all on public.storage_reservations from anon;
grant select on public.storage_reservations to authenticated;

-- The last reconciliation's measurement, per company.
create table if not exists public.company_storage_usage (
  company_id uuid primary key references public.companies(id) on delete cascade,
  used_bytes bigint not null default 0,
  files bigint not null default 0,
  by_bucket jsonb not null default '[]'::jsonb,
  allowance_bytes bigint not null default 0,
  over_since timestamptz,
  measured_at timestamptz not null default now()
);

alter table public.company_storage_usage enable row level security;
drop policy if exists company_storage_usage_read on public.company_storage_usage;
create policy company_storage_usage_read on public.company_storage_usage for select to authenticated
  using (public.has_role(auth.uid(), 'super_admin'::app_role)
      or public.has_role(auth.uid(), 'company_admin'::app_role, company_id));
revoke all on public.company_storage_usage from anon;
grant select on public.company_storage_usage to authenticated;

-- ---------------------------------------------------------------------------
-- Allowance and the per-company lock
-- ---------------------------------------------------------------------------

-- Included (or the company's override) + approved add-ons + complimentary, in bytes.
create or replace function public.company_storage_allowance_bytes(_company uuid)
returns bigint
language sql stable security definer set search_path = public
as $$
  select ((
    coalesce((select coalesce(s.storage_gb_override, p.storage_gb, 0) + coalesce(s.complimentary_storage_gb, 0)
                from public.company_subscriptions s
                left join public.pricing_plans p on p.id = s.plan_id
               where s.company_id = _company
               order by s.updated_at desc limit 1), 0)
    + coalesce((select sum(a.gb * ca.quantity)
                  from public.company_storage_addons ca
                  join public.storage_addons a on a.id = ca.addon_id
                 where ca.company_id = _company and ca.status = 'approved'), 0)
  ) * 1000000000)::bigint;
$$;
revoke all on function public.company_storage_allowance_bytes(uuid) from public, anon, authenticated;

create or replace function public.company_storage_enforced(_company uuid)
returns boolean
language sql stable security definer set search_path = public
as $$
  select coalesce((select storage_enforced from public.company_subscriptions
                    where company_id = _company order by updated_at desc limit 1), false);
$$;
revoke all on function public.company_storage_enforced(uuid) from public, anon, authenticated;

-- Pending reservations count until committed, released or expired (1 hour).
create or replace function public.company_reserved_bytes(_company uuid)
returns bigint
language sql stable security definer set search_path = public
as $$
  select coalesce(sum(bytes), 0)::bigint from public.storage_reservations
   where company_id = _company and status = 'pending' and created_at > now() - interval '1 hour';
$$;
revoke all on function public.company_reserved_bytes(uuid) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- Reserve, then commit or release
-- ---------------------------------------------------------------------------

create or replace function public.reserve_storage(_company uuid, _bucket text, _path text, _bytes bigint)
returns uuid
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  used bigint;
  reserved bigint;
  allowance bigint;
  rid uuid;
begin
  if caller is null then raise exception 'not authenticated'; end if;
  if not (public.has_role(caller, 'super_admin'::app_role)
          or public.has_role(caller, 'company_admin'::app_role, _company)) then
    raise exception 'not authorized';
  end if;
  if _bytes is null or _bytes < 0 then raise exception 'bad size'; end if;
  if split_part(coalesce(_path, ''), '/', 1) <> _company::text then
    raise exception 'the file must be stored under the company''s own folder';
  end if;

  -- One reservation at a time per company, until this transaction ends.
  perform pg_advisory_xact_lock(hashtextextended('storage:' || _company::text, 0));

  if public.company_storage_enforced(_company) then
    select coalesce(sum(u.bytes), 0) into used from public.company_storage_used_bytes(_company) u;
    reserved := public.company_reserved_bytes(_company);
    allowance := public.company_storage_allowance_bytes(_company);
    if used + reserved + _bytes > allowance then
      raise exception 'Your storage is full: % of % GB used. Delete files or add storage on the Subscription & Storage page.',
        round((used + reserved) / 1e9, 2), round(allowance / 1e9, 2)
        using errcode = 'P0001';
    end if;
  end if;

  insert into public.storage_reservations (company_id, bucket, path, bytes, created_by)
  values (_company, _bucket, _path, _bytes, caller)
  returning id into rid;
  return rid;
end;
$$;

-- Commit once the file is stored (its real size replaces the claimed one), or
-- release when the upload failed.
create or replace function public.finish_storage_reservation(_id uuid, _committed boolean)
returns void
language plpgsql security definer set search_path = public, storage
as $$
declare
  caller uuid := auth.uid();
  r public.storage_reservations;
  actual bigint;
begin
  select * into r from public.storage_reservations where id = _id for update;
  if not found then raise exception 'reservation not found'; end if;
  if not (public.has_role(caller, 'super_admin'::app_role)
          or public.has_role(caller, 'company_admin'::app_role, r.company_id)) then
    raise exception 'not authorized';
  end if;
  if r.status <> 'pending' then return; end if;

  if _committed then
    select (o.metadata->>'size')::bigint into actual
      from storage.objects o where o.bucket_id = r.bucket and o.name = r.path;
  end if;

  update public.storage_reservations
     set status = case when _committed then 'committed' else 'released' end,
         bytes = coalesce(actual, bytes),
         finished_at = now()
   where id = _id;
end;
$$;

-- Storage's insert check. With enforcement off, anything the bucket's own
-- policy allows. With it on, only a path someone reserved within the hour.
create or replace function public.storage_upload_allowed(_bucket text, _name text)
returns boolean
language plpgsql stable security definer set search_path = public
as $$
declare
  folder text := split_part(coalesce(_name, ''), '/', 1);
  cid uuid;
begin
  if folder !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;
  cid := folder::uuid;
  if not public.company_storage_enforced(cid) then return true; end if;
  return exists (select 1 from public.storage_reservations
                  where bucket = _bucket and path = _name and status = 'pending'
                    and created_at > now() - interval '1 hour');
end;
$$;

revoke all on function public.reserve_storage(uuid, text, text, bigint) from public, anon;
revoke all on function public.finish_storage_reservation(uuid, boolean) from public, anon;
revoke all on function public.storage_upload_allowed(text, text) from public, anon;
grant execute on function public.reserve_storage(uuid, text, text, bigint) to authenticated;
grant execute on function public.finish_storage_reservation(uuid, boolean) to authenticated;
grant execute on function public.storage_upload_allowed(text, text) to authenticated;

drop policy if exists kiosk_slides_objects_insert on storage.objects;
create policy kiosk_slides_objects_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'kiosk-slides'
              and public.can_manage_kiosk_slide_object(name)
              and public.storage_upload_allowed(bucket_id, name));

-- ---------------------------------------------------------------------------
-- Reconciliation (hourly, from the server's sweeper; a platform admin can run it too)
-- ---------------------------------------------------------------------------

create or replace function public.reconcile_storage_usage()
returns jsonb
language plpgsql security definer set search_path = public, storage
as $$
declare
  expired int;
  measured int;
  over int;
begin
  -- auth.uid() is null for the service role (the sweeper).
  if auth.uid() is not null and not public.has_role(auth.uid(), 'super_admin'::app_role) then
    raise exception 'not authorized';
  end if;

  update public.storage_reservations
     set status = 'expired', finished_at = now()
   where status = 'pending' and created_at <= now() - interval '1 hour';
  get diagnostics expired = row_count;

  with objs as (
    select split_part(o.name, '/', 1) as folder, o.bucket_id::text as bucket,
           coalesce((o.metadata->>'size')::bigint, 0) as bytes
      from storage.objects o
  ), per_bucket as (
    select c.id as company_id, ob.bucket, sum(ob.bytes)::bigint as bytes, count(*)::bigint as files
      from public.companies c
      join objs ob on ob.folder = c.id::text
     group by c.id, ob.bucket
  ), per_company as (
    select c.id as company_id,
           coalesce(sum(pb.bytes), 0)::bigint as used,
           coalesce(sum(pb.files), 0)::bigint as files,
           coalesce(jsonb_agg(jsonb_build_object('bucket', pb.bucket, 'bytes', pb.bytes, 'files', pb.files))
                      filter (where pb.bucket is not null), '[]'::jsonb) as by_bucket,
           public.company_storage_allowance_bytes(c.id) as allowance
      from public.companies c
      left join per_bucket pb on pb.company_id = c.id
     group by c.id
  )
  insert into public.company_storage_usage as u
    (company_id, used_bytes, files, by_bucket, allowance_bytes, over_since, measured_at)
  select pc.company_id, pc.used, pc.files, pc.by_bucket, pc.allowance,
         case when pc.used > pc.allowance then now() end, now()
    from per_company pc
  on conflict (company_id) do update
     set used_bytes = excluded.used_bytes,
         files = excluded.files,
         by_bucket = excluded.by_bucket,
         allowance_bytes = excluded.allowance_bytes,
         -- Keep the first moment it went over; clear it once back under.
         over_since = case when excluded.used_bytes > excluded.allowance_bytes
                           then coalesce(u.over_since, now()) end,
         measured_at = now();
  get diagnostics measured = row_count;

  select count(*) into over from public.company_storage_usage where over_since is not null;

  return jsonb_build_object('expired_reservations', expired, 'companies_measured', measured, 'companies_over', over);
end;
$$;

revoke all on function public.reconcile_storage_usage() from public, anon;
grant execute on function public.reconcile_storage_usage() to authenticated, service_role;

-- ---------------------------------------------------------------------------
-- Storage Management Center
-- ---------------------------------------------------------------------------

create or replace function public.storage_overview()
returns table (
  company_id uuid,
  company_name text,
  company_status text,
  plan_name text,
  plan_is_legacy boolean,
  employees int,
  employee_limit int,
  used_bytes bigint,
  reserved_bytes bigint,
  allowance_bytes bigint,
  files bigint,
  storage_enforced boolean,
  over_since timestamptz,
  measured_at timestamptz,
  pending_addon_requests int
)
language plpgsql stable security definer set search_path = public, storage
as $$
begin
  if not public.has_role(auth.uid(), 'super_admin'::app_role) then raise exception 'not authorized'; end if;
  return query
  with live as (
    select split_part(o.name, '/', 1) as folder,
           sum(coalesce((o.metadata->>'size')::bigint, 0))::bigint as bytes,
           count(*)::bigint as files
      from storage.objects o
     group by 1
  )
  select c.id, c.name, c.status,
         coalesce(p.name, '—'), coalesce(p.is_legacy, false),
         (select count(*)::int from public.company_memberships m
           where m.company_id = c.id and m.status in ('active', 'suspended')),
         public.company_seat_limit(c.id),
         coalesce(l.bytes, 0), public.company_reserved_bytes(c.id),
         public.company_storage_allowance_bytes(c.id),
         coalesce(l.files, 0),
         coalesce(s.storage_enforced, false),
         u.over_since, u.measured_at,
         (select count(*)::int from public.company_storage_addons ca
           where ca.company_id = c.id and ca.status = 'requested')
    from public.companies c
    left join public.company_subscriptions s on s.company_id = c.id
    left join public.pricing_plans p on p.id = s.plan_id
    left join live l on l.folder = c.id::text
    left join public.company_storage_usage u on u.company_id = c.id
   order by coalesce(l.bytes, 0) desc, c.name;
end;
$$;

revoke all on function public.storage_overview() from public, anon;
grant execute on function public.storage_overview() to authenticated;

create or replace function public.set_storage_enforcement(_company uuid, _on boolean)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  was boolean;
begin
  if not public.has_role(caller, 'super_admin'::app_role) then raise exception 'not authorized'; end if;
  insert into public.company_subscriptions (company_id, status)
  select _company, 'trialing'
   where not exists (select 1 from public.company_subscriptions where company_id = _company);
  select storage_enforced into was from public.company_subscriptions where company_id = _company;
  update public.company_subscriptions set storage_enforced = _on, updated_at = now() where company_id = _company;
  insert into public.audit_logs (company_id, actor_id, action, entity_type, entity_id, before, after)
  values (_company, caller, 'storage_enforcement.' || case when _on then 'on' else 'off' end, 'company', _company,
          jsonb_build_object('storage_enforced', was), jsonb_build_object('storage_enforced', _on));
end;
$$;

revoke all on function public.set_storage_enforcement(uuid, boolean) from public, anon;
grant execute on function public.set_storage_enforcement(uuid, boolean) to authenticated;

-- ---------------------------------------------------------------------------
-- Moving companies off the legacy plans: preview, then one at a time
-- ---------------------------------------------------------------------------

-- Every company not on a plan for sale, with the smallest sale plan that fits
-- its people and files today, and what it would pay there.
create or replace function public.plan_migration_preview()
returns table (
  company_id uuid,
  company_name text,
  company_status text,
  sub_status text,
  current_plan text,
  current_price_cents int,
  current_currency text,
  employees int,
  used_bytes bigint,
  currency text,
  billing_interval text,
  suggested_plan_id uuid,
  suggested_plan text,
  suggested_price_cents int,
  suggested_max_employees int,
  suggested_storage_gb numeric
)
language plpgsql stable security definer set search_path = public, storage
as $$
begin
  if not public.has_role(auth.uid(), 'super_admin'::app_role) then raise exception 'not authorized'; end if;
  return query
  with base as (
    select c.id, c.name, c.status as cstatus,
           coalesce(s.status, 'none') as sstatus,
           p.name as pname, p.price_cents as pprice,
           (select count(*)::int from public.company_memberships m
             where m.company_id = c.id and m.status in ('active', 'suspended')) as emp,
           (select coalesce(sum((o.metadata->>'size')::bigint), 0)::bigint
              from storage.objects o where split_part(o.name, '/', 1) = c.id::text) as used,
           public.billing_currency(c.billing_country) as cur,
           coalesce(s.billing_interval, 'month') as iv
      from public.companies c
      left join public.company_subscriptions s on s.company_id = c.id
      left join public.pricing_plans p on p.id = s.plan_id
     where p.id is null or p.is_legacy
  )
  select b.id, b.name, b.cstatus, b.sstatus,
         coalesce(b.pname, '—'), b.pprice, 'USD'::text,
         b.emp, b.used, b.cur, b.iv,
         sp.id, sp.name,
         (select pp.amount_cents from public.plan_prices pp
           where pp.plan_id = sp.id and pp.currency = b.cur and pp.billing_interval = b.iv),
         sp.max_employees, sp.storage_gb
    from base b
    left join lateral (
      select p2.id, p2.name, p2.max_employees, p2.storage_gb
        from public.pricing_plans p2
       where p2.active and not p2.is_legacy and not p2.is_custom
         and (p2.max_employees is null or p2.max_employees >= b.emp)
         and coalesce(p2.storage_gb, 0) * 1000000000 >= b.used
       order by p2.sort_order
       limit 1
    ) sp on true
   order by b.name;
end;
$$;

create or replace function public.move_company_to_plan(_company uuid, _plan uuid, _note text default '')
returns void
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  old_plan uuid;
  old_name text;
  new_name text;
begin
  if not public.has_role(caller, 'super_admin'::app_role) then raise exception 'not authorized'; end if;
  select name into new_name from public.pricing_plans where id = _plan;
  if new_name is null then raise exception 'plan not found'; end if;

  insert into public.company_subscriptions (company_id, status)
  select _company, 'trialing'
   where not exists (select 1 from public.company_subscriptions where company_id = _company);

  select s.plan_id, p.name into old_plan, old_name
    from public.company_subscriptions s left join public.pricing_plans p on p.id = s.plan_id
   where s.company_id = _company;

  update public.company_subscriptions set plan_id = _plan, updated_at = now() where company_id = _company;

  insert into public.audit_logs (company_id, actor_id, action, entity_type, entity_id, before, after)
  values (_company, caller, 'subscription.plan_changed', 'company', _company,
          jsonb_build_object('plan_id', old_plan, 'plan', old_name),
          jsonb_build_object('plan_id', _plan, 'plan', new_name, 'note', coalesce(_note, '')));
end;
$$;

revoke all on function public.plan_migration_preview() from public, anon;
revoke all on function public.move_company_to_plan(uuid, uuid, text) from public, anon;
grant execute on function public.plan_migration_preview() to authenticated;
grant execute on function public.move_company_to_plan(uuid, uuid, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Employee cap: same check as before, now under a per-company lock so two
-- approvals in parallel can't both take the last seat.
-- ---------------------------------------------------------------------------

create or replace function public.seat_check(_company uuid)
returns void language plpgsql security definer set search_path = public
as $$
declare
  cap int;
  used int;
begin
  perform pg_advisory_xact_lock(hashtextextended('seats:' || _company::text, 0));
  cap := public.company_seat_limit(_company);
  if cap is null then return; end if;
  select count(*) into used from public.company_memberships
   where company_id = _company and status in ('active', 'suspended');
  if used >= cap then
    raise exception 'Your plan covers % employees and all seats are in use. Upgrade the plan to add more.', cap;
  end if;
end; $$;

-- ---------------------------------------------------------------------------
-- The customer summary, now with reservations, enforcement and last measurement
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
      'price_override_cents', sub.price_override_cents,
      'storage_enforced', sub.storage_enforced) end,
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
      'reserved_bytes', public.company_reserved_bytes(_company),
      'enforced', coalesce(sub.storage_enforced, false),
      'measured_at', (select measured_at from public.company_storage_usage where company_id = _company),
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

-- First measurement now, so the Storage Center isn't empty until the next hour.
select public.reconcile_storage_usage();

notify pgrst, 'reload schema';
