-- One company per name, and a signup that runs twice makes one company.
--
-- The bug: a signup's "create my company" step can run in two tabs at once
-- (the page that signed up and the email confirmation link), and
-- bootstrap_company made a company each time. That left two companies called
-- "Calexico Police Reserve Officers", one of them empty.
--
-- Now:
--   * bootstrap_company takes a per-person lock, so two calls from one person
--     run one after the other. If that person already created a company with
--     that name it returns it instead of making another.
--   * A company name can't be used twice, ignoring case and spaces at the
--     ends. A trigger refuses it on create and on rename, with a message
--     people can read; a unique index backs it up.
--   * company_name_available(_name) lets the signup form check a name before
--     the account is made.
--
-- Before the index, remove the empty duplicate: see the block at the end.
--
-- Run after 20261224120000_default_location_is_worksite.sql.
-- Re-runnable; applied by hand in Studio.

begin;

-- ------------------------------------------------- remove the empty copy ----
-- A company with no locations, no shifts, no punches and no one but its
-- creator in it, whose name another company also has. Nothing happens if
-- there is none. Anyone whose current company is the copy moves to the copy's
-- twin they belong to, or to no company.

-- One block, so it needs no table kept between statements (Studio's editor
-- doesn't keep one).
do $$
declare
  d record;
begin
  for d in
    select c.id, c.name
      from public.companies c
     where exists (select 1 from public.companies o
                    where o.id <> c.id
                      and lower(trim(o.name)) = lower(trim(c.name)))
       and not exists (select 1 from public.locations l    where l.company_id = c.id)
       and not exists (select 1 from public.shifts s       where s.company_id = c.id)
       and not exists (select 1 from public.time_punches p where p.company_id = c.id)
       and (select count(*) from public.company_memberships m where m.company_id = c.id) <= 1
       -- Never every copy: keep the one with locations, else the oldest.
       and c.id <> (select o.id from public.companies o
                     where lower(trim(o.name)) = lower(trim(c.name))
                     order by (exists (select 1 from public.locations l where l.company_id = o.id)) desc,
                              o.created_at, o.id
                     limit 1)
  loop
    update public.profiles p
       set company_id = (
         select o.id from public.companies o
           join public.company_memberships m on m.company_id = o.id and m.user_id = p.id
          where lower(trim(o.name)) = lower(trim(d.name)) and o.id <> d.id
          order by o.created_at
          limit 1)
     where p.company_id = d.id;

    update public.profiles set pending_company_id = null where pending_company_id = d.id;

    delete from public.companies where id = d.id;
    raise notice 'Removed empty duplicate company "%" (%)', d.name, d.id;
  end loop;
end $$;

-- ------------------------------------------------------ unique names ----

create or replace function public.companies_unique_name()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  new.name := trim(new.name);
  if new.name = '' then raise exception 'Enter the name of your business.'; end if;
  if tg_op = 'UPDATE' and lower(new.name) = lower(trim(old.name)) then return new; end if;
  if exists (select 1 from public.companies c
              where lower(trim(c.name)) = lower(new.name)
                and c.id <> new.id) then
    raise exception 'A company named "%" already exists. Pick a different name.', new.name
      using errcode = '23505';
  end if;
  return new;
end; $$;

drop trigger if exists companies_unique_name on public.companies;
create trigger companies_unique_name
  before insert or update of name on public.companies
  for each row execute function public.companies_unique_name();

-- Fails here if two companies still share a name: rename or remove one, then
-- run this file again.
create unique index if not exists companies_name_unique
  on public.companies (lower(trim(name)));

create or replace function public.company_name_available(_name text)
returns boolean
language sql stable security definer set search_path = public
as $$
  select nullif(trim(coalesce(_name, '')), '') is not null
     and not exists (select 1 from public.companies c
                      where lower(trim(c.name)) = lower(trim(_name)));
$$;

revoke all on function public.company_name_available(text) from public;
grant execute on function public.company_name_available(text) to anon, authenticated;

-- ---------------------------------------------------- one per signup ----

create or replace function public.bootstrap_company(_name text)
returns uuid language plpgsql security definer set search_path = public
as $$
declare
  uid uuid := auth.uid();
  cid uuid;
  clean text := trim(coalesce(_name, ''));
begin
  if uid is null then raise exception 'not authenticated'; end if;
  if clean = '' then raise exception 'Enter the name of your business.'; end if;

  -- A second call from the same person waits here for the first to finish.
  perform pg_advisory_xact_lock(hashtext('bootstrap_company:' || uid::text));

  -- The same request again (another tab, a replay): hand back what it made.
  select c.id into cid from public.companies c
   where c.created_by = uid and lower(trim(c.name)) = lower(clean)
   limit 1;
  if cid is not null then
    update public.profiles set company_id = cid where id = uid and company_id is null;
    return cid;
  end if;

  -- The trigger refuses a name another company has.
  insert into public.companies (name, status, created_by)
  values (clean, 'pending', uid)
  returning id into cid;

  insert into public.profiles (id) values (uid) on conflict (id) do nothing;
  insert into public.company_memberships (user_id, company_id, status_changed_by)
  values (uid, cid, uid);
  insert into public.user_roles (user_id, company_id, role) values (uid, cid, 'company_admin');
  update public.profiles set company_id = cid where id = uid;

  insert into public.company_subscriptions (company_id, plan_id, status)
  values (cid, public.trial_plan_id(), 'trialing');

  return cid;
end; $$;

commit;

notify pgrst, 'reload schema';
