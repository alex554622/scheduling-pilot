import { daysBetween, fromDayString, toDayString } from "@/lib/day-string";

/**
 * Where a pay period starts. A week starts on the company's week-start day
 * (Company rules → Pay periods). A bi-weekly period is two of those weeks,
 * and which one is "week 1" comes from `week1` — any day in a week the company
 * calls week 1 ("YYYY-MM-DD"). Without it, the two weeks run from the week
 * holding the day asked about, as they always have.
 */

/** Local midnight on the week-start day on or before `d`. */
export function weekStartOf(d: Date, weekStartDay: number): Date {
  const x = new Date(d);
  const back = (x.getDay() - weekStartDay + 7) % 7;
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - back);
  return x;
}

/** The first day of the period holding `d`. */
export function payPeriodStart(
  d: Date,
  weekStartDay: number,
  biweekly: boolean,
  week1?: string | null,
): Date {
  const start = weekStartOf(d, weekStartDay);
  if (!biweekly || !week1 || !/^\d{4}-\d{2}-\d{2}$/.test(week1)) return start;
  const w1 = toDayString(weekStartOf(fromDayString(week1), weekStartDay));
  const weeks = Math.round(daysBetween(w1, toDayString(start)) / 7);
  // An odd number of weeks from a week 1 is a week 2: its period began a week earlier.
  if (Math.abs(weeks) % 2 === 1) start.setDate(start.getDate() - 7);
  return start;
}

/** 1 or 2: which week of its bi-weekly period `d` falls in. */
export function payWeekNumber(d: Date, weekStartDay: number, week1?: string | null): 1 | 2 {
  const start = payPeriodStart(d, weekStartDay, true, week1);
  return weekStartOf(d, weekStartDay).getTime() === start.getTime() ? 1 : 2;
}
