import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";

export type AppRules = {
  overtime_threshold_hours: number;
  /** Hours in one day before overtime. 0 = off. */
  daily_overtime_hours: number;
  /** Hours in one day before double time. 0 = off. */
  daily_double_time_hours: number;
  /** 30 = clock-in/out round to the half hour for counting hours; 0 = off. See `halfHourRoundingOn`. */
  punch_round_minutes: number;
  workday_start_hour: number;
  require_geofence: boolean;
  allow_break_10: boolean;
  allow_break_30: boolean;
  allow_break_60: boolean;
  /**
   * Record a break as the length the employee picked, not the clock time it
   * actually took. A 30 that ran 37 comes off the shift as 30. A break cut
   * short still counts as what it was, and is flagged either way — see
   * `readBreak` in `@/lib/timecard-totals`.
   */
  cap_break_to_length: boolean;
  /** Flag an employee who has worked this long with no break. 0 turns it off. */
  break_reminder_hours: number;
  /** Same, for a proper meal break (a 30 or 60). 0 turns it off. */
  lunch_reminder_hours: number;
  auto_clockout_hours: number;
  /**
   * Ask "Are you still working?" once someone has been clocked in this many
   * hours: a push from the server (push_still_working) and a pop-up in the app
   * (`@/components/still-working-check`). 0 = off. Admins and supervisors both
   * set it — see 20270108120000_still_working_check.sql.
   */
  still_working_hours: number;
  week_start_day: number;
  /**
   * Any day in a week the company calls "week 1" of its bi-weekly pay period
   * ("YYYY-MM-DD"); "" = the two weeks start from whichever week is on screen.
   * See `@/lib/pay-period`.
   */
  pay_period_week1: string;
  allow_shift_trades: boolean;
  allow_time_off_requests: boolean;
  schedule_advance_notice_hours: number;
  /**
   * Keep admins off the rosters — the dashboard, the schedule grid, timecards,
   * and who a shift can be traded with. On every screen and for every viewer,
   * so a hidden admin is hidden from their own grid too. A platform admin
   * looking in from outside the company still sees everyone.
   */
  hide_admins_from_staff: boolean;
  /**
   * Whether an employee's dashboard lists the coworkers in their own
   * department. Off (the default), it shows only them — their own status and
   * their own shift — and `company_presence()` hands them nothing but their
   * own row. A position can set its own in Employee position rules. Supervisors always see the
   * departments they run; admins see everyone.
   */
  staff_see_coworkers: boolean;
  /**
   * Each department as its own group: an employee sees only the people,
   * open shifts, time off and trades of their own department (plus people with no
   * department, their supervisors and anyone they supervise). The schedule is
   * not narrowed by it: everyone sees everyone's shifts except ghosts. Enforced
   * by the database —
   * 20261129120000_department_separation.sql. Admins always see everything.
   */
  departments_separate: boolean;
  /**
   * Read clock-ins against the published schedule and mark anyone who arrives
   * after their shift start as late, on the time clock and the timecard. Off,
   * the schedule and the clock know nothing of each other. See `@/lib/lateness`.
   */
  schedule_lateness: boolean;
  /** Minutes after the shift start that still count as on time. */
  late_grace_minutes: number;
  /**
   * Supervisors may record absences on their people's cards. (Time-off
   * requests always go through supervisors, then an admin.)
   */
  supervisors_approve_time_off: boolean;
  /** Supervisors may fix their people's punches and write notes on their cards. */
  supervisors_edit_timecards: boolean;
  /** Supervisors may add, change and remove shifts for their departments. */
  supervisors_edit_schedule: boolean;
  /**
   * How many minutes before a published shift (that day) someone may clock in.
   * null = any time. Enforced by clock_punch and kiosk_punch.
   */
  early_clock_in_minutes: number | null;
  /** Refuse a clock-in/out made with GPS off, instead of letting it through and telling the admins. */
  require_gps: boolean;
  /** Whether the shared clock-in tablet takes this person's code. */
  allow_kiosk: boolean;
  /**
   * Ask for an assignment after clock-in: right after clocking in the person
   * picks what they are working on (their position's list, else the company's),
   * and the timecard shows it on that day with the hours.
   */
  ask_assignment_at_clock_in: boolean;
  /** An admin or supervisor changing someone's punches must give a reason. */
  require_edit_note: boolean;
  /**
   * Employees review and e-sign their own time card for each pay period
   * (finger, pen or mouse), with the date and time stamped by the server. See
   * `@/components/timecard-signature` and sign_timecard().
   */
  timecard_signatures: boolean;
  /** Minutes taken off a long enough shift as an unpaid meal break. 0 = off. */
  auto_meal_minutes: number;
  /** Only shifts at least this many hours long get the automatic meal break. */
  auto_meal_after_hours: number;
  /**
   * Overtime is time worked outside the published schedule, instead of the
   * hours-a-day and hours-a-week rules. See `@/lib/schedule-overtime`.
   */
  schedule_overtime: boolean;
  /** Time outside the schedule shorter than this stays regular. */
  schedule_ot_threshold_minutes: number;
  /** 30- and 60-minute breaks stay in the hours, like the 10. */
  paid_meal_breaks: boolean;
  /** Mark hours worked inside a time window on the card ("Night differential"). */
  diff_enabled: boolean;
  diff_label: string;
  /** "22:00" — wall-clock time the window opens. */
  diff_start: string;
  /** When it closes. Earlier than the start means it runs past midnight. */
  diff_end: string;
  /**
   * The Company rules a supervisor may change, by key. An admin picks them by
   * group (`RULE_GROUPS`) under "What supervisors can do"; empty = none.
   * Enforced by save_company_rules().
   */
  supervisor_rule_keys: string[];
};

