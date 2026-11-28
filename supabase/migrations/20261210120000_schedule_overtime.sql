-- Schedule-based overtime as a position rule.
--
-- Run AFTER 20261206120000_position_rules.sql.
--
-- Two new keys a position may set in position_rules.rules:
--   schedule_overtime              bool  count overtime as time worked outside
--                                        the published schedule, instead of
--                                        the hours-a-day / hours-a-week rules
--   schedule_ot_threshold_minutes  int   time outside the shift shorter than
--                                        this stays regular (default 30)
--
-- Nothing is stored or enforced by the database: like every other hour on
-- the time card, overtime is worked out from punches and published shifts
-- when the card is read (src/lib/schedule-overtime.ts). This migration only
-- lets clean_position_rules() accept the two keys; it is otherwise the
-- function from 20261206120000_position_rules.sql, unchanged.
--
-- Re-runnable. Paste the whole file into the Studio SQL editor.

create or replace function public.clean_position_rules(_rules jsonb)
returns jsonb language plpgsql immutable set search_path = public
as $$
declare
  k text;
  v jsonb;
  n numeric;
  out_rules jsonb := '{}'::jsonb;
begin
  if _rules is null then return out_rules; end if;
  if jsonb_typeof(_rules) <> 'object' then raise exception 'position rules must be an object'; end if;

  for k, v in select * from jsonb_each(_rules) loop
    -- null means "use the company's setting": leave the key out.
    if v is null or jsonb_typeof(v) = 'null' then continue; end if;
    -- Retired team rule.
    if k = 'staff_see_only_self' then continue; end if;

    if k in ('require_geofence', 'require_gps', 'allow_kiosk', 'schedule_lateness',
             'allow_break_10', 'allow_break_30', 'allow_break_60', 'require_edit_note',
             'staff_see_coworkers', 'cap_break_to_length', 'schedule_overtime') then
      if jsonb_typeof(v) <> 'boolean' then raise exception '% must be true or false', k; end if;
    elsif k = 'early_clock_in_minutes' and v = 'false'::jsonb then
      null; -- no limit for this position, whatever the company sets
    elsif k in ('early_clock_in_minutes', 'late_grace_minutes', 'punch_round_minutes', 'auto_meal_minutes',
                'schedule_ot_threshold_minutes') then
      if jsonb_typeof(v) <> 'number' then raise exception '% must be a number', k; end if;
      n := (v #>> '{}')::numeric;
      if n <> trunc(n) or n < 0 then raise exception '% must be a whole number of minutes', k; end if;
      if k = 'early_clock_in_minutes' and n > 720 then raise exception 'early clock-in can be at most 720 minutes'; end if;
      if k = 'late_grace_minutes' and n > 240 then raise exception 'the grace period can be at most 240 minutes'; end if;
      if k = 'punch_round_minutes' and n > 60 then raise exception 'rounding can be at most 60 minutes'; end if;
      if k = 'auto_meal_minutes' and n > 180 then raise exception 'an automatic meal break can be at most 180 minutes'; end if;
      if k = 'schedule_ot_threshold_minutes' and n > 240 then raise exception 'the overtime threshold can be at most 240 minutes'; end if;
    elsif k in ('daily_overtime_hours', 'daily_double_time_hours', 'overtime_threshold_hours') then
      if jsonb_typeof(v) <> 'number' then raise exception '% must be a number', k; end if;
      n := (v #>> '{}')::numeric;
      if n < 0 or n > 168 then raise exception '% must be between 0 and 168 hours', k; end if;
    elsif k in ('break_reminder_hours', 'lunch_reminder_hours', 'auto_meal_after_hours') then
      if jsonb_typeof(v) <> 'number' then raise exception '% must be a number', k; end if;
      n := (v #>> '{}')::numeric;
      if n < 0 or n > 24 then raise exception '% must be between 0 and 24 hours', k; end if;
    else
      raise exception 'unknown position rule: %', k;
    end if;

    out_rules := out_rules || jsonb_build_object(k, v);
  end loop;
  return out_rules;
end; $$;
