import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import {
  DEFAULT_APP_RULES,
  PAY_PERIOD_KEYS,
  RULE_GROUPS,
  type AppRules as LibAppRules,
} from "@/lib/app-rules";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/lib/i18n";
import {
  Loader2,
  Check,
  Clock,
  Coffee,
  FileClock,
  Calendar,
  CalendarClock,
  ShieldAlert,
  EyeOff,
  Lock,
  UserCheck,
  Wallet,
  Plus,
  X,
} from "lucide-react";
import { errorMessage } from "@/lib/error-message";
import { payPeriodStart } from "@/lib/pay-period";
import { localeTag } from "@/lib/i18n";
import { HALF_HOUR_ROUNDING, halfHourRoundingOn } from "@/lib/timecard-totals";

/**
 * The shape and the defaults live in `@/lib/app-rules`, next to the hook every
 * other page reads them through — this editor and the rest of the app were
 * carrying two copies of the same list, one field apart from each other.
 */
type AppRules = LibAppRules;
const DEFAULTS = DEFAULT_APP_RULES;

const hhmm = (v: string) => (v ?? "").slice(0, 5);

/** Which of the RULE_GROUPS a list of keys covers in full. */
function groupsOf(keys: string[]): Set<string> {
  const have = new Set(keys);
  return new Set(RULE_GROUPS.filter((g) => g.keys.every((k) => have.has(k))).map((g) => g.id));
}

/**
 * The company's Company rules editor (once "App rules"). Shown as the
 * "Company rules" tab of Settings; the old /app-rules address forwards there.
 * Admins change everything. Supervisors change the groups an admin has let
 * them (`supervisor_rule_keys`) and see the rest locked.
 */