/**
 * The Company rules in the groups an admin can let supervisors change. The
 * switches about supervisors themselves are never in one: only an admin sets
 * what a supervisor may do.
 */
/**
 * Pay period rules (week start, which week is week 1): admins and supervisors
 * both change these, with no admin opening them first. save_company_rules()
 * lets a supervisor write exactly these keys.
 */
export const PAY_PERIOD_KEYS: (keyof AppRules)[] = ["week_start_day", "pay_period_week1"];

/** The "Are you still working?" check: every supervisor may set it too. */
export const STILL_WORKING_KEYS: (keyof AppRules)[] = ["still_working_hours"];

export const RULE_GROUPS: { id: string; label: string; keys: (keyof AppRules)[] }[] = [
  {
    id: "overtime",
    label: "Overtime",
    keys: [
      "daily_overtime_hours",
      "daily_double_time_hours",
      "overtime_threshold_hours",
      "schedule_overtime",
      "schedule_ot_threshold_minutes",
    ],
  },
  { id: "rounding", label: "Punch rounding and workday start", keys: ["punch_round_minutes", "workday_start_hour"] },
  { id: "edit_note", label: "Require a note when someone edits time", keys: ["require_edit_note"] },
  { id: "signatures", label: "Employees e-sign their time cards", keys: ["timecard_signatures"] },
  {
    id: "clock_in",
    label: "Clock-in location, GPS, shared clock-in and limits",
    keys: [
      "require_geofence",
      "require_gps",
      "allow_kiosk",
      "early_clock_in_minutes",
      "auto_clockout_hours",
      "ask_assignment_at_clock_in",
    ],
  },
  {
    id: "breaks",
    label: "Breaks and break reminders",
    keys: [
      "allow_break_10",
      "allow_break_30",
      "allow_break_60",
      "cap_break_to_length",
      "break_reminder_hours",
      "lunch_reminder_hours",
    ],
  },
  { id: "meal", label: "Automatic meal break", keys: ["auto_meal_minutes", "auto_meal_after_hours"] },
  {
    id: "pay",
    label: "Paid meal breaks and shift differential",
    keys: ["paid_meal_breaks", "diff_enabled", "diff_label", "diff_start", "diff_end"],
  },
  { id: "lateness", label: "Schedule and time cards (late marks)", keys: ["schedule_lateness", "late_grace_minutes"] },
  {
    id: "scheduling",
    label: "Scheduling options",
    keys: [
      "schedule_advance_notice_hours",
      "allow_shift_trades",
      "allow_time_off_requests",
    ],
  },
  {
    id: "visibility",
    label: "What employees see",
    keys: ["hide_admins_from_staff", "staff_see_coworkers", "departments_separate"],
  },
];

export const DEFAULT_APP_RULES: AppRules = {
  overtime_threshold_hours: 40,
  daily_overtime_hours: 8,
  daily_double_time_hours: 12,
  punch_round_minutes: 0,
  workday_start_hour: 0,
  require_geofence: true,
  allow_break_10: true,
  allow_break_30: true,
  allow_break_60: true,
  cap_break_to_length: true,
  break_reminder_hours: 2,
  lunch_reminder_hours: 5,
  auto_clockout_hours: 0,
  still_working_hours: 0,
  week_start_day: 0,
  pay_period_week1: "",
  allow_shift_trades: true,
  allow_time_off_requests: true,
  schedule_advance_notice_hours: 24,
  hide_admins_from_staff: true,
  // On: everyone sees who is working in their own department (see
  // company_presence() in 20261207120000_company_schedule_for_everyone.sql).
  staff_see_coworkers: true,
  departments_separate: false,
  schedule_lateness: false,
  late_grace_minutes: 5,
  supervisors_approve_time_off: true,
  supervisors_edit_timecards: true,
  supervisors_edit_schedule: true,
  early_clock_in_minutes: null,
  require_gps: false,
  allow_kiosk: true,
  ask_assignment_at_clock_in: false,
  require_edit_note: false,
  timecard_signatures: false,
  auto_meal_minutes: 0,
  auto_meal_after_hours: 6,
  schedule_overtime: false,
  schedule_ot_threshold_minutes: 30,
  paid_meal_breaks: false,
  diff_enabled: false,
  diff_label: "Night differential",
  diff_start: "22:00",
  diff_end: "06:00",
  supervisor_rule_keys: [],
};

export function useAppRules() {
  const { company } = useAuth();
  const q = useQuery({
    queryKey: ["company-app-rules", company?.id],
    enabled: !!company?.id,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("companies")
        .select("settings")
        .eq("id", company!.id)
        .maybeSingle();
      if (error) throw error;
      return { ...DEFAULT_APP_RULES, ...((data?.settings as Partial<AppRules>) ?? {}) } as AppRules;
    },
  });
  return q.data ?? DEFAULT_APP_RULES;
}

// `roundToMinutes` and `roundPunches` moved to `@/lib/timecard-totals`, next to
// the hours they now affect — rounding used to change only how a punch was
// printed, and the two had drifted apart.
