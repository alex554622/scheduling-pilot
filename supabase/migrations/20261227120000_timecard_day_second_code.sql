-- A second pay code on a timecard day.
--
-- Some days pay two ways at once: on a holiday someone works 4 hours (Holiday
-- Worked= OH, read live from the punches) and the company pays another 4 hours
-- of Holiday they didn't work. The day's main code stays as it was; the second
-- one is always hours off the clock, typed in:
--
--   extra_code   the second code, from the company's list (usually "Holiday")
--   extra_hours  its hours; added to the card's total on top of what was worked
--
-- Both set or both empty. Policies are the table's own, unchanged.
--
-- Run after 20261220120000_timecard_day_pay_codes.sql. Re-runnable; applied by
-- hand in Studio.

begin;

alter table public.timecard_day_codes
  add column if not exists extra_code text,
  add column if not exists extra_hours numeric(5, 2);

alter table public.timecard_day_codes
  drop constraint if exists timecard_day_codes_extra_check;
alter table public.timecard_day_codes
  add constraint timecard_day_codes_extra_check check (
    (extra_code is null and extra_hours is null)
    or (length(trim(extra_code)) between 1 and 80 and extra_hours > 0 and extra_hours <= 24)
  );

commit;

notify pgrst, 'reload schema';