export function AppRulesPanel() {
  const t = useT("people");
  const { primaryRole, company, loading } = useAuth();
  const qc = useQueryClient();
  const isAdmin = primaryRole === "company_admin" || primaryRole === "super_admin";
  const isSupervisor = !isAdmin && primaryRole === "supervisor";

  const settingsQ = useQuery({
    queryKey: ["company-settings", company?.id],
    enabled: !!company?.id && (isAdmin || isSupervisor),
    queryFn: async () => {
      const { data, error } = await supabase
        .from("companies")
        .select("settings")
        .eq("id", company!.id)
        .single();
      if (error) throw error;
      return { ...DEFAULTS, ...((data?.settings as Partial<AppRules>) ?? {}) } as AppRules;
    },
  });

  const [rules, setRules] = useState<AppRules>(DEFAULTS);
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (settingsQ.data) setRules(settingsQ.data);
  }, [settingsQ.data]);

  // What this supervisor may change, by group; an admin may change them all.
  const allowedGroups = groupsOf(settingsQ.data?.supervisor_rule_keys ?? []);
  const canGroup = (id: string) => isAdmin || allowedGroups.has(id);

  const save = useMutation({
    mutationFn: async () => {
      if (isAdmin) {
        const { error } = await supabase
          .from("companies")
          .update({ settings: rules as unknown as never })
          .eq("id", company!.id);
        if (error) throw error;
        return;
      }
      // A supervisor sends only what they changed, inside the groups they may
      // change; save_company_rules() checks it again.
      const before = settingsQ.data ?? DEFAULTS;
      const patch: Record<string, unknown> = {};
      for (const g of RULE_GROUPS) {
        if (!canGroup(g.id)) continue;
        for (const k of g.keys) {
          if (JSON.stringify(rules[k]) !== JSON.stringify(before[k])) patch[k] = rules[k];
        }
      }
      // Pay periods: every supervisor may change these.
      for (const k of PAY_PERIOD_KEYS) {
        if (JSON.stringify(rules[k]) !== JSON.stringify(before[k])) patch[k] = rules[k];
      }
      if (Object.keys(patch).length === 0) return;
      const { error } = await supabase.rpc("save_company_rules" as never, { _rules: patch } as never);
      if (error) throw error;
    },
    onSuccess: () => {
      setErr(null);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
      qc.invalidateQueries({ queryKey: ["company-settings", company?.id] });
      qc.invalidateQueries({ queryKey: ["company-app-rules", company?.id] });
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  if (loading) return <div className="text-sm text-muted-foreground">{t("Loading…")}</div>;

  if (!isAdmin && !isSupervisor) {
    return (
      <div className="max-w-xl rounded-xl border border-border bg-card p-8 text-center shadow-[var(--shadow-card)]">
        <ShieldAlert className="mx-auto h-10 w-10 text-muted-foreground" />
        <h2 className="mt-3 text-lg font-semibold text-foreground">{t("Admins and supervisors only")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t(
            "Only company admins and supervisors can manage company rules. Contact your administrator if you need a change.",
          )}
        </p>
        <Link to="/dashboard" className="mt-4 inline-block text-sm text-primary underline">
          {t("Back to Dashboard")}
        </Link>
      </div>
    );
  }

  const set = <K extends keyof AppRules>(k: K, v: AppRules[K]) =>
    setRules((r) => ({ ...r, [k]: v }));

  /**
   * One group's controls: locked for a supervisor the admin hasn't let change
   * them. A disabled fieldset disables every input and switch inside it.
   */
  // A function, not a component: a component declared here would be a new
  // type every render and remount the inputs, losing focus on each keystroke.
  const gate = (group: string, children: React.ReactNode) =>
    canGroup(group) ? (
      <>{children}</>
    ) : (
      <fieldset disabled className="relative space-y-2 opacity-60">
        <p className="flex items-center gap-1 text-xs font-medium text-muted-foreground">
          <Lock className="h-3 w-3" /> {t("Only an admin can change this")}
        </p>
        {children}
      </fieldset>
    );

  const toggleGroup = (id: string, on: boolean) => {
    const keys = RULE_GROUPS.find((g) => g.id === id)?.keys ?? [];
    const have = new Set(rules.supervisor_rule_keys ?? []);
    for (const k of keys) {
      if (on) have.add(k);
      else have.delete(k);
    }
    set("supervisor_rule_keys", [...have]);
  };
  const supervisorGroups = groupsOf(rules.supervisor_rule_keys ?? []);
  // Every supervisor can at least change the pay periods.
  const anyEditable = isAdmin || isSupervisor;

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h2 className="text-2xl font-semibold text-foreground">{t("Company rules")}</h2>
        <p className="text-sm text-muted-foreground">
          {isAdmin
            ? t("Timecard, clock-in, break, pay and scheduling rules for everyone at {company}.", {
                company: company?.name ?? t("your company"),
              })
            : t(
                "Timecard, clock-in, break, pay and scheduling rules for everyone at {company}. You can change the ones an admin has opened to supervisors; the rest are locked.",
                { company: company?.name ?? t("your company") },
              )}
        </p>
        <p className="mt-1 text-sm text-muted-foreground">
          {t("Each position can change its own clock-in, break, timesheet and pay rules in")}{" "}
          <Link to="/settings" search={{ tab: "positions" }} className="text-primary underline">
            {t("Employee position rules")}
          </Link>
          .
        </p>
      </div>

      {settingsQ.isLoading ? (
        <div className="text-sm text-muted-foreground">{t("Loading settings…")}</div>
      ) : (
        <>
          {/* Timecard rules */}
          <section className="rounded-xl border border-border bg-card p-6 shadow-[var(--shadow-card)]">
            <div className="mb-4 flex items-center gap-2">
              <FileClock className="h-5 w-5 text-primary" />
              <h3 className="font-semibold text-foreground">{t("Timecard rules")}</h3>
            </div>
            {gate("overtime", <div className="mb-4 rounded-lg border border-border bg-muted/30 p-3">
              <p className="text-sm font-medium text-foreground">{t("Overtime")}</p>
              <div className="mt-2 space-y-1.5">
                <Label htmlFor="company-ot-mode">{t("How overtime is counted")}</Label>
                <select
                  id="company-ot-mode"
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={rules.schedule_overtime ? "schedule" : "hours"}
                  onChange={(e) => set("schedule_overtime", e.target.value === "schedule")}
                >
                  <option value="hours">{t("By hours worked (a day, a week)")}</option>
                  <option value="schedule">{t("Outside the published schedule")}</option>
                </select>
              </div>
              {rules.schedule_overtime ? (
                <div className="mt-3 space-y-1.5">
                  <Label>{t("Minimum time outside the schedule (minutes)")}</Label>
                  <Input
                    type="number"
                    min={0}
                    max={240}
                    value={rules.schedule_ot_threshold_minutes}
                    onChange={(e) =>
                      set(
                        "schedule_ot_threshold_minutes",
                        Math.max(0, Math.min(240, Math.round(Number(e.target.value) || 0))),
                      )
                    }
                  />
                  <p className="text-xs text-muted-foreground">
                    {t(
                      "Time worked before the shift or after it counts as overtime once it reaches this many minutes; less than that stays regular time. Before and after are counted separately. Only days with a published shift have overtime, and the hours-a-day and hours-a-week rules don't apply. Clock times are never changed.",
                    )}
                  </p>
                </div>
              ) : (
              <>
              <p className="mt-3 text-xs text-muted-foreground">
                {t(
                  "Daily rules apply first; the weekly threshold then promotes whatever regular hours are left, so a long day is never counted twice. Any field set to 0 turns that rule off.",
                )}
              </p>
              <div className="mt-3 grid gap-4 sm:grid-cols-3">
                <Field label="Overtime after (hours/day)">
                  <Input
                    type="number"
                    min={0}
                    max={24}
                    step={0.5}
                    value={rules.daily_overtime_hours}
                    onChange={(e) => set("daily_overtime_hours", Number(e.target.value))}
                  />
                </Field>
                <Field label="Double time after (hours/day)">
                  <Input
                    type="number"
                    min={0}
                    max={24}
                    step={0.5}
                    value={rules.daily_double_time_hours}
                    onChange={(e) => set("daily_double_time_hours", Number(e.target.value))}
                  />
                </Field>
                <Field label="Overtime threshold (hours/week)">
                  <Input
                    type="number"
                    min={0}
                    max={168}
                    value={rules.overtime_threshold_hours}
                    onChange={(e) => set("overtime_threshold_hours", Number(e.target.value))}
                  />
                </Field>
              </div>
              </>
              )}
            </div>)}

            {/* Rounding is nearest, never up or never down, so it costs the
                employee no more than it costs the company. */}
            {gate("rounding", <>
            <div className="mb-4 rounded-lg border border-border bg-muted/30 p-3">
              <p className="text-sm font-medium text-foreground">{t("Punch rounding")}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {t(
                  "Counts each day's hours from clock-in and clock-out rounded to the half hour: minutes :00–:14 round down to the hour, :15–:44 to the half hour, :45–:59 up to the next hour. Breaks are not rounded. The timecard still shows the real punch times and the actual hours, and the punches themselves are never changed. A position's own setting overrides this one.",
                )}
              </p>
              <div className="mt-2 grid gap-2 sm:grid-cols-2">
                <ModeChoice
                  active={!halfHourRoundingOn(rules.punch_round_minutes)}
                  onClick={() => set("punch_round_minutes", 0)}
                  title="Off"
                  detail="Hours from the real punch times, to the minute."
                />
                <ModeChoice
                  active={halfHourRoundingOn(rules.punch_round_minutes)}
                  onClick={() => set("punch_round_minutes", HALF_HOUR_ROUNDING)}
                  title="Round to the half hour"
                  detail="1:14 → 1:00, 1:15 → 1:30, 1:44 → 1:30, 1:45 → 2:00."
                />
              </div>
              {/* The old rule was nearest-N-minutes; a value it left behind
                  now counts as off until someone picks. */}
              {rules.punch_round_minutes > 0 && !halfHourRoundingOn(rules.punch_round_minutes) && (
                <p className="mt-2 text-xs text-warning-foreground">
                  {t(
                    "This company was on the retired nearest {n} minutes rule, which no longer applies: hours count from the real punch times until you pick an option above.",
                    { n: rules.punch_round_minutes },
                  )}
                </p>
              )}
              <p className="mt-2 text-xs text-muted-foreground">
                {t(
                  "Before paying from rounded hours, have the rule reviewed against your state's wage-and-hour law. California in particular limits rounding.",
                )}
              </p>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Workday start hour (0–23)">
                <Input
                  type="number"
                  min={0}
                  max={23}
                  value={rules.workday_start_hour}
                  onChange={(e) => set("workday_start_hour", Number(e.target.value))}
                />
              </Field>
            </div>
            </>)}
            <div className="mt-4">
              {gate("edit_note",
              <ToggleRow
                label="Require a note when someone edits time"
                description="Admins and supervisors must say why when they add, change or delete someone's punch."
                checked={rules.require_edit_note}
                onChange={(v) => set("require_edit_note", v)}
              />)}
            </div>
          </section>

          {/* Clock-in rules */}
          <section className="rounded-xl border border-border bg-card p-6 shadow-[var(--shadow-card)]">
            <div className="mb-4 flex items-center gap-2">
              <Clock className="h-5 w-5 text-primary" />
              <h3 className="font-semibold text-foreground">{t("Clock-in rules")}</h3>
            </div>
            <div className="space-y-4">
              {/* Two ways to use the worksite location. Either way the punch
                  records where it happened; this only decides whether being
                  too far away stops the punch or is simply noted. */}
              {gate("clock_in", <div className="space-y-4">
              <div className="rounded-md border border-border bg-secondary/30 px-3 py-2">
                <div className="text-sm font-medium text-foreground">{t("Clock-in location")}</div>
                <div className="text-xs text-muted-foreground">
                  {t(
                    "Every punch records where it was made. Only company admins can see those locations.",
                  )}
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <ModeChoice
                    active={rules.require_geofence}
                    onClick={() => set("require_geofence", true)}
                    title="Block off-site punches"
                    detail="Staff have to be inside the worksite radius to clock in or out."
                  />
                  <ModeChoice
                    active={!rules.require_geofence}
                    onClick={() => set("require_geofence", false)}
                    title="Record location only"
                    detail="Punches go through from anywhere, and you see where each one was made."
                  />
                </div>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Earliest clock-in (minutes before the shift)">
                  <Input
                    type="number"
                    min={0}
                    max={720}
                    placeholder={t("No limit")}
                    value={rules.early_clock_in_minutes ?? ""}
                    onChange={(e) => set("early_clock_in_minutes", minutesOrNull(e.target.value, 720))}
                  />
                </Field>
                <p className="self-end text-xs text-muted-foreground">
                  {t("Only counts on a day the person has a published shift. Leave empty for no limit.")}
                </p>
              </div>
              <div className="grid gap-4 sm:grid-cols-2">
                <ToggleRow
                  label="Require GPS to clock in"
                  description="On: Clock IN waits until location is on, with no 7-day grace period. Clock OUT always works."
                  checked={rules.require_gps}
                  onChange={(v) => set("require_gps", v)}
                />
                <ToggleRow
                  label="Allow the shared clock-in"
                  description="Off: the shared clock-in tablet turns everyone away; they clock in from their own phone."
                  checked={rules.allow_kiosk}
                  onChange={(v) => set("allow_kiosk", v)}
                />
              </div>
              <ToggleRow
                label="Ask for an assignment at clock-in"
                description="On: people pick an assignment before they clock in, and it goes on that day of their timecard as a note."
                checked={rules.ask_assignment_at_clock_in}
                onChange={(v) => set("ask_assignment_at_clock_in", v)}
              />
              {rules.ask_assignment_at_clock_in && company && (
                <AssignmentList companyId={company.id} canEdit={isAdmin} />
              )}
              <Field label="Auto clock-out after (hours, 0 = off)">
                <Input
                  type="number"
                  min={0}
                  max={24}
                  value={rules.auto_clockout_hours}
                  onChange={(e) => set("auto_clockout_hours", Number(e.target.value))}
                />
              </Field>
              </div>)}
            </div>
          </section>

          {/* Breaks */}
          <section className="rounded-xl border border-border bg-card p-6 shadow-[var(--shadow-card)]">
            <div className="mb-4 flex items-center gap-2">
              <Coffee className="h-5 w-5 text-primary" />
              <h3 className="font-semibold text-foreground">{t("Breaks")}</h3>
            </div>
            <div className="space-y-4">
              {gate("breaks", <div className="space-y-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <ToggleRow
                  label="Allow 10-min break (paid)"
                  checked={rules.allow_break_10}
                  onChange={(v) => set("allow_break_10", v)}
                />
                <ToggleRow
                  label="Allow 30-min break (unpaid)"
                  checked={rules.allow_break_30}
                  onChange={(v) => set("allow_break_30", v)}
                />
                <ToggleRow
                  label="Allow 60-min break (unpaid)"
                  checked={rules.allow_break_60}
                  onChange={(v) => set("allow_break_60", v)}
                />
              </div>

              <div className="rounded-lg border border-border bg-muted/30 p-3">
                <ToggleRow
                  label="Count breaks as the length that was picked"
                  checked={rules.cap_break_to_length}
                  onChange={(v) => set("cap_break_to_length", v)}
                />
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {t(
                    "A 30-minute break that ran 37 comes off the shift as 30, so an overrun is yours to manage rather than theirs to pay for. Timecards still show how far over it went. Switch this off to charge the clock time as it was recorded.",
                  )}
                </p>
                <p className="mt-1.5 text-xs text-muted-foreground">
                  {t(
                    "Coming back early is never rounded up: a 30 taken in 22 counts as 22 and the day is flagged as an incomplete break, whichever way this is set.",
                  )}
                </p>
              </div>

              <div className="rounded-lg border border-border bg-muted/30 p-3">
                <p className="text-sm font-medium text-foreground">{t("Break reminders")}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t(
                    "Flags anyone on the dashboard who has been working this long without a break. Taking one clears the flag; a manager can also dismiss it.",
                  )}
                </p>
                <div className="mt-3 grid gap-4 sm:grid-cols-2">
                  <Field label="Remind about a break after (hours, 0 = off)">
                    <Input
                      type="number"
                      min={0}
                      max={12}
                      step={0.5}
                      value={rules.break_reminder_hours}
                      onChange={(e) => set("break_reminder_hours", Number(e.target.value))}
                    />
                  </Field>
                  <Field label="Remind about lunch after (hours, 0 = off)">
                    <Input
                      type="number"
                      min={0}
                      max={12}
                      step={0.5}
                      value={rules.lunch_reminder_hours}
                      onChange={(e) => set("lunch_reminder_hours", Number(e.target.value))}
                    />
                  </Field>
                </div>
              </div>
              </div>)}

              {gate("pay",
              <ToggleRow
                label="Paid meal breaks"
                description="30- and 60-minute breaks count as time worked, like the 10-minute break."
                checked={rules.paid_meal_breaks}
                onChange={(v) => set("paid_meal_breaks", v)}
              />)}

              {gate("meal", <div className="rounded-lg border border-border bg-muted/30 p-3">
                <p className="text-sm font-medium text-foreground">{t("Automatic meal break")}</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {t(
                    "Takes an unpaid meal break off each shift automatically, so people don't clock out and back in for it. A shift where a 30- or 60-minute break was punched is never charged twice. Employees can report a missed, short or interrupted meal break on their timecard; admins and supervisors can correct or remove it.",
                  )}
                </p>
                <div className="mt-3 grid gap-4 sm:grid-cols-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="company-auto-meal">{t("Deduction")}</Label>
                    <select
                      id="company-auto-meal"
                      className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                      value={
                        rules.auto_meal_minutes <= 0
                          ? "off"
                          : rules.auto_meal_minutes === 30 || rules.auto_meal_minutes === 60
                            ? String(rules.auto_meal_minutes)
                            : "custom"
                      }
                      onChange={(e) => {
                        const v = e.target.value;
                        set("auto_meal_minutes", v === "off" ? 0 : v === "custom" ? 45 : Number(v));
                      }}
                    >
                      <option value="off">{t("Off — employees punch their own meal break")}</option>
                      <option value="30">{t("30 minutes, unpaid")}</option>
                      <option value="60">{t("60 minutes, unpaid")}</option>
                      <option value="custom">{t("Custom length")}</option>
                    </select>
                  </div>
                  {rules.auto_meal_minutes > 0 &&
                    rules.auto_meal_minutes !== 30 &&
                    rules.auto_meal_minutes !== 60 && (
                      <Field label="Minutes">
                        <Input
                          type="number"
                          min={1}
                          max={180}
                          value={rules.auto_meal_minutes}
                          onChange={(e) =>
                            set(
                              "auto_meal_minutes",
                              Math.max(1, Math.min(180, Math.round(Number(e.target.value) || 1))),
                            )
                          }
                        />
                      </Field>
                    )}
                  {rules.auto_meal_minutes > 0 && (
                    <Field label="Only on shifts of at least (hours)">
                      <Input
                        type="number"
                        min={0}
                        max={24}
                        step={0.5}
                        value={rules.auto_meal_after_hours}
                        onChange={(e) =>
                          set("auto_meal_after_hours", Math.max(0, Math.min(24, Number(e.target.value) || 0)))
                        }
                      />
                    </Field>
                  )}
                </div>
              </div>)}
            </div>
          </section>

          {/* Pay */}
          <section className="rounded-xl border border-border bg-card p-6 shadow-[var(--shadow-card)]">
            <div className="mb-4 flex items-center gap-2">
              <Wallet className="h-5 w-5 text-primary" />
              <h3 className="font-semibold text-foreground">{t("Pay")}</h3>
            </div>
            {gate("pay", <div className="space-y-3">
              <ToggleRow
                label="Shift differential"
                description="Hours worked inside this window are marked on the time card. Breaks that aren't paid come off."
                checked={rules.diff_enabled}
                onChange={(v) => set("diff_enabled", v)}
              />
              {rules.diff_enabled && (
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Shown on the card as">
                    <Input value={rules.diff_label} onChange={(e) => set("diff_label", e.target.value)} />
                  </Field>
                  <Field label="From">
                    <Input
                      type="time"
                      value={hhmm(rules.diff_start)}
                      onChange={(e) => set("diff_start", e.target.value)}
                    />
                  </Field>
                  <Field label="To">
                    <Input
                      type="time"
                      value={hhmm(rules.diff_end)}
                      onChange={(e) => set("diff_end", e.target.value)}
                    />
                  </Field>
                </div>
              )}
              <p className="text-xs text-muted-foreground">
                {t("A position with pay rules of its own uses those instead.")}
              </p>
            </div>)}
          </section>

          {/* Schedule ↔ time cards. Off by default: a company that never
              turns it on sees nothing of it anywhere. */}
          <section className="rounded-xl border border-border bg-card p-6 shadow-[var(--shadow-card)]">
            <div className="mb-4 flex items-center gap-2">
              <CalendarClock className="h-5 w-5 text-primary" />
              <h3 className="font-semibold text-foreground">{t("Schedule and time cards")}</h3>
            </div>
            {gate("lateness", <div className="space-y-4">
              <ToggleRow
                label="Connect the schedule to time cards"
                description="Each clock-in is read against the person's published shift. Anyone who clocks in after their shift start is marked late on the time clock and on their timecard. Draft shifts don't count, and editing a shift updates the mark."
                checked={rules.schedule_lateness}
                onChange={(v) => set("schedule_lateness", v)}
              />
              {rules.schedule_lateness && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Grace period before late (minutes)">
                    <Input
                      type="number"
                      min={0}
                      max={120}
                      value={rules.late_grace_minutes}
                      onChange={(e) =>
                        set(
                          "late_grace_minutes",
                          Math.max(0, Math.floor(Number(e.target.value) || 0)),
                        )
                      }
                    />
                  </Field>
                  <p className="self-end text-xs text-muted-foreground">
                    {t(
                      "With 5 minutes, a 9:00 shift clocked into at 9:05 is on time and at 9:06 is 6 minutes late.",
                    )}
                  </p>
                </div>
              )}
            </div>)}
          </section>

          {/* Pay periods: admins and supervisors alike. */}
          <PayPeriodSection
            weekStartDay={rules.week_start_day}
            week1={rules.pay_period_week1 ?? ""}
            onWeekStartDay={(v) => set("week_start_day", v)}
            onWeek1={(v) => set("pay_period_week1", v)}
          />

          {/* Scheduling options */}
          <section className="rounded-xl border border-border bg-card p-6 shadow-[var(--shadow-card)]">
            <div className="mb-4 flex items-center gap-2">
              <Calendar className="h-5 w-5 text-primary" />
              <h3 className="font-semibold text-foreground">{t("Scheduling options")}</h3>
            </div>
            {gate("scheduling", <div className="space-y-4">
              <Field label="Schedule advance notice (hours)">
                <Input
                  type="number"
                  min={0}
                  max={720}
                  value={rules.schedule_advance_notice_hours}
                  onChange={(e) => set("schedule_advance_notice_hours", Number(e.target.value))}
                />
              </Field>
              <ToggleRow
                label="Allow shift trades"
                description="Let employees request to swap shifts with each other."
                checked={rules.allow_shift_trades}
                onChange={(v) => set("allow_shift_trades", v)}
              />
              <ToggleRow
                label="Allow time-off requests"
                description="Let employees submit time-off requests for approval."
                checked={rules.allow_time_off_requests}
                onChange={(v) => set("allow_time_off_requests", v)}
              />
            </div>)}
          </section>

          {/* What employees see */}
          <section className="rounded-xl border border-border bg-card p-6 shadow-[var(--shadow-card)]">
            <div className="mb-4 flex items-center gap-2">
              <EyeOff className="h-5 w-5 text-primary" />
              <h3 className="font-semibold text-foreground">{t("What employees see")}</h3>
            </div>
            {gate("visibility", <div className="space-y-2">
            <ToggleRow
              label="Hide admins from the rosters"
              description="The default for admins: they drop off the dashboard roster, the schedule grid, the timecard table and the list of people a shift can be traded with — on everyone's screen, including their own. They can still open their own timecard. To treat one person differently, use “Shows up on” in their Edit member dialog."
              checked={rules.hide_admins_from_staff}
              onChange={(v) => set("hide_admins_from_staff", v)}
            />
            <ToggleRow
              label="Employees can see their department on the dashboard"
              description="On: the dashboard shows each employee who else in their department is working, on a break or due in today. Off: employees see only themselves — their own status and their own shift. A position can set its own in Employee position rules. Supervisors always see the departments they run; admins see everyone."
              checked={rules.staff_see_coworkers}
              onChange={(v) => set("staff_see_coworkers", v)}
            />
            <ToggleRow
              label="Keep departments separate"
              description="On: each employee sees only their own department — its people, open shifts, time off and shift trades — plus people with no department, their own supervisors and anyone they supervise. Admins always see everything; someone with no department sees only the office until you assign one. Off: everyone sees the whole company. The schedule always shows everyone except ghosts."
              checked={rules.departments_separate}
              onChange={(v) => set("departments_separate", v)}
            />
            </div>)}
          </section>

          {/* What supervisors may do: an admin's to decide, never a supervisor's. */}
          {isAdmin && (
          <section className="rounded-xl border border-border bg-card p-6 shadow-[var(--shadow-card)]">
            <div className="mb-4 flex items-center gap-2">
              <UserCheck className="h-5 w-5 text-primary" />
              <h3 className="font-semibold text-foreground">{t("What supervisors can do")}</h3>
            </div>
            <ToggleRow
              label="Supervisors can record absences"
              description="On: a supervisor can record sick days, vacation and family leave on the cards of the people in their departments. Off: only admins can. (Time-off requests and shift trades always go to the department's supervisors first, then to an admin for the final answer.)"
              checked={rules.supervisors_approve_time_off}
              onChange={(v) => set("supervisors_approve_time_off", v)}
            />
            <ToggleRow
              label="Supervisors can edit timecards"
              description="On: a supervisor can fix missed or wrong punches and write notes on the cards of the people in their departments. Off: they can review the cards but not change them."
              checked={rules.supervisors_edit_timecards}
              onChange={(v) => set("supervisors_edit_timecards", v)}
            />
            <ToggleRow
              label="Supervisors can edit the schedule"
              description="On: a supervisor can add, change and remove shifts for the people in their departments. Off: they can see the schedule but not change it."
              checked={rules.supervisors_edit_schedule}
              onChange={(v) => set("supervisors_edit_schedule", v)}
            />
            <div className="mt-3 rounded-lg border border-border bg-muted/30 p-3">
              <p className="text-sm font-medium text-foreground">
                {t("Company rules supervisors can change")}
              </p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {t(
                  "Supervisors can open Company rules and change the groups you tick here, for the whole company. Everything else stays locked for them, and only an admin can change this list or the switches above.",
                )}
              </p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                {RULE_GROUPS.map((g) => (
                  <label
                    key={g.id}
                    className="flex items-center gap-2 rounded-md border border-border bg-card px-3 py-2 text-sm"
                  >
                    <input
                      type="checkbox"
                      className="h-4 w-4"
                      checked={supervisorGroups.has(g.id)}
                      onChange={(e) => toggleGroup(g.id, e.target.checked)}
                    />
                    {t(g.label)}
                  </label>
                ))}
              </div>
            </div>
          </section>
          )}

          {err && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => settingsQ.data && setRules(settingsQ.data)}>
              {t("Reset")}
            </Button>
            <Button onClick={() => save.mutate()} disabled={save.isPending || !anyEditable}>
              {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {saved && <Check className="h-4 w-4" />}
              {saved ? t("Saved") : t("Save rules")}
            </Button>
          </div>

          <p className="text-xs text-muted-foreground">
            {t(
              "Every rule here can also be set for one position under Employee position rules. A position follows these Company rules wherever it sets nothing of its own.",
            )}
          </p>
        </>
      )}
    </div>
  );
}

