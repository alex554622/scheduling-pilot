-- Pay codes on a timecard's Notes.
--
-- A fourth kind of note: a pay code ("Brevmnt=BV", "Sick", "Training=TR")
-- with the hours it covers on that day. The card's Notes section totals the
-- hours per code at the foot, so payroll reads Bereavement 16.00 hrs without
-- adding anything up.
--
--   pay_code  the code as picked from the list, e.g. 'Brevmnt=BV'
--
-- The list itself lives in the app (src/lib/pay-codes.ts); the column takes
-- any text so a code added there needs no database change.
--
-- Re-runnable; applied by hand in Studio.

alter table public.timecard_notes
  add column if not exists pay_code text;

alter table public.timecard_notes drop constraint if exists timecard_notes_kind_check;
alter table public.timecard_notes
  add constraint timecard_notes_kind_check check (kind in ('day', 'note', 'ot_slip', 'pay_code'));

-- A pay-code note always names its code and its hours; nothing else has a code.
alter table public.timecard_notes drop constraint if exists timecard_notes_pay_code_check;
alter table public.timecard_notes
  add constraint timecard_notes_pay_code_check check (
    (kind = 'pay_code' and pay_code is not null and length(trim(pay_code)) > 0 and hours is not null)
    or (kind <> 'pay_code' and pay_code is null)
  );

notify pgrst, 'reload schema';
