/**
 * The pay codes a timecard note can carry, from the department's scheduling
 * sheet ("PD SCHEDULING INFO"): its Time off and Pay categories lists, in the
 * sheet's order. The sheet's Hours list is shift times, not codes, and is left
 * out on purpose.
 *
 * Stored on the note as written here, so changing a label leaves older notes
 * reading the old one — add a new entry rather than renaming one in use.
 */

export const TIME_OFF_CODES = [
  "Holiday",
  "Bereavement",
  "Sick",
  "Vacation",
  "Admin Taken",
  "Comp-Time",
  "Floating Holiday",
] as const;

export const PAY_CATEGORY_CODES = [
  "Safety Holiday OT= SOH",
  "OJI-Safety",
  "Safety light duty",
  "Regular Holiday= RH",
  "Training=TR",
  "Jury Duty",
  "Brevmnt=BV",
  "Comp-Time earned=CE",
  "Comp-Time Taken=CT",
  "Holiday=H",
  "Sick=S",
  "SF Reg Holiday=SRH",
  "Safety Overtime=SOT",
  "Union Release Time= URT",
  "MD Leave",
  "Safety-Military Leave",
  "Safety Reg. Earnings=SP",
  "Safety-Admin Leave",
  "Holiday Worked= OH",
  "Admin leave w/pay",
  "OJI-Safety Dr. Appt",
  "Light Duty",
  "Regular Earnings= P",
  "Overtime= O",
  "FMLA- Sick",
  "FMLA- Vacation",
  "FMLA-No Pay",
  "Overtime-Records Management=OTR",
] as const;

/** Each code's hours over the notes given, in the order the codes first appear. */
export function payCodeTotals(
  notes: { kind: string; pay_code?: string | null; hours: number | null }[],
): { code: string; hours: number }[] {
  const sums = new Map<string, number>();
  for (const n of notes) {
    if (n.kind !== "pay_code" || !n.pay_code) continue;
    sums.set(n.pay_code, (sums.get(n.pay_code) ?? 0) + Number(n.hours ?? 0));
  }
  return [...sums].map(([code, hours]) => ({ code, hours }));
}
