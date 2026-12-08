-- Face clock-in: delete face data automatically (retention schedule).
--
-- HOW TO APPLY: open Studio (supabase.schedulingpilot.com) -> SQL editor,
-- paste this whole file and press Run. Run it AFTER
-- 20261201120000_face_model_human.sql. It is safe to run again.
-- Do not use the supabase CLI or MCP tools; they point at the old project.
--
-- The privacy policy (/privacy#biometrics) and the aviso (section 7) promise
-- this schedule, so keep them in step with it:
--
--   1. Leaving a company deletes that person's face for that company at once:
--      removed by an admin, left by themselves, or the former-employee record
--      forgotten. Every one of those paths changes company_memberships (status
--      'revoked' or 'left', or the row is deleted), so one trigger there covers
--      them all, including any added later. Suspension keeps the face: it is
--      temporary, and the kiosk already ignores anyone who isn't active.
--   2. A face not used to clock in for 3 years is deleted (the Illinois BIPA
--      outer limit). "Used" = the kiosk recognised it; enrolling or approving
--      a new face starts the clock again.
--   3. A self-scan still waiting for an admin after 30 days is deleted.
--
-- 2 and 3 are done by purge_expired_face_data(), which the app server calls
-- every hour (src/lib/server/notification-sweeper.ts). It also deletes any face
-- whose owner is no longer an active or suspended member, as a safety net for
-- anything the trigger missed (and, the first time, for people who left before
-- this file was run).

-- ------------------------------------------------------------- last used --

alter table public.employee_faces add column if not exists last_used_at timestamptz;

-- A kiosk match is the only thing that creates a ticket, so a new ticket means
-- the face was just used. Done here rather than in kiosk_face_match so that
-- function stays as it is.
create or replace function public.face_ticket_marks_used()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  update public.employee_faces
     set last_used_at = now()
   where user_id = new.user_id and company_id = new.company_id;
  return new;
end; $$;
revoke all on function public.face_ticket_marks_used() from public, anon, authenticated;

drop trigger if exists kiosk_face_tickets_mark_used on public.kiosk_face_tickets;
create trigger kiosk_face_tickets_mark_used
  after insert on public.kiosk_face_tickets
  for each row execute function public.face_ticket_marks_used();

-- --------------------------------------------------- leaving the company --

create or replace function public.delete_member_face_data(_user uuid, _company uuid)
returns void
language plpgsql security definer set search_path = public
as $$
begin
  delete from public.kiosk_face_tickets where user_id = _user and company_id = _company;
  delete from public.employee_face_requests where user_id = _user and company_id = _company;
  delete from public.employee_faces where user_id = _user and company_id = _company;
end; $$;
revoke all on function public.delete_member_face_data(uuid, uuid) from public, anon, authenticated;

create or replace function public.membership_end_deletes_face()
returns trigger
language plpgsql security definer set search_path = public
as $$
begin
  if tg_op = 'DELETE' then
    perform public.delete_member_face_data(old.user_id, old.company_id);
    return old;
  end if;
  if new.status in ('revoked', 'left') and old.status is distinct from new.status then
    perform public.delete_member_face_data(new.user_id, new.company_id);
  end if;
  return new;
end; $$;
revoke all on function public.membership_end_deletes_face() from public, anon, authenticated;

drop trigger if exists company_memberships_end_deletes_face on public.company_memberships;
create trigger company_memberships_end_deletes_face
  after update of status or delete on public.company_memberships
  for each row execute function public.membership_end_deletes_face();

-- ---------------------------------------------------------------- sweep --

create or replace function public.purge_expired_face_data()
returns jsonb
language plpgsql security definer set search_path = public
as $$
declare
  former_faces int;
  unused_faces int;
  old_requests int;
  former_requests int;
  tickets int;
begin
  -- No longer working there (safety net for the trigger above).
  delete from public.employee_faces f
   where not exists (select 1 from public.company_memberships m
                      where m.user_id = f.user_id and m.company_id = f.company_id
                        and m.status in ('active', 'suspended'));
  get diagnostics former_faces = row_count;

  delete from public.employee_face_requests r
   where not exists (select 1 from public.company_memberships m
                      where m.user_id = r.user_id and m.company_id = r.company_id
                        and m.status in ('active', 'suspended'));
  get diagnostics former_requests = row_count;

  -- Not used to clock in for 3 years (counting from enrolment if never used).
  delete from public.employee_faces
   where greatest(coalesce(last_used_at, updated_at), updated_at) < now() - interval '3 years';
  get diagnostics unused_faces = row_count;

  -- Self-scans no admin approved or rejected within 30 days.
  delete from public.employee_face_requests
   where submitted_at < now() - interval '30 days';
  get diagnostics old_requests = row_count;

  -- Tickets live 90 seconds; also drop any whose face is gone.
  delete from public.kiosk_face_tickets t
   where t.expires_at < now()
      or not exists (select 1 from public.employee_faces f
                      where f.user_id = t.user_id and f.company_id = t.company_id);
  get diagnostics tickets = row_count;

  return jsonb_build_object(
    'former_faces', former_faces,
    'unused_faces', unused_faces,
    'former_requests', former_requests,
    'old_requests', old_requests,
    'tickets', tickets
  );
end; $$;
revoke all on function public.purge_expired_face_data() from public, anon, authenticated;
grant execute on function public.purge_expired_face_data() to service_role;

-- Run once now, so people who left before today are cleared straight away.
select public.purge_expired_face_data();
