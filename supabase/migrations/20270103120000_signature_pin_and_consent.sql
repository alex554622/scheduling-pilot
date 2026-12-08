-- A signing PIN and an e-signature agreement for time card signatures.
--
-- Every e-signature now needs the signer's own 4–6 digit signing PIN. The
-- first time someone signs (or saves a signature) they create it; after
-- that it is asked for at every signature. Only a bcrypt hash is kept, in a
-- table nobody can read directly. Five wrong PINs in a row lock signing for
-- 15 minutes. A forgotten PIN is reset by an admin, or a supervisor who may
-- manage that person's time card; the person then creates a new one.
--
-- The signer must also accept the electronic signature agreement shown in
-- the dialog (that the signature authenticates the document and that they
-- keep their account and PIN private). The agreement text they accepted is
-- stored with the signature.
--
-- Replaces sign_timecard(date, date, text, boolean) from
-- 20270102120000_timecard_signatures.sql: the new one takes the PIN and the
-- agreement, and answers with a status instead of raising on a wrong PIN, so
-- the failed-attempt count isn't rolled back.
--
-- Run after 20270102120000_timecard_signatures.sql. Re-runnable; applied by
-- hand in Studio.

begin;

create extension if not exists pgcrypto with schema extensions;

alter table public.timecard_signatures add column if not exists consent text;

create table if not exists public.signature_pins (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pin_hash text not null,
  failed_attempts int not null default 0,
  locked_until timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.signature_pins enable row level security;
-- No policies: only the functions below (security definer) touch it.
revoke all on public.signature_pins from public, anon, authenticated;
grant all on public.signature_pins to service_role;

/** 'ok' | 'no_pin' | 'wrong' | 'locked'. Counts a wrong PIN and locks after five. */
create or replace function public.check_signature_pin(_user uuid, _pin text)
returns text
language plpgsql security definer set search_path = public, extensions
as $$
declare
  r public.signature_pins%rowtype;
begin
  select * into r from public.signature_pins where user_id = _user for update;
  if not found then return 'no_pin'; end if;
  if r.locked_until is not null and r.locked_until > now() then return 'locked'; end if;
  if _pin is not null and extensions.crypt(_pin, r.pin_hash) = r.pin_hash then
    update public.signature_pins set failed_attempts = 0, locked_until = null where user_id = _user;
    return 'ok';
  end if;
  update public.signature_pins
     set failed_attempts = case when r.failed_attempts + 1 >= 5 then 0 else r.failed_attempts + 1 end,
         locked_until = case when r.failed_attempts + 1 >= 5 then now() + interval '15 minutes' else null end
   where user_id = _user;
  return case when r.failed_attempts + 1 >= 5 then 'locked' else 'wrong' end;
end; $$;
revoke all on function public.check_signature_pin(uuid, text) from public, anon, authenticated;

create or replace function public.signature_pin_status()
returns jsonb
language sql stable security definer set search_path = public
as $$
  select jsonb_build_object(
    'has_pin', exists (select 1 from public.signature_pins where user_id = auth.uid()),
    'locked_until', (select locked_until from public.signature_pins
                      where user_id = auth.uid() and locked_until > now())
  );
$$;
revoke all on function public.signature_pin_status() from public, anon;
grant execute on function public.signature_pin_status() to authenticated;

/** Create the caller's PIN, or change it (needs the current one). */
create or replace function public.set_signature_pin(_pin text, _current_pin text default null)
returns jsonb
language plpgsql security definer set search_path = public, extensions
as $$
declare
  caller uuid := auth.uid();
  st text;
begin
  if caller is null then raise exception 'not authenticated'; end if;
  if _pin is null or _pin !~ '^\d{4,6}$' then
    return jsonb_build_object('ok', false, 'error', 'bad_pin');
  end if;
  if exists (select 1 from public.signature_pins where user_id = caller) then
    st := public.check_signature_pin(caller, _current_pin);
    if st <> 'ok' then
      return jsonb_build_object('ok', false, 'error', st, 'attempts_left',
        (select 5 - failed_attempts from public.signature_pins where user_id = caller),
        'locked_until', (select locked_until from public.signature_pins where user_id = caller));
    end if;
  end if;
  insert into public.signature_pins (user_id, pin_hash, failed_attempts, locked_until, updated_at)
  values (caller, extensions.crypt(_pin, extensions.gen_salt('bf', 10)), 0, null, now())
  on conflict (user_id) do update
    set pin_hash = excluded.pin_hash, failed_attempts = 0, locked_until = null, updated_at = now();
  return jsonb_build_object('ok', true);
end; $$;
revoke all on function public.set_signature_pin(text, text) from public, anon;
grant execute on function public.set_signature_pin(text, text) to authenticated;

/** An admin, or a supervisor who may manage their time card, clears someone's forgotten PIN. */
create or replace function public.reset_signature_pin(_user uuid)
returns void
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  cid uuid := public.current_company_id();
begin
  if caller is null then raise exception 'not authenticated'; end if;
  if not (
    public.has_role(caller, 'super_admin')
    or (cid is not null and public.is_member(_user, cid) and (
      public.has_role(caller, 'company_admin', cid)
      or public.can_manage_timecard(caller, _user)
    ))
  ) then
    raise exception 'not authorized';
  end if;
  delete from public.signature_pins where user_id = _user;
end; $$;
revoke all on function public.reset_signature_pin(uuid) from public, anon;
grant execute on function public.reset_signature_pin(uuid) to authenticated;

drop function if exists public.sign_timecard(date, date, text, boolean);

/**
 * Signs the caller's own card for a period. Answers
 *   { ok: true, signed_at }  or
 *   { ok: false, error: 'no_pin' | 'wrong' | 'locked', attempts_left, locked_until }.
 */
create or replace function public.sign_timecard(
  _period_start date,
  _period_end date,
  _image text,
  _save boolean,
  _pin text,
  _consent text
)
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  caller uuid := auth.uid();
  cid uuid := public.current_company_id();
  on_ boolean;
  st text;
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
  if _consent is null or length(trim(_consent)) < 20 or length(_consent) > 4000 then
    raise exception 'Please read and accept the electronic signature agreement.';
  end if;

  st := public.check_signature_pin(caller, _pin);
  if st <> 'ok' then
    return jsonb_build_object('ok', false, 'error', st,
      'attempts_left', (select 5 - failed_attempts from public.signature_pins where user_id = caller),
      'locked_until', (select locked_until from public.signature_pins where user_id = caller));
  end if;

  insert into public.timecard_signatures
    (company_id, user_id, period_start, period_end, image, signed_at, consent)
  values (cid, caller, _period_start, _period_end, _image, stamp, _consent)
  on conflict (user_id, period_start, period_end)
    do update set image = excluded.image, signed_at = excluded.signed_at,
                  company_id = excluded.company_id, consent = excluded.consent;

  if _save then
    insert into public.user_signatures (user_id, image, updated_at)
    values (caller, _image, stamp)
    on conflict (user_id) do update set image = excluded.image, updated_at = excluded.updated_at;
  end if;

  return jsonb_build_object('ok', true, 'signed_at', stamp);
end; $$;
revoke all on function public.sign_timecard(date, date, text, boolean, text, text) from public, anon;
grant execute on function public.sign_timecard(date, date, text, boolean, text, text) to authenticated;

commit;

notify pgrst, 'reload schema';