/** An empty box switches a minutes rule off; anything else is clamped to the range. */
function minutesOrNull(raw: string, max: number): number | null {
  if (raw.trim() === "") return null;
  const n = Math.round(Number(raw));
  return Number.isFinite(n) ? Math.max(0, Math.min(max, n)) : null;
}

const WEEKDAYS = [
  "Sunday",
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
] as const;

/**
 * The day each week starts, and which week is week 1 of a bi-weekly pay
 * period. Timecards build their weekly and bi-weekly cards from these.
 */
function PayPeriodSection({
  weekStartDay,
  week1,
  onWeekStartDay,
  onWeek1,
}: {
  weekStartDay: number;
  week1: string;
  onWeekStartDay: (v: number) => void;
  onWeek1: (v: string) => void;
}) {
  const t = useT("people");
  const fmt = (d: Date) =>
    d.toLocaleDateString(localeTag(), { weekday: "short", month: "short", day: "numeric", year: "numeric" });
  const now = new Date();
  const start = payPeriodStart(now, weekStartDay, true, week1);
  const end = new Date(start);
  end.setDate(end.getDate() + 13);
  const week2 = new Date(start);
  week2.setDate(week2.getDate() + 7);
  const inWeek = now >= week2 ? 2 : 1;
  return (
    <section className="rounded-xl border border-border bg-card p-6 shadow-[var(--shadow-card)]">
      <div className="mb-1 flex items-center gap-2">
        <CalendarClock className="h-5 w-5 text-primary" />
        <h3 className="font-semibold text-foreground">{t("Pay periods")}</h3>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        {t("Admins and supervisors can change these. The schedule and the timecards both follow them: each week starts on this day, and the schedule's 2-week view shows the bi-weekly pay period.")}
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Week starts on">
          <select
            className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
            value={weekStartDay}
            onChange={(e) => onWeekStartDay(Number(e.target.value))}
          >
            {WEEKDAYS.map((d, i) => (
              <option key={d} value={i}>
                {t(d)}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Week 1 of a bi-weekly period">
          <div className="flex gap-2">
            <Input
              type="date"
              value={week1}
              onChange={(e) => onWeek1(e.target.value)}
              aria-label={t("Any day in a week 1")}
            />
            {week1 && (
              <Button type="button" variant="outline" onClick={() => onWeek1("")}>
                {t("Clear")}
              </Button>
            )}
          </div>
          <p className="text-xs text-muted-foreground">
            {t("Pick any day in a week that is week 1; every other week after (and before) it is week 1 too.")}
          </p>
        </Field>
      </div>
      <p className="mt-4 rounded-md bg-muted/40 px-3 py-2 text-sm text-foreground">
        {week1
          ? t("This bi-weekly period: {from} – {to}. This week is week {n}.", {
              from: fmt(start),
              to: fmt(end),
              n: inWeek,
            })
          : t("No week 1 set: a bi-weekly card runs from whichever week is on screen.")}
      </p>
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  const t = useT("people");
  return (
    <div className="space-y-1.5">
      <Label>{t(label)}</Label>
      {children}
    </div>
  );
}

/** One of two mutually exclusive settings, shown side by side with its reason. */
function ModeChoice({
  active,
  onClick,
  title,
  detail,
}: {
  active: boolean;
  onClick: () => void;
  title: string;
  detail: string;
}) {
  const t = useT("people");
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`rounded-lg border px-3 py-2 text-left transition-colors ${
        active ? "border-primary bg-primary-soft" : "border-border bg-card hover:bg-accent"
      }`}
    >
      <div className={`text-sm font-medium ${active ? "text-primary" : "text-foreground"}`}>
        {t(title)}
      </div>
      <div className="mt-0.5 text-xs text-muted-foreground">{t(detail)}</div>
    </button>
  );
}

/**
 * The assignments people pick from at clock-in. Saved as soon as they are
 * added or removed; the Save button is for the rules above. Removing one
 * leaves the notes already written with it.
 */
function AssignmentList({ companyId, canEdit }: { companyId: string; canEdit: boolean }) {
  const t = useT("people");
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const listQ = useQuery({
    queryKey: ["clock-assignments", companyId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("clock_assignments")
        .select("id, name, sort_order")
        .eq("company_id", companyId)
        .order("sort_order")
        .order("name");
      if (error) throw error;
      return data ?? [];
    },
  });
  const list = listQ.data ?? [];

  const add = useMutation({
    mutationFn: async () => {
      const clean = name.trim();
      if (!clean) throw new Error(t("Type a name for the assignment."));
      const { error } = await supabase.from("clock_assignments").insert({
        company_id: companyId,
        name: clean,
        sort_order: list.length,
      });
      if (error) {
        if (error.code === "23505") throw new Error(t("That assignment is already on the list."));
        throw error;
      }
    },
    onMutate: () => setErr(null),
    onSuccess: () => {
      setName("");
      qc.invalidateQueries({ queryKey: ["clock-assignments", companyId] });
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("clock_assignments").delete().eq("id", id);
      if (error) throw error;
    },
    onMutate: () => setErr(null),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["clock-assignments", companyId] }),
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  return (
    <div className="space-y-3 rounded-md border border-border bg-secondary/20 p-3">
      <div>
        <div className="text-sm font-medium text-foreground">{t("Assignments")}</div>
        <div className="text-xs text-muted-foreground">
          {t("What people choose from when they clock in. Changes here save right away.")}
        </div>
      </div>
      {listQ.isLoading ? (
        <p className="text-xs text-muted-foreground">{t("Loading…")}</p>
      ) : list.length === 0 ? (
        <p className="rounded-md bg-warning/20 px-3 py-2 text-xs text-warning-foreground">
          {t("No assignments yet. Add at least one, or people won't be able to clock in.")}
        </p>
      ) : (
        <ul className="flex flex-wrap gap-2">
          {list.map((a) => (
            <li
              key={a.id}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-card py-1 pl-3 pr-1 text-sm text-foreground"
            >
              {a.name}
              {canEdit && (
                <button
                  type="button"
                  onClick={() => remove.mutate(a.id)}
                  disabled={remove.isPending}
                  aria-label={t("Remove {name}", { name: a.name })}
                  className="grid h-6 w-6 place-items-center rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
        >
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("e.g. Patrol, Front desk, Event detail")}
            maxLength={80}
          />
          <Button type="submit" variant="outline" disabled={add.isPending}>
            <Plus className="h-4 w-4" /> {t("Add")}
          </Button>
        </form>
      ) : (
        <p className="text-xs text-muted-foreground">{t("Only an admin can change the list.")}</p>
      )}
      {err && <p className="text-xs text-destructive">{err}</p>}
    </div>
  );
}

function ToggleRow({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  const t = useT("people");
  return (
    <div className="flex items-start justify-between gap-4 rounded-md border border-border bg-secondary/30 px-3 py-2">
      <div>
        <div className="text-sm font-medium text-foreground">{t(label)}</div>
        {description && <div className="text-xs text-muted-foreground">{t(description)}</div>}
      </div>
      <Switch checked={checked} onCheckedChange={onChange} />
    </div>
  );
}
