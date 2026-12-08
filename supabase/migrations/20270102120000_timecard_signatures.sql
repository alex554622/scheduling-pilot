-- Employees e-sign their own time card.
--
-- With the company rule `timecard_signatures` on (Company rules → Timecard
-- rules), an employee looking at their own card for a pay period can review
-- it and sign it: with a finger on a phone or tablet, a stylus/pen, or a
-- mouse. The signature is kept on the card for that period, with the date and
-- time it was signed, and shows on the printed card and PDF in the
-- "Employee signature" box.
--
--   timecard_signatures  one row per person per period: the signature image
--                        (a PNG data URL) and signed_at, stamped by the
--                        server so the device clock can't backdate it.
--   user_signatures      a person's saved signature, so next time they can
--                        sign with one tap. Only they can read or change it.
--
-- Signing goes through sign_timecard(), which checks the rule is on and that
-- the card is the caller's own. The employee may withdraw their signature;
-- admins and supervisors who may manage the card may clear it (e.g. after
-- correcting a punch, so it gets signed again). Everyone who can see the card
-- can see the signature.
--
-- Run after 20270101120000_remove_time_off_day.sql. Re-runnable; applied by
-- hand in Studio.

begin;

create table if not exists public.timecard_signatures (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  period_start date not null,
  -- Inclusive: the last day of the period.
  period_end date not null,
  image text not null check (image like 'data:image/png;base64,%' and length(image) <= 400000),
  signed_at timestamptz not null default now(),
  check (period_end >= period_start and period_end - period_start <= 31),
  unique (user_id, period_start, period_end)
);
create index if not exists timecard_signatures_company_idx
  on public.timecard_signatures(company_id, period_start);
alter table public.timecard_signatures enable row level security;

drop policy if exists timecard_signatures_view on public.timecard_signatures;
create policy timecard_signatures_view on public.timecard_signatures for select to authenticated
  using (
    (user_id = auth.uid() and company_id = public.current_company_id())
    or public.has_role(auth.uid(), 'super_admin')
    or public.has_role(auth.uid(), 'company_admin', company_id)
    or (company_id = public.current_company_id() and public.supervises(auth.uid(), user_id))
  );

-- Inserts and updates only through sign_timecard(); a delete withdraws or
-- clears a signature.
drop policy if exists timecard_signatures_clear on public.timecard_signatures;
create policy timecard_signatures_clear on public.timecard_signatures for delete to authenticated
  using (
    user_id = auth.uid()
    or public.has_role(auth.uid(), 'super_admin')
    or public.has_role(auth.uid(), 'company_admin', company_id)
    or (company_id = public.current_company_id() and public.can_manage_timecard(auth.uid(), user_id))
  );

grant select, delete on public.timecard_signatures to authenticated;
grant all on public.timecard_signatures to service_role;

create table if not exists public.user_signatures (
  user_id uuid primary key references auth.users(id) on delete cascade,
  image text not null check (image like 'data:image/png;base64,%' and length(image) <= 400000),
  updated_at timestamptz not null default now()
);
alter table public.user_signatures enable row level security;

drop policy if exists user_signatures_own on public.user_signatures;
create policy user_signatures_own on public.user_signatures for all to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

grant select, insert, update, delete on public.user_signatures to authenticated;
grant all on public.user_signatures to service_role;

create or replace function public.sign_timecard(
  _period_start date,
  _period_end date,
  _image text,
  _save boolean default false
)
returns timestamptz
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  cid uuid := public.current_company_id();
  on_ boolean;
  stamp timestamptz := now();
begin
  if caller is null then raise exception 'not authenticated'; end if;
  if cid is null then raise exception 'Pick a company first.'; end if;
  if not public.is_member(caller, cid) then raise exception 'not authorized'; end if;

  select coalesce((c.settings ->> 'timecard_signatures')::boolean, false) into on_
    from public.companies c where c.id = cid;
  if not coalesce(on_, false) then
    raise exception 'Time card signing is turned off for this company.';
  end if;

  if _period_start is null or _period_end is null
     or _period_end < _period_start or _period_end - _period_start > 31 then
    raise exception 'That isn''t a pay period.';
  end if;
  if _image is null or _image not like 'data:image/png;base64,%' or length(_image) > 400000 then
    raise exception 'That signature couldn''t be read. Please sign again.';
  end if;

  insert into public.timecard_signatures (company_id, user_id, period_start, period_end, image, signed_at)
  values (cid, caller, _period_start, _period_end, _image, stamp)
  on conflict (user_id, period_start, period_end)
    do update set image = excluded.image, signed_at = excluded.signed_at, company_id = excluded.company_id;

  if _save then
    insert into public.user_signatures (user_id, image, updated_at)
    values (caller, _image, stamp)
    on conflict (user_id) do update set image = excluded.image, updated_at = excluded.updated_at;
  end if;

  return stamp;
end; $$;
revoke all on function public.sign_timecard(date, date, text, boolean) from public, anon;
grant execute on function public.sign_timecard(date, date, text, boolean) to authenticated;

commit;

notify pgrst, 'reload schema';
