import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { DEFAULT_APP_RULES, type AppRules as LibAppRules } from "@/lib/app-rules";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useT } from "@/lib/i18n";
import {
  Loader2,
  Check,
  Clock,
  FileClock,
  Calendar,
  CalendarClock,
  ShieldAlert,
  EyeOff,
  UserCheck,
} from "lucide-react";
import { errorMessage } from "@/lib/error-message";

/**
 * The shape and the defaults live in `@/lib/app-rules`, next to the hook every
 * other page reads them through — this editor and the rest of the app were
 * carrying two copies of the same list, one field apart from each other.
 */
type AppRules = LibAppRules;
const DEFAULTS = DEFAULT_APP_RULES;

/**
 * The company's App rules editor. Shown as the "App rules" tab of Settings;
 * the old /app-rules address forwards there.
 */
export function AppRulesPanel() {
  const t = useT("people");
  const { primaryRole, company, loading } = useAuth();
  const qc = useQueryClient();
  const isAdmin = primaryRole === "company_admin" || primaryRole === "super_admin";

  const settingsQ = useQuery({
    queryKey: ["company-settings", company?.id],
    enabled: !!company?.id && isAdmin,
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

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("companies")
        .update({ settings: rules as unknown as never })
        .eq("id", company!.id);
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

  if (!isAdmin) {
    return (
      <div className="max-w-xl rounded-xl border border-border bg-card p-8 text-center shadow-[var(--shadow-card)]">
        <ShieldAlert className="mx-auto h-10 w-10 text-muted-foreground" />
        <h2 className="mt-3 text-lg font-semibold text-foreground">{t("Admin only")}</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {t(
            "Only company admins can manage app rules. Contact your administrator if you need a change.",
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

  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h2 className="text-2xl font-semibold text-foreground">{t("App rules")}</h2>
        <p className="text-sm text-muted-foreground">
          {t(
            "Admin-only controls for timecards, clock-in behavior, and scheduling across {company}.",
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
            <div className="mb-4 rounded-lg border border-border bg-muted/30 p-3">
              <p className="text-sm font-medium text-foreground">{t("Overtime")}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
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
            </div>

            {/* Rounding is nearest, never up or never down, so it costs the
                employee no more than it costs the company. */}
            <div className="mb-4 rounded-lg border border-border bg-muted/30 p-3">
              <p className="text-sm font-medium text-foreground">{t("Punch rounding")}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">
                {t(
                  "Clock-in, clock-out and break punches all read to the nearest mark, and hours are paid from those times. On a 5-minute rule 2:23 reads 2:25 and 2:22 reads 2:20; on a 10-minute rule 2:23 reads 2:20. The punch the clock recorded is never changed — a manager editing a day still sees the real time.",
                )}
              </p>
              <div className="mt-2 grid gap-2 sm:grid-cols-3">
                <ModeChoice
                  active={rules.punch_round_minutes <= 0}
                  onClick={() => set("punch_round_minutes", 0)}
                  title="Off"
                  detail="Pay to the minute, exactly as punched."
                />
                <ModeChoice
                  active={rules.punch_round_minutes === 5}
                  onClick={() => set("punch_round_minutes", 5)}
                  title="Nearest 5 minutes"
                  detail="2:23 → 2:25. Quarter-hour marks stay put."
                />
                <ModeChoice
                  active={rules.punch_round_minutes === 10}
                  onClick={() => set("punch_round_minutes", 10)}
                  title="Nearest 10 minutes"
                  detail="2:23 → 2:20, and 2:26 → 2:30."
                />
              </div>
              {/* The setting used to be a free-form minute count, so a company
                  can be on a value none of these three buttons show. */}
              {rules.punch_round_minutes > 0 &&
                rules.punch_round_minutes !== 5 &&
                rules.punch_round_minutes !== 10 && (
                  <p className="mt-2 text-xs text-warning-foreground">
                    {t(
                      "Currently set to {n} minutes. Picking one of the options above replaces it.",
                      { n: rules.punch_round_minutes },
                    )}
                  </p>
                )}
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
            <div className="mt-4">
              <ToggleRow
                label="Require a note when someone edits time"
                description="Admins and supervisors must say why when they add, change or delete someone's punch."
                checked={rules.require_edit_note}
                onChange={(v) => set("require_edit_note", v)}
              />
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
              <Field label="Auto clock-out after (hours, 0 = off)">
                <Input
                  type="number"
                  min={0}
                  max={24}
                  value={rules.auto_clockout_hours}
                  onChange={(e) => set("auto_clockout_hours", Number(e.target.value))}
                />
              </Field>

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
            </div>
          </section>

          {/* Schedule ↔ time cards. Off by default: a company that never
              turns it on sees nothing of it anywhere. */}
          <section className="rounded-xl border border-border bg-card p-6 shadow-[var(--shadow-card)]">
            <div className="mb-4 flex items-center gap-2">
              <CalendarClock className="h-5 w-5 text-primary" />
              <h3 className="font-semibold text-foreground">{t("Schedule and time cards")}</h3>
            </div>
            <div className="space-y-4">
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
            </div>
          </section>

          {/* Scheduling options */}
          <section className="rounded-xl border border-border bg-card p-6 shadow-[var(--shadow-card)]">
            <div className="mb-4 flex items-center gap-2">
              <Calendar className="h-5 w-5 text-primary" />
              <h3 className="font-semibold text-foreground">{t("Scheduling options")}</h3>
            </div>
            <div className="space-y-4">
              {/* Two ways to run a schedule. Showing both in the menu only
                  makes an admin choose the same thing twice. */}
              <div className="rounded-md border border-border bg-secondary/30 px-3 py-2">
                <div className="text-sm font-medium text-foreground">{t("Schedule screen")}</div>
                <div className="text-xs text-muted-foreground">
                  {t(
                    "Which one appears in your menu. Employees always keep their own schedule view.",
                  )}
                </div>
                <div className="mt-2 grid gap-2 sm:grid-cols-2">
                  <ModeChoice
                    active={rules.schedule_menu !== "sheet"}
                    onClick={() => set("schedule_menu", "builder")}
                    title="Schedule builder"
                    detail="Day, week and month grids, with a shift editor behind every cell."
                  />
                  <ModeChoice
                    active={rules.schedule_menu === "sheet"}
                    onClick={() => set("schedule_menu", "sheet")}
                    title="Monthly schedule sheet"
                    detail="The posted roster: teams down the page, days across, an X on each working day."
                  />
                </div>
              </div>

              <Field label="Week starts on">
                <select
                  className="h-10 w-full rounded-md border border-input bg-background px-3 text-sm"
                  value={rules.week_start_day}
                  onChange={(e) => set("week_start_day", Number(e.target.value))}
                >
                  {[
                    "Sunday",
                    "Monday",
                    "Tuesday",
                    "Wednesday",
                    "Thursday",
                    "Friday",
                    "Saturday",
                  ].map((d, i) => (
                    <option key={d} value={i}>
                      {t(d)}
                    </option>
                  ))}
                </select>
              </Field>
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
            </div>
          </section>

          {/* What employees see */}
          <section className="rounded-xl border border-border bg-card p-6 shadow-[var(--shadow-card)]">
            <div className="mb-4 flex items-center gap-2">
              <EyeOff className="h-5 w-5 text-primary" />
              <h3 className="font-semibold text-foreground">{t("What employees see")}</h3>
            </div>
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
          </section>

          {/* What supervisors may do */}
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
          </section>

          {err && (
            <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => settingsQ.data && setRules(settingsQ.data)}>
              {t("Reset")}
            </Button>
            <Button onClick={() => save.mutate()} disabled={save.isPending}>
              {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {saved && <Check className="h-4 w-4" />}
              {saved ? t("Saved") : t("Save rules")}
            </Button>
          </div>

          <p className="text-xs text-muted-foreground">
            {t(
              "Overtime, breaks, rounding, clock-in limits, paid meals, differentials and the automatic meal break can be set for each position under Employee position rules. A position follows these App rules wherever it sets nothing of its own.",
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
