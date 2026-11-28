/**
 * Timecard approval, worked out from the approvals on file. Pure: no React, no
 * database. The rows come from `timecard_approvals`
 * (20261209120000_timecard_approvals.sql); days are "YYYY-MM-DD" strings, both
 * ends of a period included.
 *
 * An approved period is locked: the database refuses punch changes on its
 * days until it is un-approved. The card uses `isDayApproved` to hide the edit
 * controls the database would refuse anyway.
 */

export interface TimecardApproval {
  id: string;
  user_id: string;
  company_id: string;
  period_start: string;
  period_end: string;
  approved_by: string | null;
  approved_at: string;
  /** The approver's name as it was when they approved. */
  approved_by_name?: string | null;
}

export type ApprovalState =
  /** Nothing in the period is approved. */
  | { kind: "none" }
  /** One approval covers every day of the period (this one, or a longer one around it). */
  | { kind: "approved"; approval: TimecardApproval; exact: boolean }
  /** Some days are approved, some are not: a different period was approved. */
  | { kind: "partial"; approvals: TimecardApproval[] };

/** Whether the two day ranges share at least one day. */
export function overlaps(aStart: string, aEnd: string, bStart: string, bEnd: string): boolean {
  return aStart <= bEnd && aEnd >= bStart;
}

/** How the period from `first` to `last` (both included) stands. */
export function approvalState(
  approvals: readonly TimecardApproval[],
  first: string,
  last: string,
): ApprovalState {
  const touching = approvals
    .filter((a) => overlaps(a.period_start, a.period_end, first, last))
    .sort((a, b) => a.period_start.localeCompare(b.period_start));
  if (touching.length === 0) return { kind: "none" };
  const whole = touching.find((a) => a.period_start <= first && a.period_end >= last);
  if (whole) {
    return {
      kind: "approved",
      approval: whole,
      exact: whole.period_start === first && whole.period_end === last,
    };
  }
  return { kind: "partial", approvals: touching };
}

/** Whether the day is in an approved period, so its punches are locked. */
export function isDayApproved(approvals: readonly TimecardApproval[], day: string): boolean {
  return approvals.some((a) => a.period_start <= day && a.period_end >= day);
}

/**
 * Whether this period can be approved now: nothing in it is approved yet, and
 * it has started (`today` is on or after its first day). The database checks
 * both again.
 */
export function canApprovePeriod(
  approvals: readonly TimecardApproval[],
  first: string,
  last: string,
  today: string,
): boolean {
  return first <= today && approvalState(approvals, first, last).kind === "none";
}

/**
 * The approval that "Un-approve" removes: the one covering the whole period,
 * exact or longer. A partial overlap is un-approved from its own period.
 */
export function approvalToRemove(
  approvals: readonly TimecardApproval[],
  first: string,
  last: string,
): TimecardApproval | null {
  const s = approvalState(approvals, first, last);
  return s.kind === "approved" ? s.approval : null;
}
