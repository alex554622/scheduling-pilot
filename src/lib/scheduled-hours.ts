/**
 * Scheduled hours: how long the shifts on a schedule add up to.
 *
 * A shift counts from its start to its end, meal breaks included, the same as
 * Reports and the schedule PDF. Breaks come off worked time on the timecard;
 * a shift has no break of its own to take off. An overnight shift counts in
 * full on the day it starts, which is the day it is drawn on.
 */
export interface TimedShift {
  starts_at: string;
  ends_at: string;
}

export function scheduledMinutes(shifts: TimedShift[]): number {
  return shifts.reduce(
    (sum, s) => sum + (new Date(s.ends_at).getTime() - new Date(s.starts_at).getTime()) / 60_000,
    0,
  );
}

/** "38", "38.5", "38.75": no trailing zeros, at most two decimals. */
export function formatHours(minutes: number): string {
  return String(Math.round((minutes / 60) * 100) / 100);
}
