/**
 * Schedule-based overtime: time worked outside the published shift.
 *
 * A position can count overtime this way instead of by hours a day or a week
 * (`schedule_overtime` in its rules). The two never stack: with this on, the
 * daily, double-time and weekly thresholds are ignored for that position.
 *
 * The rule:
 * - Only published shifts count, matched to a clock-in the same way lateness
 *   is (`matchShift`): the shift under way, or the next one within 4 hours.
 *   A clock-in with no shift is all regular time — there is no schedule to be
 *   outside of.
 * - Before the shift and after it are judged separately. Each side is the
 *   time on the clock outside the shift, summed over every clock-in of that
 *   shift (back from lunch counts with the first).
 * - A side that reaches the threshold is overtime in full. A side shorter than
 *   it is regular. With a 30-minute threshold, staying 45 minutes is 45
 *   minutes of overtime; coming in 20 minutes early is 20 minutes regular.
 * - Nothing is stored. Like every other hour on the card it is read fresh
 *   from punches and shifts, and actual clock times are never changed.
 *
 * Pure, so the card, the print copy, the PDF and the tests agree.
 */
import { translate } from "@/lib/i18n";
import { matchShift, type ScheduledShift } from "@/lib/lateness";

export interface OvertimeSpan {
  /** Clock-in and clock-out as counted (rounded, when the card rounds). */
  inMs: number;
  outMs: number;
  /** Paid time in the span: clock time less unpaid breaks. Caps its overtime. */
  workedMs: number;
}

const before = (a0: number, a1: number, t: number) => Math.max(0, Math.min(a1, t) - a0);
const after = (a0: number, a1: number, t: number) => Math.max(0, a1 - Math.max(a0, t));

/**
 * Overtime for each span, in the order given. Spans still on the clock should
 * be left out by the caller: they have no hours yet.
 */
export function scheduleOvertimeMs(
  spans: OvertimeSpan[],
  shifts: ScheduledShift[],
  userId: string,
  thresholdMinutes: number,
): number[] {
  const thresholdMs = Math.max(0, thresholdMinutes) * 60_000;
  const out = spans.map(() => 0);
  // Spans grouped by the shift their clock-in belongs to.
  const byShift = new Map<string, { shift: ScheduledShift; idx: number[] }>();
  spans.forEach((s, i) => {
    if (s.outMs <= s.inMs) return;
    const shift = matchShift(shifts, userId, s.inMs);
    if (!shift) return;
    const g = byShift.get(shift.id);
    if (g) g.idx.push(i);
    else byShift.set(shift.id, { shift, idx: [i] });
  });

  for (const { shift, idx } of byShift.values()) {
    const start = new Date(shift.starts_at).getTime();
    const end = new Date(shift.ends_at).getTime();
    const early = idx.map((i) => before(spans[i].inMs, spans[i].outMs, start));
    const late = idx.map((i) => after(spans[i].inMs, spans[i].outMs, end));
    const sum = (xs: number[]) => xs.reduce((n, x) => n + x, 0);
    const earlyCounts = sum(early) > 0 && sum(early) >= thresholdMs;
    const lateCounts = sum(late) > 0 && sum(late) >= thresholdMs;
    idx.forEach((i, k) => {
      const ot = (earlyCounts ? early[k] : 0) + (lateCounts ? late[k] : 0);
      out[i] = Math.min(ot, Math.max(0, spans[i].workedMs));
    });
  }
  return out;
}

/** The period's split when overtime follows the schedule: no double time, no weekly rule. */
export function splitBySchedule(dayWorkedMs: number[], dayOvertimeMs: number[]) {
  const workedMs = dayWorkedMs.reduce((n, x) => n + x, 0);
  const overtimeMs = dayOvertimeMs.reduce((n, x, i) => n + Math.min(x, dayWorkedMs[i] ?? 0), 0);
  return { regularMs: Math.max(0, workedMs - overtimeMs), overtimeMs, doubleTimeMs: 0 };
}

/** The line under the totals saying how overtime was counted. */
export function scheduleOvertimeNote(thresholdMinutes: number): string {
  return translate(
    "Overtime is time worked outside the published schedule: {n} min or more before the shift or after it. Days with no published shift are regular time.",
    { n: thresholdMinutes },
  );
}
