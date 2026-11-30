import { createFileRoute } from "@tanstack/react-router";
import { sortByLastName, compareByLastName } from "@/lib/names";
import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth, type AppRole } from "@/lib/auth";
import { useStaffVisibility } from "@/lib/staff-visibility";
import { useManagedScope } from "@/lib/supervisor-scope";
import { ScheduleVisibilityPanel } from "@/components/schedule-visibility-panel";
import { MarkTimeOffForm } from "@/components/mark-time-off";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  Calendar,
  Users,
  Clock,
  AlertTriangle,
  Building2,
  Activity,
  Plus,
  Trash2,
  Copy,
  ShieldCheck,
  Loader2,
  Download,
  CheckSquare,
  Plane,
  ClipboardPaste,
  X,
  Eye,
} from "lucide-react";
import { SHIFT_COLORS, shiftColorClass, shiftColorHex } from "@/lib/shift-colors";
import { ScheduleCopyPaste } from "@/components/schedule-copy-paste";
import { CopyLastWeekButton } from "@/components/copy-last-week";
import { ApplyToManyDialog, ShiftTemplatesBar, sourceSummary } from "@/components/shift-templates";
import { shiftFromSource, sourceFromShift, type PasteSource } from "@/lib/paste-source";
import { LayoutSwitch, ScheduleGrid } from "@/components/schedule-grid";
import { sheetLegend, sheetTime, shortName } from "@/lib/sheet-format";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useScheduleLayout, type ScheduleLayout } from "@/lib/schedule-layout";
import { EraseSelectionBar } from "@/components/erase-days";
import { useScheduleSelection, type ScheduleSelection } from "@/lib/day-selection";
import { toDayString } from "@/lib/day-string";
import { useT, useLocaleTag, localeTag, translate } from "@/lib/i18n";
import { errorMessage } from "@/lib/error-message";

export const Route = createFileRoute("/_authenticated/schedule")({
  component: SchedulePage,
});

/* ----------------------------- Helpers ----------------------------- */

/** Mon-first, matching startOfWeek below and the grid header. */
const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * Same wall-clock time, `days` calendar days away. setDate keeps the hour
 * across a daylight-saving boundary; adding 24h of milliseconds would not.
 */
function addCalendarDays(t: Date, days: number): Date {
  const d = new Date(t);
  d.setDate(d.getDate() + days);
  return d;
}

// Show the current week (Mon–Sun) anchored to today.
function startOfWeek(d: Date): Date {
  const x = new Date(d);
  const dow = (x.getDay() + 6) % 7; // 0 = Monday
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - dow);
  return x;
}
function addDays(d: Date, n: number): Date {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
function fmtTime(d: Date): string {
  return d.toLocaleTimeString(localeTag() ?? [], {
    hour: "numeric",
    minute: d.getMinutes() ? "2-digit" : undefined,
  });
}
function fmtDayLabel(d: Date): string {
  return d.toLocaleDateString(localeTag() ?? [], { weekday: "short", month: "short", day: "numeric" });
}
function toLocalInput(d: Date): string {
  // datetime-local needs YYYY-MM-DDTHH:MM in local time
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

interface ShiftRow {
  id: string;
  company_id: string;
  /** Null for an open (unassigned) shift — those simply don't match a member row here. */
  employee_id: string | null;
  starts_at: string;
  ends_at: string;
  position: string;
  position_id: string | null;
  color: string;
  published: boolean;
  /** The department an open shift is posted under, if any. */
  department_id?: string | null;
}

interface MemberRow {
  id: string;
  full_name: string;
  position: string | null;
  /** Their position on the Organization page, when one is picked. */
  position_id?: string | null;
  /** The team they belong to — `departments` on the Organization page. */
  department_id: string | null;
}

/**
 * Hints for placing someone whose own department is blank: which departments
 * list each position, and which departments a supervisor runs whole.
 */
interface DepartmentHints {
  positionDepartments: Map<string, Set<string>>;
  supervisedDepartments: Map<string, Set<string>>;
}

/**
 * Each person's department for the schedule's headings. Their own department
 * wins. Without one, a position that belongs to exactly one department places
 * them there, and failing that a supervisor goes under the one department they
 * run. Anyone still unplaced stays under "No department".
 */
function placeInDepartments(
  members: MemberRow[],
  teams: TeamRow[],
  hints: DepartmentHints | undefined,
): MemberRow[] {
  if (!hints) return members;
  const known = new Set(teams.map((t) => t.id));
  const only = (ids: Set<string> | undefined) => {
    const live = [...(ids ?? [])].filter((id) => known.has(id));
    return live.length === 1 ? live[0] : null;
  };
  return members.map((m) => {
    if (m.department_id && known.has(m.department_id)) return m;
    const inferred =
      (m.position_id ? only(hints.positionDepartments.get(m.position_id)) : null) ??
      only(hints.supervisedDepartments.get(m.id));
    return inferred ? { ...m, department_id: inferred } : m;
  });
}

interface TeamRow {
  id: string;
  name: string;
}

/** An approved request, dates inclusive as YYYY-MM-DD. */
interface TimeOffRow {
  /** Only on the builder's own query; the employee view's RPC leaves it out. */
  id?: string;
  employee_id: string;
  start_date: string;
  end_date: string;
  kind: string;
}

/** The approved time off covering this person on this day, if any. */
function timeOffOn(timeOff: TimeOffRow[], memberId: string, day: Date): TimeOffRow | undefined {
  const d = toDayString(day);
  return timeOff.find((t) => t.employee_id === memberId && t.start_date <= d && t.end_date >= d);
}

const TIME_OFF_LABEL: Record<string, string> = {
  vacation: "Vacation",
  sick: "Sick",
  family_leave: "Family leave",
  personal: "Personal",
  training: "Training",
  other: "Day off",
};
function timeOffLabel(t: TimeOffRow) {
  return translate(TIME_OFF_LABEL[t.kind] ?? "Day off");
}

/** Rows grouped under a heading; null means show one flat list. */
type TeamGroup = { id: string; name: string; members: MemberRow[] };

const NO_TEAM = "__none__";

/** How far ahead an employee's "everything published" list reaches. */
const POSTED_WEEKS_AHEAD = 12;

/**
 * Employees divided under their team, teams in the order the company set,
 * everyone without one last. A team nobody is on is left out rather than
 * shown as an empty heading.
 */
function groupByTeam(members: MemberRow[], teams: TeamRow[]): TeamGroup[] {
  const known = new Set(teams.map((t) => t.id));
  const byTeam = new Map<string, MemberRow[]>();
  for (const m of members) {
    // A department that is gone, or on another company, counts as no team
    // rather than dropping that person off the schedule entirely.
    const key = m.department_id && known.has(m.department_id) ? m.department_id : NO_TEAM;
    if (!byTeam.has(key)) byTeam.set(key, []);
    byTeam.get(key)!.push(m);
  }
  const out: TeamGroup[] = teams
    .filter((t) => byTeam.has(t.id))
    .map((t) => ({ id: t.id, name: t.name, members: byTeam.get(t.id)! }));
  const rest = byTeam.get(NO_TEAM);
  if (rest?.length) out.push({ id: NO_TEAM, name: translate("No department"), members: rest });
  return out;
}

const GROUP_BY_TEAM_KEY = "ps-schedule-group-by-team";

const WEEKLY_HOUR_LIMIT = 40;

function hoursBetween(from: Date, to: Date): number {
  return (to.getTime() - from.getTime()) / 3_600_000;
}

/** "8", "7.5", "4.25" — trailing zeros dropped so the field reads cleanly. */
function fmtHoursValue(hours: number): string {
  if (!Number.isFinite(hours) || hours <= 0) return "";
  return String(Math.round(hours * 100) / 100);
}

/* ----------------------------- Root ----------------------------- */

function SchedulePage() {
  const t = useT("schedule");
  const { primaryRole, loading } = useAuth();
  if (loading) return <div className="text-sm text-muted-foreground">{t("Loading…")}</div>;
  if (!primaryRole) return <NoRoleState />;
  if (primaryRole === "super_admin") return <SuperAdminDashboard />;
  return <CompanyDashboard role={primaryRole} />;
}

function NoRoleState() {
  const t = useT("schedule");
  const { user, signOut } = useAuth();
  return (
    <div className="mx-auto max-w-lg rounded-xl border border-border bg-card p-8 text-center shadow-[var(--shadow-card)]">
      <ShieldCheck className="mx-auto h-10 w-10 text-primary" />
      <h2 className="mt-4 text-xl font-semibold text-foreground">{t("Account not assigned")}</h2>
      <p className="mt-2 text-sm text-muted-foreground">
        {t(
          "{email} isn't part of a company yet. Ask your manager to share their company join code, then sign up again with that code — or wait for an invitation.",
          { email: user?.email ?? "" },
        )}
      </p>
      <Button className="mt-6" variant="outline" onClick={() => void signOut()}>
        {t("Sign out")}
      </Button>
    </div>
  );
}

/* ----------------------------- Shared UI ----------------------------- */

function Stat({
  icon: Icon,
  label,
  value,
  sub,
  tone = "primary",
}: {
  icon: typeof Calendar;
  label: string;
  value: string;
  sub?: string;
  tone?: "primary" | "success" | "warning" | "muted";
}) {
  const toneMap = {
    primary: "bg-primary-soft text-primary",
    success: "bg-success-soft text-success",
    warning: "bg-warning/20 text-warning-foreground",
    muted: "bg-muted text-muted-foreground",
  };
  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-[var(--shadow-card)]">
      <div className="flex items-start justify-between">
        <div>
          <p className="text-sm text-muted-foreground">{label}</p>
          <p className="mt-2 text-2xl font-semibold text-foreground">{value}</p>
          {sub && <p className="mt-1 text-xs text-muted-foreground">{sub}</p>}
        </div>
        <div className={`grid h-10 w-10 place-items-center rounded-lg ${toneMap[tone]}`}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}

function SectionCard({
  title,
  action,
  children,
}: {
  title: string;
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-xl border border-border bg-card shadow-[var(--shadow-card)]">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-4 sm:px-5">
        <h3 className="font-semibold text-foreground">{title}</h3>
        {action}
      </div>
      <div className="p-4 sm:p-5">{children}</div>
    </div>
  );
}

/* ----------------------------- Super Admin ----------------------------- */

function SuperAdminDashboard() {
  const t = useT("schedule");
  const tag = useLocaleTag();
  const { data: companies = [], isLoading } = useQuery({
    queryKey: ["companies"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("companies")
        .select("id, name, plan, status, created_at")
        .order("created_at", { ascending: false });
      if (error) throw error;
      return data;
    },
  });

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-2xl font-semibold text-foreground">{t("Platform overview")}</h2>
        <p className="text-sm text-muted-foreground">
          {t("Real-time view of every company on Scheduling Pilot.")}
        </p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Stat icon={Building2} label={t("Companies")} value={String(companies.length)} />
        <Stat
          icon={Activity}
          label={t("Active")}
          value={String(companies.filter((c) => c.status === "active").length)}
          tone="success"
        />
        <Stat
          icon={AlertTriangle}
          label={t("Past due")}
          value={String(companies.filter((c) => c.status === "past_due").length)}
          tone="warning"
        />
        <Stat
          icon={Calendar}
          label={t("New this week")}
          value={String(
            companies.filter((c) => Date.now() - new Date(c.created_at).getTime() < 7 * 86400000)
              .length,
          )}
          tone="muted"
        />
      </div>

      <SectionCard title={t("Companies")}>
        {isLoading ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t("Loading…")}</p>
        ) : companies.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t("No companies yet.")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2">{t("Company")}</th>
                  <th className="px-3 py-2">{t("Plan")}</th>
                  <th className="px-3 py-2">{t("Status")}</th>
                  <th className="px-3 py-2">{t("Created")}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {companies.map((c) => (
                  <tr key={c.id} className="text-foreground">
                    <td className="px-3 py-3 font-medium">{c.name}</td>
                    <td className="px-3 py-3 text-muted-foreground">{c.plan}</td>
                    <td className="px-3 py-3 text-muted-foreground">{c.status}</td>
                    <td className="px-3 py-3 text-muted-foreground">
                      {new Date(c.created_at).toLocaleDateString(tag)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </SectionCard>
    </div>
  );
}

/* ----------------------------- Company Dashboard ----------------------------- */

type ScheduleView = "day" | "week" | "twoweek" | "month";
const VIEW_LABEL: Record<ScheduleView, string> = {
  day: "Day",
  week: "Week",
  twoweek: "2-Week",
  month: "Month",
};
/** What "select everything" covers, in words — read by `EraseSelectionBar`. */
const VIEW_SCOPE: Record<ScheduleView, string> = {
  day: "this day",
  week: "this week",
  twoweek: "these 2 weeks",
  month: "this month",
};
const VIEW_STORAGE_KEY = "ps-schedule-view";

function startOfMonth(d: Date): Date {
  const x = new Date(d);
  x.setDate(1);
  x.setHours(0, 0, 0, 0);
  return x;
}
function endOfMonth(d: Date): Date {
  const x = new Date(d);
  x.setMonth(x.getMonth() + 1, 1);
  x.setHours(0, 0, 0, 0);
  return x;
}

function CompanyDashboard({ role }: { role: AppRole }) {
  const t = useT("schedule");
  const { profile, company, user } = useAuth();
  // "Keep the office off the floor's screens" — the company's own rule about
  // which colleagues an employee is shown. It applies to the posted roster
  // exactly as it does to the dashboard list.
  const staff = useStaffVisibility();
  // Classic screens or the weekly grid — each person's own choice.
  const { layout, setLayout, saving: layoutSaving } = useScheduleLayout();
  const companyId = profile?.company_id;
  // A supervisor builds the schedule for their own departments only. The
  // database enforces it (shifts_manage); this keeps everyone else off the grid.
  const scope = useManagedScope();
  // Admins always; supervisors while the company lets them ("Supervisors can
  // edit the schedule", on unless an admin turns it off).
  const canEdit =
    role === "company_admin" || (role === "supervisor" && scope.canEditSchedule);
  /** Who gets the grid of everyone. An employee gets their own week instead. */
  const isBuilder = role !== "employee";
  // A supervisor can also look at every other department's schedule, read-only:
  // the schedule is open to everyone, but they plan only for their own.
  const [allDepartments, setAllDepartments] = useState(false);
  const readOnlyAll = scope.isSupervisor && allDepartments;

  const [view, setView] = useState<ScheduleView>(() => {
    if (typeof window === "undefined") return "week";
    const v = window.localStorage.getItem(VIEW_STORAGE_KEY);
    return v === "day" || v === "week" || v === "twoweek" || v === "month" ? v : "week";
  });
  const [anchor, setAnchor] = useState<Date>(() => new Date());

  useEffect(() => {
    try {
      window.localStorage.setItem(VIEW_STORAGE_KEY, view);
    } catch {
      /* ignore */
    }
  }, [view]);

  // The day/week/month picker belongs to the builder. An employee always gets
  // one week at a time, whatever an earlier session left in local storage.
  // The weekly grid is one week by definition, whoever is looking at it.
  const effectiveView: ScheduleView = isBuilder && layout !== "grid" ? view : "week";

  const { rangeStart, rangeEnd, days } = useMemo(() => {
    if (effectiveView === "day") {
      const d = new Date(anchor);
      d.setHours(0, 0, 0, 0);
      return { rangeStart: d, rangeEnd: addDays(d, 1), days: [d] };
    }
    if (effectiveView === "twoweek") {
      const s = startOfWeek(anchor);
      const ds = Array.from({ length: 14 }, (_, i) => addDays(s, i));
      return { rangeStart: s, rangeEnd: addDays(s, 14), days: ds };
    }
    if (effectiveView === "month") {
      const s = startOfMonth(anchor);
      const e = endOfMonth(anchor);
      const ds: Date[] = [];
      for (let d = new Date(s); d < e; d = addDays(d, 1)) ds.push(new Date(d));
      return { rangeStart: s, rangeEnd: e, days: ds };
    }
    const s = startOfWeek(anchor);
    const ds = Array.from({ length: 7 }, (_, i) => addDays(s, i));
    return { rangeStart: s, rangeEnd: addDays(s, 7), days: ds };
  }, [effectiveView, anchor]);

  // The roster and the teams it is divided into belong to the builder, which is
  // an admin screen. An employee gets `EmployeeView` — fetching the company's
  // people for them only pulled every admin's name into a browser that has
  // nowhere to show it.
  const membersQ = useQuery({
    queryKey: ["members", companyId],
    enabled: !!companyId && isBuilder,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("company_members")
        .select("id, full_name, position, position_id, department_id")
        .eq("company_id", companyId!)
        .order("full_name");
      if (error) throw error;
      return sortByLastName(data as MemberRow[], (m) => m.full_name);
    },
  });

  // What places someone under a department when their own is blank. Either
  // list failing to load only means fewer people are placed, never an error.
  const hintsQ = useQuery({
    queryKey: ["schedule-department-hints", companyId],
    enabled: !!companyId && isBuilder,
    queryFn: async (): Promise<DepartmentHints> => {
      const [links, sups] = await Promise.all([
        supabase
          .from("department_positions")
          .select("department_id, position_id")
          .eq("company_id", companyId!),
        supabase
          .from("supervisor_assignments")
          .select("supervisor_id, department_id, employee_id")
          .eq("company_id", companyId!)
          .is("employee_id", null),
      ]);
      const add = (map: Map<string, Set<string>>, key: string, value: string) => {
        const set = map.get(key) ?? new Set<string>();
        set.add(value);
        map.set(key, set);
      };
      const positionDepartments = new Map<string, Set<string>>();
      for (const l of links.data ?? []) add(positionDepartments, l.position_id, l.department_id);
      const supervisedDepartments = new Map<string, Set<string>>();
      for (const a of sups.data ?? []) add(supervisedDepartments, a.supervisor_id, a.department_id);
      return { positionDepartments, supervisedDepartments };
    },
  });

  // Everyone on the schedule, for a supervisor's read-only view of every
  // department. `company_members` follows "Keep departments separate", which
  // the schedule does not, so this asks `schedule_roster()`.
  const allMembersQ = useQuery({
    queryKey: ["schedule-roster-full", companyId],
    enabled: !!companyId && readOnlyAll,
    queryFn: async () => {
      const roster = await supabase.rpc("schedule_roster");
      if (!roster.error) return sortByLastName((roster.data ?? []) as MemberRow[], (m) => m.full_name);
      // Before 20261205120000_open_schedule_team_dashboard.sql is applied.
      const { data, error } = await supabase
        .from("company_members")
        .select("id, full_name, position, department_id")
        .eq("company_id", companyId!)
        .order("full_name");
      if (error) throw error;
      return sortByLastName(data as MemberRow[], (m) => m.full_name);
    },
  });

  // Teams are the company's departments. Nothing here creates or edits them;
  // they are maintained on Organization → Departments.
  // Everyone needs them: the company-wide schedule is grouped by department
  // for employees too.
  const teamsQ = useQuery({
    queryKey: ["schedule-teams", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("departments")
        .select("id, name")
        .eq("company_id", companyId!)
        .order("name");
      if (error) throw error;
      return (data ?? []) as TeamRow[];
    },
  });

  const shiftsQ = useQuery({
    queryKey: [
      "shifts",
      companyId,
      isBuilder ? "all" : user?.id,
      rangeStart.toISOString(),
      rangeEnd.toISOString(),
    ],
    enabled: !!companyId,
    queryFn: async () => {
      let q = supabase
        .from("shifts")
        .select("*")
        .eq("company_id", companyId!)
        .gte("starts_at", rangeStart.toISOString())
        .lt("starts_at", rangeEnd.toISOString());
      // "My week" only ever shows the signed-in person's own shifts. Asking for
      // the whole company and then filtering in the browser meant an admin's
      // roster travelled down the wire to every employee who opened the page.
      if (!isBuilder) q = q.eq("employee_id", user!.id);
      const { data, error } = await q.order("starts_at");
      if (error) throw error;
      return data as ShiftRow[];
    },
  });

  // Approved time off touching the range on screen, so the builder shows who
  // is away before anyone puts them on a shift.
  const timeOffQ = useQuery({
    queryKey: ["schedule-time-off", companyId, toDayString(rangeStart), toDayString(rangeEnd)],
    enabled: !!companyId && isBuilder,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("time_off_requests")
        .select("id, employee_id, start_date, end_date, kind")
        .eq("company_id", companyId!)
        .eq("status", "approved")
        .lt("start_date", toDayString(rangeEnd))
        .gte("end_date", toDayString(rangeStart));
      if (error) throw error;
      return (data ?? []) as TimeOffRow[];
    },
  });

  /**
   * The posted roster: every published shift the company has put up, from the
   * start of this week onwards.
   *
   * Deliberately not tied to the week the arrows are on. A schedule is
   * published ahead of time, so the week an employee opens the page to is
   * usually the one week that has nothing new in it — and a page that shows
   * only that week reads as "nothing was published", whatever the notification
   * said. Everything published is on the page; the weeks are sections in it.
   *
   * Drafts never leave the builder, so the database is asked for published rows
   * rather than a week being filtered down in the browser.
   */
  const postedFrom = useMemo(() => startOfWeek(new Date()), []);
  const postedTo = useMemo(() => addDays(postedFrom, POSTED_WEEKS_AHEAD * 7), [postedFrom]);

  const postedQ = useQuery({
    queryKey: ["published-shifts", companyId, postedFrom.toISOString()],
    enabled: !!companyId && !isBuilder,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("shifts")
        .select("*")
        .eq("company_id", companyId!)
        .eq("published", true)
        .gte("starts_at", postedFrom.toISOString())
        .lt("starts_at", postedTo.toISOString())
        .order("starts_at");
      if (error) throw error;
      return data as ShiftRow[];
    },
  });

  // The people on the company-wide schedule an employee sees: everyone in the
  // company but the ghosts, each under their department, whether or not they
  // work this week. The schedule ignores "Keep departments separate", so this
  // asks `schedule_roster()` rather than `company_members`, which follows it.
  const rosterQ = useQuery({
    queryKey: ["schedule-roster-employee", companyId],
    enabled: !!companyId && !isBuilder,
    queryFn: async () => {
      const roster = await supabase.rpc("schedule_roster");
      if (!roster.error) return sortByLastName((roster.data ?? []) as MemberRow[], (m) => m.full_name);
      // Before 20261205120000_open_schedule_team_dashboard.sql is applied.
      const { data, error } = await supabase
        .from("company_members")
        .select("id, full_name, position, department_id")
        .eq("company_id", companyId!)
        .order("full_name");
      if (error) throw error;
      return sortByLastName((data ?? []) as MemberRow[], (m) => m.full_name);
    },
  });

  // The company's published shifts for the week the arrows are on, for the
  // employee's company-wide grid. `postedQ` covers this week onward only.
  const companyWeekQ = useQuery({
    queryKey: ["company-week-shifts", companyId, rangeStart.toISOString()],
    enabled: !!companyId && !isBuilder,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("shifts")
        .select("*")
        .eq("company_id", companyId!)
        .eq("published", true)
        .gte("starts_at", rangeStart.toISOString())
        .lt("starts_at", rangeEnd.toISOString())
        .order("starts_at");
      if (error) throw error;
      return data as ShiftRow[];
    },
  });

  // Who is off, across everything an employee can look at: the week on the
  // arrows and every posted week. Coworkers' kinds come back as "Day off".
  const offFrom = rangeStart < postedFrom ? rangeStart : postedFrom;
  const offTo = rangeEnd > postedTo ? rangeEnd : postedTo;
  const companyTimeOffQ = useQuery({
    queryKey: ["schedule-time-off-company", companyId, toDayString(offFrom), toDayString(offTo)],
    enabled: !!companyId && !isBuilder,
    queryFn: async () => {
      const res = await supabase.rpc("schedule_time_off", {
        _from: toDayString(offFrom),
        _to: toDayString(offTo),
      });
      if (!res.error) return (res.data ?? []) as TimeOffRow[];
      // Before 20261207120000_company_schedule_for_everyone.sql is applied:
      // whatever the employee's own access lets them read.
      const { data } = await supabase
        .from("time_off_requests")
        .select("employee_id, start_date, end_date, kind")
        .eq("company_id", companyId!)
        .eq("status", "approved")
        .lt("start_date", toDayString(offTo))
        .gte("end_date", toDayString(offFrom));
      return (data ?? []) as TimeOffRow[];
    },
  });

  if (!companyId || !company) return <NoRoleState />;

  // The grid's rows, with the company's "keep the office off the rosters" rule
  // applied. An admin is either somebody you put on a schedule or they are not,
  // and that cannot depend on who is looking at it. Their own row stays —
  // nobody is hidden from themselves.
  //
  // A supervisor's own grid is everyone shown under a department they run —
  // placed there by their own department, their position or the department
  // they run — plus the supervisor themself, whatever their role. The database
  // agrees on who they may schedule (`can_schedule()`).
  // Until the visibility settings land, hold the rows back rather than flash
  // someone who is about to be taken off the schedule.
  const placed = placeInDepartments(
    staff.isLoading
      ? []
      : staff.visible((readOnlyAll ? allMembersQ.data : membersQ.data) ?? [], (m) => m.id, "schedule"),
    teamsQ.data ?? [],
    hintsQ.data,
  );
  const members =
    readOnlyAll || !scope.isSupervisor
      ? placed
      : placed.filter(
          (m) =>
            m.id === user?.id || scope.manages(m.id) || scope.managesDepartment(m.department_id),
        );
  const teams = readOnlyAll
    ? (teamsQ.data ?? [])
    : (teamsQ.data ?? []).filter((d) => scope.managesDepartment(d.id));
  const memberIds = new Set(members.map((m) => m.id));
  const shifts = readOnlyAll
    ? // Everyone's shifts but the ghosts'. The database already holds back
      // drafts outside the supervisor's own departments.
      (shiftsQ.data ?? []).filter((s) => !s.employee_id || memberIds.has(s.employee_id))
    : scope.isSupervisor
      ? (shiftsQ.data ?? []).filter((s) =>
          s.employee_id ? memberIds.has(s.employee_id) : scope.managesDepartment(s.department_id),
        )
      : role === "employee"
        ? (shiftsQ.data ?? [])
        : // An admin's grid: open shifts, and the shifts of people on the
          // schedule — not of a ghost or a "timecards only" person.
          (shiftsQ.data ?? []).filter((s) => !s.employee_id || memberIds.has(s.employee_id));

  if (role === "employee") {
    // `shifts` is already only this person's — the query asked for nothing else.
    // The week shown is the one the arrows are on, not a fresh "today": a week
    // built and published ahead of time is only reachable if the employee can
    // walk forward into it.
    // Until the visibility settings land nothing is hidden yet, so hold the
    // roster back rather than flash a name the rule is about to take away.
    const roster = staff.isLoading
      ? []
      : staff.visible(rosterQ.data ?? [], (m) => m.id, "schedule");
    const names = new Map(roster.map((p) => [p.id, p.full_name]));
    const rosterIds = new Set(roster.map((p) => p.id));
    // Departments with people in them, in the company's order, each listing its
    // members. Anyone in none goes under "No department" in the grid.
    const departmentGroups = groupByTeam(roster, teamsQ.data ?? [])
      .filter((g) => g.id !== NO_TEAM)
      .map((g) => ({ id: g.id, name: g.name, memberIds: g.members.map((m) => m.id) }));
    // An open shift has no employee_id, so it is nobody's to hide.
    const shown = (rows: ShiftRow[]) =>
      staff.isLoading ? [] : staff.visible(rows, (s) => s.employee_id ?? "", "schedule");
    const posted = shown(postedQ.data ?? []);
    const companyWeek = shown(companyWeekQ.data ?? []);
    const companyTimeOff = (companyTimeOffQ.data ?? []).filter((o) => rosterIds.has(o.employee_id));
    return (
      <EmployeeView
        days={days}
        shifts={shifts}
        posted={posted}
        companyWeek={companyWeek}
        people={roster.map((p) => p.id)}
        groups={departmentGroups}
        timeOff={companyTimeOff}
        nameOf={(id) => (id ? (names.get(id) ?? t("Unknown")) : t("Open shift"))}
        selfId={user!.id}
        isLoading={
          shiftsQ.isLoading || postedQ.isLoading || staff.isLoading || rosterQ.isLoading
        }
        isThisWeek={startOfWeek(anchor).getTime() === startOfWeek(new Date()).getTime()}
        onWeek={(dir) => setAnchor((a) => (dir === 0 ? new Date() : addDays(a, dir * 7)))}
        layout={layout}
        onLayout={(l) => void setLayout(l)}
        layoutSaving={layoutSaving}
        companyName={company.name}
      />
    );
  }

  // Everyone this viewer may set "Shows up on" for, before that setting takes
  // anyone off the grid — so a hidden person can be brought back from here.
  const visibilityPeople = scope.isSupervisor
    ? placeInDepartments(membersQ.data ?? [], teamsQ.data ?? [], hintsQ.data).filter(
        (m) =>
          m.id !== user?.id && (scope.manages(m.id) || scope.managesDepartment(m.department_id)),
      )
    : role === "company_admin"
      ? (membersQ.data ?? [])
      : [];

  return (
    <div className="space-y-8">
      <ScheduleBuilder
        role={role}
        companyId={companyId}
        companyName={company.name}
        members={members}
        teams={teams}
        shifts={shifts}
        timeOff={timeOffQ.data ?? []}
        days={days}
        anchor={anchor}
        setAnchor={setAnchor}
        view={effectiveView}
        setView={setView}
        canEdit={canEdit && !readOnlyAll}
        allDepartments={
          scope.isSupervisor ? { on: allDepartments, onChange: setAllDepartments } : undefined
        }
        isLoading={(readOnlyAll ? allMembersQ.isLoading : membersQ.isLoading) || shiftsQ.isLoading}
        layout={layout}
        onLayout={(l) => void setLayout(l)}
        layoutSaving={layoutSaving}
      />
      <ScheduleVisibilityPanel
        companyId={companyId}
        people={visibilityPeople}
        excludeAdmins={role !== "company_admin"}
      />
    </div>
  );
}

/* ----------------------------- Employee view ----------------------------- */

/**
 * One week for the signed-in person: their own shifts, then the published
 * roster for that week — and the arrows that reach the other weeks. Without
 * those arrows a schedule built and published in advance stayed invisible
 * until the week it covered finally arrived.
 */
function EmployeeView({
  days,
  shifts,
  posted,
  companyWeek,
  people,
  groups,
  timeOff,
  nameOf,
  selfId,
  isLoading,
  isThisWeek,
  onWeek,
  layout,
  onLayout,
  layoutSaving,
  companyName,
}: {
  layout: ScheduleLayout;
  onLayout: (l: ScheduleLayout) => void;
  layoutSaving: boolean;
  companyName: string;
  days: Date[];
  shifts: ShiftRow[];
  /**
   * Every published shift the company has put up from this week on, everyone's,
   * already filtered for privacy. Not just the week the arrows are on.
   */
  posted: ShiftRow[];
  /** Everyone's published shifts in the week the arrows are on. */
  companyWeek: ShiftRow[];
  /** Everyone on the company-wide schedule, shift or no shift. */
  people: string[];
  /** Departments, in order, and who is in each. */
  groups: { id: string; name: string; memberIds: string[] }[];
  /** Approved days off of the people on the schedule. */
  timeOff: TimeOffRow[];
  nameOf: (id: string | null) => string;
  selfId: string;
  isLoading: boolean;
  isThisWeek: boolean;
  /** -1 a week back, 1 a week on, 0 back to the week containing today. */
  onWeek: (dir: -1 | 0 | 1) => void;
}) {
  const t = useT("schedule");
  const tag = useLocaleTag();
  const totalMin = shifts.reduce(
    (s, sh) => s + (new Date(sh.ends_at).getTime() - new Date(sh.starts_at).getTime()) / 60000,
    0,
  );
  /**
   * The posted schedule, as weeks of days. Reads like the sheet on the wall,
   * except the wall holds every week that has been put up rather than the one
   * the arrows happen to be on.
   */
  const postedWeeks = useMemo(() => {
    const byWeek = new Map<number, Map<string, ShiftRow[]>>();
    for (const s of posted) {
      const start = new Date(s.starts_at);
      const weekKey = startOfWeek(start).getTime();
      const dayKey = start.toDateString();
      let week = byWeek.get(weekKey);
      if (!week) byWeek.set(weekKey, (week = new Map()));
      const day = week.get(dayKey);
      if (day) day.push(s);
      else week.set(dayKey, [s]);
    }
    return [...byWeek.entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([weekStart, week]) => ({
        weekStart: new Date(weekStart),
        days: [...week.entries()]
          .map(([key, rows]) => ({ day: new Date(key), rows }))
          .sort((a, b) => a.day.getTime() - b.day.getTime()),
      }));
  }, [posted]);

  const thisWeekStart = startOfWeek(new Date()).getTime();
  // Every week is open. Somebody checking when they work next should not have
  // to guess which heading is hiding it.
  const [collapsedWeeks, setCollapsedWeeks] = useState<Set<number>>(new Set());

  // The weekly grid: every published week as the posted sheet, with their own
  // row pinned to the top of each. Their shifts are on it, so the personal list
  // the classic layout carries would only be saying the same thing twice.
  if (layout === "grid") {
    const longDay = (d: Date) =>
      d.toLocaleDateString(tag ?? [], { month: "long", day: "numeric", year: "numeric" });
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 className="text-2xl font-semibold text-foreground">{t("Schedule")}</h2>
            <p className="text-sm text-muted-foreground">
              {t("Everything published, week by week. You're at the top of each one.")}
            </p>
          </div>
          <LayoutSwitch layout={layout} onChange={onLayout} disabled={layoutSaving} />
        </div>

        {postedWeeks.length === 0 ? (
          <p className="rounded-xl border border-dashed border-border py-12 text-center text-sm text-muted-foreground">
            {isLoading
              ? t("Loading the schedule…")
              : t("Nothing has been published yet. It appears here as soon as it is.")}
          </p>
        ) : (
          postedWeeks.map(({ weekStart, days: weekDays }) => {
            const seven = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
            return (
              <ScheduleGrid
                key={weekStart.getTime()}
                days={seven}
                shifts={weekDays.flatMap((d) => d.rows)}
                nameOf={(id) => nameOf(id)}
                companyName={companyName}
                rangeLabel={`${longDay(seven[0])} – ${longDay(seven[6])}`}
                eyebrow={weekStart.getTime() === thisWeekStart ? "This week" : "Coming up"}
                selfId={selfId}
                people={people}
                groups={groups}
                timeOff={timeOff}
              />
            );
          })
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold text-foreground">{t("My schedule")}</h2>
          <p className="text-sm text-muted-foreground">
            {isThisWeek ? t("This week") : t("Week of")} {fmtDayLabel(days[0])} – {fmtDayLabel(days[6])}
          </p>
        </div>
        <LayoutSwitch layout={layout} onChange={onLayout} disabled={layoutSaving} />
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-border bg-card p-3 shadow-[var(--shadow-card)]">
        <Button variant="ghost" size="sm" onClick={() => onWeek(-1)}>
          {t("← Prev week")}
        </Button>
        <Button variant="outline" size="sm" onClick={() => onWeek(0)} disabled={isThisWeek}>
          {t("This week")}
        </Button>
        <Button variant="ghost" size="sm" onClick={() => onWeek(1)}>
          {t("Next week →")}
        </Button>
        {isLoading && <Loader2 className="ml-1 h-4 w-4 animate-spin text-muted-foreground" />}
      </div>
      <div className="grid gap-4 sm:grid-cols-3">
        <Stat icon={Calendar} label={t("Shifts")} value={String(shifts.length)} />
        <Stat icon={Clock} label={t("Hours")} value={(totalMin / 60).toFixed(1)} tone="success" />
        <Stat
          icon={Activity}
          label={t("Published")}
          value={String(shifts.filter((s) => s.published).length)}
          tone="muted"
        />
      </div>
      <SectionCard title={t("My shifts")}>
        {shifts.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {isLoading
              ? t("Loading your shifts…")
              : t("No shifts on this week. Use Next week → to check the weeks ahead.")}
          </p>
        ) : (
          <ul className="divide-y divide-border">
            {shifts.map((s) => {
              const start = new Date(s.starts_at);
              const end = new Date(s.ends_at);
              return (
                <li key={s.id} className="flex items-center justify-between gap-4 py-3">
                  <div>
                    <p className="text-sm font-medium text-foreground">{fmtDayLabel(start)}</p>
                    <p className="text-xs text-muted-foreground">{s.position || "—"}</p>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="rounded-md bg-primary-soft px-2.5 py-1 text-xs font-medium text-primary">
                      {fmtTime(start)} – {fmtTime(end)}
                    </span>
                    {!s.published && (
                      <span className="rounded-full bg-warning/20 px-2 py-0.5 text-[10px] font-medium text-warning-foreground">
                        {t("Draft")}
                      </span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </SectionCard>

      {/* The whole company for the week on the arrows: every department, every
          person in it — working or not — their published shifts and days off.
          Read-only; nobody edits a shift from here. */}
      <div className="space-y-2">
        <h3 className="text-base font-semibold text-foreground">{t("Company schedule")}</h3>
        <ScheduleGrid
          days={days}
          shifts={companyWeek}
          nameOf={(id) => nameOf(id)}
          companyName={companyName}
          rangeLabel={`${fmtDayLabel(days[0])} – ${fmtDayLabel(days[6])}`}
          eyebrow={isThisWeek ? "This week" : "Week of"}
          selfId={selfId}
          people={people}
          groups={groups}
          timeOff={timeOff}
          emptyText={isLoading ? "Loading the schedule…" : "Nobody is scheduled this week."}
        />
      </div>

      {/* Everything the company has put up, week by week — the sheet on the
          wall, with every week that is on it. Only published shifts reach
          here, so a week still being drafted upstairs shows nothing. */}
      <SectionCard
        title={`${t("Published schedule")}${postedWeeks.length > 1 ? ` · ${t("{n} weeks", { n: postedWeeks.length })}` : ""}`}
      >
        {postedWeeks.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">
            {isLoading
              ? t("Loading the schedule…")
              : t("Nothing has been published yet. It appears here as soon as it is.")}
          </p>
        ) : (
          <div className="divide-y divide-border">
            {postedWeeks.map(({ weekStart, days: weekDays }) => {
              const key = weekStart.getTime();
              const open = !collapsedWeeks.has(key);
              const current = key === thisWeekStart;
              const shiftCount = weekDays.reduce((n, d) => n + d.rows.length, 0);
              const mineCount = weekDays.reduce(
                (n, d) => n + d.rows.filter((s) => s.employee_id === selfId).length,
                0,
              );
              return (
                <div key={key}>
                  <button
                    type="button"
                    onClick={() =>
                      setCollapsedWeeks((s) => {
                        const next = new Set(s);
                        if (next.has(key)) next.delete(key);
                        else next.add(key);
                        return next;
                      })
                    }
                    className="flex w-full flex-wrap items-center gap-2 py-3 text-left"
                  >
                    <span className="text-sm font-semibold text-foreground">
                      {current ? t("This week") : t("Week of")} {fmtDayLabel(weekStart)}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {shiftCount === 1 ? t("1 shift") : t("{n} shifts", { n: shiftCount })}
                    </span>
                    {/* What they came to find out, without opening the week. */}
                    {mineCount > 0 && (
                      <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary">
                        {t("{n} yours", { n: mineCount })}
                      </span>
                    )}
                    <span className="ml-auto text-xs text-muted-foreground">
                      {open ? t("Hide") : t("Show")}
                    </span>
                  </button>

                  {open && (
                    <div className="divide-y divide-border pb-2">
                      {weekDays.map(({ day, rows }) => (
                        <div key={day.toDateString()} className="py-3">
                          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                            {fmtDayLabel(day)}
                          </p>
                          <ul className="mt-2 space-y-1.5">
                            {rows.map((s) => {
                              const start = new Date(s.starts_at);
                              const end = new Date(s.ends_at);
                              const mine = s.employee_id === selfId;
                              return (
                                <li
                                  key={s.id}
                                  className={`flex flex-wrap items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 ${mine ? "bg-primary-soft" : "bg-secondary/50"}`}
                                >
                                  <span
                                    className={`text-sm ${mine ? "font-semibold text-primary" : "text-foreground"}`}
                                  >
                                    {nameOf(s.employee_id)}
                                    {mine && ` (${t("you")})`}
                                  </span>
                                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                                    {s.position && <span>{s.position}</span>}
                                    <span className="font-medium text-foreground">
                                      {fmtTime(start)} – {fmtTime(end)}
                                    </span>
                                  </span>
                                </li>
                              );
                            })}
                          </ul>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </SectionCard>
    </div>
  );
}

/* ----------------------------- Schedule Builder ----------------------------- */

interface EditTarget {
  memberId: string;
  memberName: string;
  day: Date;
  shift: ShiftRow | null;
}

/** A copied shift or template waiting to be dropped onto someone's empty day. */
interface PasteMode {
  pending: boolean;
  onPaste: (memberId: string, day: Date) => void;
}

interface BuilderProps {
  role: AppRole;
  companyId: string;
  companyName: string;
  members: MemberRow[];
  teams: TeamRow[];
  shifts: ShiftRow[];
  timeOff: TimeOffRow[];
  days: Date[];
  anchor: Date;
  setAnchor: (d: Date) => void;
  view: ScheduleView;
  setView: (v: ScheduleView) => void;
  canEdit: boolean;
  /**
   * A supervisor's switch between the departments they run (editable) and
   * every department (read-only). Absent for admins, who see everyone anyway.
   */
  allDepartments?: { on: boolean; onChange: (on: boolean) => void };
  isLoading: boolean;
  layout: ScheduleLayout;
  onLayout: (l: ScheduleLayout) => void;
  layoutSaving: boolean;
}

function ScheduleBuilder(props: BuilderProps) {
  const {
    role,
    companyId,
    companyName,
    members,
    teams,
    shifts,
    days,
    anchor,
    setAnchor,
    view,
    setView,
    canEdit,
    allDepartments,
    layout,
    onLayout,
    layoutSaving,
  } = props;
  const t = useT("schedule");
  const tag = useLocaleTag();
  const qc = useQueryClient();
  const [edit, setEdit] = useState<EditTarget | null>(null);
  const [copiedId, setCopiedId] = useState(false);
  const [savingPdf, setSavingPdf] = useState(false);
  // Picking several shifts or days happens only after pressing Select; a plain
  // tap on a shift opens it.
  const sel = useScheduleSelection();
  // A copied shift or a tapped template, waiting to be dropped on other days.
  const [copied, setCopied] = useState<PasteSource | null>(null);
  const [pasteError, setPasteError] = useState<string | null>(null);
  const [applyOpen, setApplyOpen] = useState(false);

  const pasteMutation = useMutation({
    mutationFn: async ({ memberId, day }: { memberId: string; day: Date }) => {
      if (!copied) return;
      const { error } = await supabase
        .from("shifts")
        .insert(shiftFromSource(copied, companyId, memberId, day));
      if (error) throw error;
    },
    onSuccess: () => {
      setPasteError(null);
      void qc.invalidateQueries({ queryKey: ["shifts"] });
    },
    onError: (e: unknown) => setPasteError(errorMessage(e)),
  });

  const paste = copied
    ? {
        pending: pasteMutation.isPending,
        onPaste: (memberId: string, day: Date) => pasteMutation.mutate({ memberId, day }),
      }
    : undefined;

  function startPaste(src: PasteSource | null) {
    sel.clear();
    setPasteError(null);
    setCopied(src);
    setEdit(null);
  }

  function startCopy(s: ShiftRow) {
    const src = sourceFromShift(s, "");
    src.label = `${sourceSummary(src)}${s.position ? ` · ${s.position}` : ""}`;
    startPaste(src);
  }

  const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
  const hasShiftOn = (memberId: string, day: Date) =>
    shifts.some((s) => s.employee_id === memberId && sameDay(new Date(s.starts_at), day));
  const isOffOn = (memberId: string, day: Date) => !!timeOffOn(props.timeOff, memberId, day);

  // Divide the rows under their department: on unless this browser switched it
  // off. A company with no departments never sees the headings.
  const [groupByTeamOn, setGroupByTeamOn] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem(GROUP_BY_TEAM_KEY) === "0") setGroupByTeamOn(false);
    } catch {
      /* private mode, or storage switched off */
    }
  }, []);
  function toggleGroupByTeam() {
    setGroupByTeamOn((on) => {
      const next = !on;
      try {
        localStorage.setItem(GROUP_BY_TEAM_KEY, next ? "1" : "0");
      } catch {
        /* not worth failing the click over */
      }
      return next;
    });
  }

  /** null renders one flat list, exactly as before. */
  const groups = useMemo(
    () => (groupByTeamOn && teams.length > 0 ? groupByTeam(members, teams) : null),
    [groupByTeamOn, members, teams],
  );

  const draftCount = shifts.filter((s) => !s.published).length;

  const publishMutation = useMutation({
    mutationFn: async () => {
      const ids = shifts.filter((s) => !s.published).map((s) => s.id);
      if (ids.length === 0) return;
      const { error } = await supabase.from("shifts").update({ published: true }).in("id", ids);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["shifts"] }),
  });

  /**
   * The schedule on paper: the range currently on screen, day by day, with the
   * same colours. pdfmake is ~2 MB, so it is only fetched when someone asks.
   */
  /**
   * The weekly grid on paper — the posted-sheet format, one week to a page.
   * Built from the same rows the builder shows, so a hidden admin is hidden on
   * paper too, and drafts are printed as drafts rather than passed off as the
   * schedule.
   */
  const gridPrintable = view === "week" || view === "twoweek";
  async function downloadGrid() {
    setSavingPdf(true);
    try {
      const { downloadScheduleGridPdf } = await import("@/lib/pdf");
      const nameById = new Map(members.map((m) => [m.id, m.full_name || t("Unnamed")]));
      const visible = shifts.filter((s) => !s.employee_id || nameById.has(s.employee_id));
      const same = (a: Date, b: Date) => a.toDateString() === b.toDateString();
      const longDay = (d: Date) =>
        d.toLocaleDateString(tag ?? [], { month: "long", day: "numeric", year: "numeric" });

      const weeks = [];
      for (let i = 0; i + 7 <= days.length; i += 7) {
        const week = days.slice(i, i + 7);
        const inWeek = visible.filter((s) => week.some((d) => same(new Date(s.starts_at), d)));
        const byPerson = new Map<string, ShiftRow[]>();
        for (const s of inWeek) {
          const key = s.employee_id ?? "open";
          const list = byPerson.get(key);
          if (list) list.push(s);
          else byPerson.set(key, [s]);
        }
        const rows = [...byPerson.entries()]
          .map(([id, list]) => ({
            id,
            name: id === "open" ? t("Open shift") : shortName(nameById.get(id) ?? t("Unnamed")),
            list,
          }))
          .sort(
            (a, b) =>
              Number(a.id === "open") - Number(b.id === "open") ||
              compareByLastName(nameById.get(a.id), nameById.get(b.id)),
          )
          .map(({ name, list }) => ({
            name,
            cells: week.map((d) =>
              list
                .filter((s) => same(new Date(s.starts_at), d))
                .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
                .map((s) => ({
                  time: sheetTime(new Date(s.starts_at)) + "–" + sheetTime(new Date(s.ends_at)),
                  position: s.position ?? "",
                  colorHex: shiftColorHex(s.color),
                  draft: !s.published,
                })),
            ),
          }));
        weeks.push({
          rangeLabel: longDay(week[0]) + " – " + longDay(week[6]),
          days: week.map((d) => ({
            name: d.toLocaleDateString(tag ?? [], { weekday: "long" }),
            date: d.toLocaleDateString(tag ?? [], { month: "2-digit", day: "2-digit", year: "numeric" }),
          })),
          rows,
        });
      }

      const legend = sheetLegend(visible).map((l) => ({
        label: l.label,
        colorHex: shiftColorHex(l.color),
      }));
      await downloadScheduleGridPdf({ companyName, weeks, legend });
    } finally {
      setSavingPdf(false);
    }
  }

  async function downloadSchedule() {
    setSavingPdf(true);
    try {
      const { downloadSchedulePdf } = await import("@/lib/pdf");
      const nameOf = (id: string | null) =>
        id ? (members.find((m) => m.id === id)?.full_name ?? t("Unknown")) : t("Open shift");
      const pdfDays = days.map((d) => ({
        date: fmtDayLabel(d),
        shifts: shifts
          .filter((s) => new Date(s.starts_at).toDateString() === d.toDateString())
          .sort((a, b) => a.starts_at.localeCompare(b.starts_at))
          .map((s) => ({
            employee: nameOf(s.employee_id),
            time: `${fmtTime(new Date(s.starts_at))} – ${fmtTime(new Date(s.ends_at))}`,
            position: s.position || "—",
            colorHex: shiftColorHex(s.color),
            draft: !s.published,
          })),
      }));
      const hours = shifts.reduce(
        (sum, s) => sum + hoursBetween(new Date(s.starts_at), new Date(s.ends_at)),
        0,
      );
      await downloadSchedulePdf({
        companyName,
        rangeLabel,
        viewLabel: t(VIEW_LABEL[view]),
        days: pdfDays,
        totalShifts: shifts.length,
        totalHours: hours.toFixed(1),
      });
    } finally {
      setSavingPdf(false);
    }
  }

  const nav = (dir: 1 | -1) => {
    if (view === "day") return setAnchor(addDays(anchor, dir));
    if (view === "week") return setAnchor(addDays(anchor, dir * 7));
    if (view === "twoweek") return setAnchor(addDays(anchor, dir * 14));
    const m = new Date(anchor);
    m.setMonth(m.getMonth() + dir);
    return setAnchor(m);
  };

  const rangeLabel = (() => {
    if (view === "day") return fmtDayLabel(days[0]);
    if (view === "month") return anchor.toLocaleDateString(tag ?? [], { month: "long", year: "numeric" });
    return `${fmtDayLabel(days[0])} – ${fmtDayLabel(days[days.length - 1])}`;
  })();

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3 sm:flex sm:flex-wrap sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 className="truncate text-2xl font-semibold text-foreground">{t("Schedule builder")}</h2>
          <p className="text-sm text-muted-foreground">
            {canEdit
              ? t("Click any cell to add or edit a shift.")
              : allDepartments?.on
                ? t("Every department, read-only. Switch to My departments to make changes.")
                : t("Read-only view.")}{" "}
            {t("Changes are scoped to {name}.", { name: companyName })}
          </p>
        </div>
        {role === "company_admin" && (
          <button
            type="button"
            onClick={() => {
              void navigator.clipboard.writeText(companyId);
              setCopiedId(true);
              setTimeout(() => setCopiedId(false), 1500);
            }}
            className="inline-flex shrink-0 items-center gap-2 rounded-lg border border-border bg-card px-3 py-2 text-xs font-medium text-muted-foreground hover:bg-accent"
            title={t("Share this with new employees")}
          >
            <Copy className="h-3.5 w-3.5" />{" "}
            {copiedId ? t("Copied!") : `ID: ${companyId.slice(0, 8)}…`}
          </button>
        )}
      </div>

      {/* Two rows: where you are in the calendar, then what you can do to it.
          Both wrap. As one row the actions could not, so on anything narrower
          than a wide monitor they ran off the edge of the card and Publish —
          the one that matters — was the first to go. */}
      <div className="space-y-3 rounded-xl border border-border bg-card p-3 shadow-[var(--shadow-card)]">
        <div className="flex flex-wrap items-center gap-2">
          <LayoutSwitch layout={layout} onChange={onLayout} disabled={layoutSaving} />
          {/* Day, week or month is a question for the builder; the weekly grid
            is one week by definition. */}
          {layout !== "grid" && (
            <div className="inline-flex rounded-lg bg-secondary p-1">
              {(["day", "week", "twoweek", "month"] as ScheduleView[]).map((v) => (
                <button
                  key={v}
                  type="button"
                  onClick={() => setView(v)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${view === v ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {t(VIEW_LABEL[v])}
                </button>
              ))}
            </div>
          )}
          <div className="hidden h-6 w-px bg-border sm:block" />
          <Button variant="outline" size="sm" onClick={() => setAnchor(new Date())}>
            {t("Today")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => nav(-1)}>
            {t("← Prev")}
          </Button>
          <Button variant="ghost" size="sm" onClick={() => nav(1)}>
            {t("Next →")}
          </Button>
          <span className="ml-1 text-sm text-muted-foreground">{rangeLabel}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          {allDepartments && (
            <div className="inline-flex rounded-lg bg-secondary p-1" role="group">
              {[
                { on: false, label: t("My departments") },
                { on: true, label: t("All departments (read-only)") },
              ].map((o) => (
                <button
                  key={String(o.on)}
                  type="button"
                  aria-pressed={allDepartments.on === o.on}
                  onClick={() => {
                    sel.clear();
                    setCopied(null);
                    setEdit(null);
                    allDepartments.onChange(o.on);
                  }}
                  className={`inline-flex items-center rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${allDepartments.on === o.on ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {o.on && <Eye className="mr-1.5 h-3.5 w-3.5" />}
                  {o.label}
                </button>
              ))}
            </div>
          )}
          {teams.length > 0 && (
            <Button
              variant={groupByTeamOn ? "default" : "outline"}
              size="sm"
              onClick={toggleGroupByTeam}
              aria-pressed={groupByTeamOn}
              title={
                groupByTeamOn ? t("Show everyone in one list") : t("Divide the rows under each department")
              }
            >
              <Users className="mr-2 h-4 w-4" />
              {groupByTeamOn ? t("Departments on") : t("Group by department")}
            </Button>
          )}
          {canEdit && !sel.active && layout !== "grid" && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setCopied(null);
                sel.enable();
              }}
              title={t("Pick shifts or days to erase")}
            >
              <CheckSquare className="mr-2 h-4 w-4" />
              {t("Select")}
            </Button>
          )}
          {canEdit && (
            // The week the builder is on, whatever the view: on a day or a
            // month it is the week holding the date the arrows are pointing at.
            <CopyLastWeekButton companyId={companyId} weekStart={startOfWeek(anchor)} />
          )}
          {canEdit && (
            <ScheduleCopyPaste
              companyId={companyId}
              rangeStart={toDayString(days[0])}
              rangeLabel={rangeLabel}
              scope={view === "day" ? "day" : view === "month" ? "month" : "week"}
              shifts={shifts}
              members={members}
            />
          )}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="outline"
                size="sm"
                disabled={savingPdf || shifts.length === 0}
                title={t("Save a PDF to print or pin up")}
              >
                {savingPdf ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <Download className="mr-2 h-4 w-4" />
                )}
                {t("Download PDF")}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuLabel className="text-xs text-muted-foreground">
                {t("Print format")}
              </DropdownMenuLabel>
              <DropdownMenuItem
                disabled={!gridPrintable}
                onSelect={() => void downloadGrid()}
                className="flex-col items-start gap-0.5"
              >
                <span className="font-medium">{t("Weekly grid")}</span>
                <span className="text-xs text-muted-foreground">
                  {gridPrintable
                    ? t("The posted sheet: everyone by the week, one week a page.")
                    : t("Switch to Week or 2-Week to print the grid.")}
                </span>
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => void downloadSchedule()}
                className="flex-col items-start gap-0.5"
              >
                <span className="font-medium">{t("Day list")}</span>
                <span className="text-xs text-muted-foreground">
                  {t("Every shift in this view, day by day.")}
                </span>
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {canEdit && (
            <Button
              className="ml-auto"
              onClick={() => publishMutation.mutate()}
              disabled={draftCount === 0 || publishMutation.isPending}
            >
              {publishMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("Publish")} ({draftCount})
            </Button>
          )}
        </div>
      </div>

      {canEdit && layout !== "grid" && (
        <EraseSelectionBar
          selection={sel}
          shifts={shifts}
          scopeLabel={VIEW_SCOPE[view]}
        />
      )}

      {canEdit && layout !== "grid" && (
        <ShiftTemplatesBar
          companyId={companyId}
          activeTemplateId={copied?.template_id ?? null}
          onPick={startPaste}
        />
      )}

      {canEdit && copied && layout !== "grid" && (
        <div className="sticky top-16 z-[5] flex flex-wrap items-center gap-3 rounded-xl border border-primary/40 bg-primary-soft px-4 py-3 shadow-[var(--shadow-card)]">
          <ClipboardPaste className="h-4 w-4 shrink-0 text-primary" />
          <div className="min-w-0 flex-1 text-sm">
            <p className="font-semibold text-foreground">
              {copied.template_id
                ? t("Pasting {time}", { time: copied.label })
                : t("Copied {time}", { time: copied.label })}
            </p>
            <p className="text-xs text-muted-foreground">
              {view === "month"
                ? t("Switch to Day, Week or 2-Week to paste it onto someone's day.")
                : t("Tap any empty day for anyone on the team to paste it there. Days off are skipped.")}
            </p>
            {pasteError && <p className="mt-1 text-xs text-destructive">{pasteError}</p>}
          </div>
          {pasteMutation.isPending && <Loader2 className="h-4 w-4 animate-spin text-primary" />}
          <Button size="sm" onClick={() => setApplyOpen(true)}>
            <Users className="mr-2 h-4 w-4" /> {t("Several people…")}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setCopied(null)}>
            <X className="mr-2 h-4 w-4" /> {t("Done")}
          </Button>
        </div>
      )}

      <ApplyToManyDialog
        open={applyOpen}
        onClose={() => setApplyOpen(false)}
        source={copied}
        companyId={companyId}
        members={members}
        days={days}
        hasShift={hasShiftOn}
        isOff={isOffOn}
      />

      {/* The weekly grid is a reading surface, not an editing one: the builder's
          cells are where shifts are added and changed. Drafts are on it and
          marked, because a manager needs to see the week they are about to
          publish, not only the one already out. */}
      {layout === "grid" && (
        <div className="space-y-2">
          <ScheduleGrid
            days={days}
            shifts={shifts.filter(
              (s) => !s.employee_id || members.some((m) => m.id === s.employee_id),
            )}
            nameOf={(id) => members.find((m) => m.id === id)?.full_name || t("Unnamed")}
            companyName={companyName}
            rangeLabel={rangeLabel}
            eyebrow={
              days[0].toDateString() === startOfWeek(new Date()).toDateString()
                ? "This week"
                : "Week of"
            }
            showDrafts
            people={members.map((m) => m.id)}
            groups={groups?.map((g) => ({
              id: g.id,
              name: g.name,
              memberIds: g.members.map((m) => m.id),
            }))}
            timeOff={props.timeOff.filter((o) => members.some((m) => m.id === o.employee_id))}
            emptyText={t("Nobody is scheduled this week yet.")}
          />
          <p className="text-xs text-muted-foreground">
            {t("Read-only. Switch to Classic to add or change shifts.")}
          </p>
        </div>
      )}

      {layout !== "grid" && view === "day" && (
        <DayView {...props} groups={groups} onEdit={setEdit} paste={paste} />
      )}
      {layout !== "grid" && view === "week" && (
        <GridView
          {...props}
          groups={groups}
          onEdit={setEdit}
          dayCount={7}
          selection={canEdit ? sel : undefined}
          paste={paste}
        />
      )}
      {layout !== "grid" && view === "twoweek" && (
        <GridView
          {...props}
          groups={groups}
          onEdit={setEdit}
          dayCount={14}
          selection={canEdit ? sel : undefined}
          paste={paste}
        />
      )}
      {layout !== "grid" && view === "month" && <MonthView {...props} onEdit={setEdit} />}

      <ShiftEditor
        target={edit}
        companyId={companyId}
        memberShifts={(edit && shifts.filter((s) => s.employee_id === edit.memberId)) || []}
        member={edit ? members.find((m) => m.id === edit.memberId) : undefined}
        timeOff={props.timeOff}
        role={role}
        onClose={() => setEdit(null)}
        onCopy={startCopy}
      />
    </div>
  );
}

/* ----------------------------- Grid view (week / 2-week) ----------------------------- */

function GridView({
  members,
  groups,
  shifts,
  timeOff,
  days,
  canEdit,
  isLoading,
  onEdit,
  dayCount,
  selection,
  paste,
}: BuilderProps & {
  groups: TeamGroup[] | null;
  onEdit: (t: EditTarget) => void;
  dayCount: 7 | 14;
  selection?: ScheduleSelection;
  paste?: PasteMode;
}) {
  // Picking is a mode the Select button turns on; outside it a tap edits.
  const picking = !!selection?.active;
  const t = useT("schedule");
  const tag = useLocaleTag();
  const grid = useMemo(() => {
    const m = new Map<string, (ShiftRow | null)[]>();
    for (const member of members) m.set(member.id, new Array(dayCount).fill(null));
    for (const s of shifts) {
      const start = new Date(s.starts_at);
      const idx = Math.floor((start.getTime() - days[0].getTime()) / 86400000);
      if (idx < 0 || idx >= dayCount) continue;
      // Open shifts have no employee_id, so they belong to no row in this grid.
      const row = s.employee_id ? m.get(s.employee_id) : undefined;
      if (!row) continue;
      row[idx] = s;
    }
    return m;
  }, [members, shifts, days, dayCount]);

  const memberCol = dayCount === 14 ? 160 : 180;
  const minW = dayCount === 14 ? 1200 : 780;
  const dayMin = dayCount === 14 ? 70 : 90;

  return (
    <div className="overflow-x-auto rounded-xl border border-border bg-card shadow-[var(--shadow-card)]">
      <div style={{ minWidth: `${minW}px` }}>
        <div
          className="grid border-b border-border bg-secondary/40"
          style={{
            gridTemplateColumns: `${memberCol}px repeat(${dayCount}, minmax(${dayMin}px, 1fr))`,
          }}
        >
          <div className="px-3 py-3 text-sm font-semibold text-foreground">
            {groups
              ? `${groups.length === 1 ? t("1 department") : t("{n} departments", { n: groups.length })} · ${members.length}`
              : t("Team ({n})", { n: members.length })}
          </div>
          {days.map((d, i) => {
            const today = new Date().toDateString() === d.toDateString();
            const weekDivider = dayCount === 14 && i === 7;
            const dayKey = toDayString(d);
            const picked = selection?.days.has(dayKey) ?? false;
            return (
              <button
                type="button"
                key={d.toISOString()}
                disabled={!picking}
                onClick={() => selection?.toggleDay(dayKey)}
                title={picking ? t("Click to pick this whole day") : undefined}
                className={`px-1 py-3 text-center text-[11px] font-semibold ${today ? "text-primary" : "text-foreground"} ${weekDivider ? "border-l-2 border-primary/30" : ""} ${picked ? "bg-primary/20 ring-1 ring-inset ring-primary" : ""}`}
              >
                <div className="uppercase tracking-wide text-muted-foreground">
                  {d.toLocaleDateString(tag ?? [], { weekday: "short" })}
                </div>
                <div
                  className={
                    today
                      ? "mt-0.5 inline-block rounded-full border border-primary px-1.5"
                      : "mt-0.5"
                  }
                >
                  {d.getDate()}
                </div>
              </button>
            );
          })}
        </div>

        {isLoading ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">{t("Loading schedule…")}</p>
        ) : members.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted-foreground">
            {t("No team members yet.")}
          </p>
        ) : (
          (groups ?? [{ id: NO_TEAM, name: "", members }]).map((group) => (
            <div key={group.id}>
              {groups && (
                <div className="flex items-center justify-between gap-2 border-t border-border bg-secondary/60 px-3 py-1.5">
                  <span className="text-xs font-semibold uppercase tracking-wide text-foreground">
                    {group.name}
                  </span>
                  <span className="text-[11px] text-muted-foreground">{group.members.length}</span>
                </div>
              )}
              {group.members.map((m) => {
                const row = grid.get(m.id) ?? new Array(dayCount).fill(null);
                return (
                  <div
                    key={m.id}
                    className="grid border-t border-border"
                    style={{
                      gridTemplateColumns: `${memberCol}px repeat(${dayCount}, minmax(${dayMin}px, 1fr))`,
                    }}
                  >
                    <div className="flex items-center gap-2 px-3 py-3">
                      <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary">
                        {m.full_name
                          .split(" ")
                          .map((p) => p[0])
                          .join("")
                          .slice(0, 2)
                          .toUpperCase() || "?"}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-medium text-foreground">
                          {m.full_name || t("(unnamed)")}
                        </p>
                        {m.position && (
                          <p className="truncate text-xs text-muted-foreground">{m.position}</p>
                        )}
                      </div>
                    </div>
                    {row.map((s, i) => {
                      const weekDivider = dayCount === 14 && i === 7;
                      const pickedShift = !!s && (selection?.shifts.has(s.id) ?? false);
                      const pickedDay = selection?.days.has(toDayString(days[i])) ?? false;
                      const marked = pickedShift || (pickedDay && !!s);
                      const off = timeOffOn(timeOff, m.id, days[i]);
                      return (
                        <button
                          key={i}
                          type="button"
                          disabled={
                            !canEdit ||
                            (picking && !s) ||
                            // A paste never lands on someone's approved day off.
                            (!!paste && !s && (paste.pending || !!off))
                          }
                          onClick={() => {
                            if (!canEdit) return;
                            // In Select mode a tap adds or removes the shift.
                            if (picking) {
                              if (s) selection?.toggleShift(s.id);
                              return;
                            }
                            // With a shift copied, an empty day takes the paste.
                            if (paste && !s) {
                              if (!off) paste.onPaste(m.id, days[i]);
                              return;
                            }
                            onEdit({
                              memberId: m.id,
                              memberName: m.full_name || t("(unnamed)"),
                              day: days[i],
                              shift: s,
                            });
                          }}
                          title={
                            s
                              ? picking
                                ? t("Click to pick this shift")
                                : t("Click to edit this shift")
                              : paste && !off
                                ? t("Paste the copied shift here")
                                : off
                                ? t("{name} is off ({kind}) this day", {
                                    name: m.full_name || t("This employee"),
                                    kind: timeOffLabel(off).toLowerCase(),
                                  })
                                : t("Click to add a shift")
                          }
                          className={`group relative border-l border-border p-1 text-left transition-colors enabled:hover:bg-primary-soft/40 disabled:cursor-default ${weekDivider ? "border-l-2 border-primary/30" : ""} ${marked ? "bg-primary/15 ring-1 ring-inset ring-primary" : ""}`}
                        >
                          {s ? (
                            <div
                              className={`rounded-md px-1.5 py-1 text-[10px] leading-tight ${shiftColorClass(s.color)}`}
                            >
                              <p className="font-semibold">
                                {fmtTime(new Date(s.starts_at))}–{fmtTime(new Date(s.ends_at))}
                              </p>
                              {s.position && <p className="truncate opacity-90">{s.position}</p>}
                              {!s.published && <p className="opacity-90">{t("draft")}</p>}
                              {off && <p className="font-semibold">⚠ {timeOffLabel(off)}</p>}
                            </div>
                          ) : off ? (
                            <TimeOffChip off={off} />
                          ) : paste && !picking ? (
                            // Shown without hovering, since phones have no hover.
                            <div className="grid h-full min-h-10 place-items-center rounded-md border border-dashed border-primary/50 text-primary">
                              <ClipboardPaste className="h-4 w-4" />
                            </div>
                          ) : canEdit ? (
                            <div className="grid h-full min-h-10 place-items-center rounded-md border border-dashed border-transparent text-muted-foreground opacity-0 transition-opacity group-hover:border-primary/40 group-hover:opacity-100">
                              <Plus className="h-4 w-4" />
                            </div>
                          ) : null}
                        </button>
                      );
                    })}
                  </div>
                );
              })}
            </div>
          ))
        )}
      </div>
    </div>
  );
}

/** The mark an approved day off leaves in a person's cell. */
function TimeOffChip({ off }: { off: TimeOffRow }) {
  return (
    <div className="flex min-h-10 items-center justify-center gap-1 rounded-md border border-dashed border-warning/60 bg-warning/15 px-1.5 py-1 text-[10px] font-semibold leading-tight text-warning-foreground">
      <Plane className="h-3 w-3 shrink-0" />
      <span className="truncate">{timeOffLabel(off)}</span>
    </div>
  );
}

/* ----------------------------- Day view ----------------------------- */

function DayView({
  members,
  groups,
  shifts,
  timeOff,
  days,
  canEdit,
  isLoading,
  onEdit,
  paste,
}: BuilderProps & {
  groups: TeamGroup[] | null;
  onEdit: (t: EditTarget) => void;
  paste?: PasteMode;
}) {
  const t = useT("schedule");
  const day = days[0];
  if (isLoading)
    return (
      <p className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground shadow-[var(--shadow-card)]">
        {t("Loading…")}
      </p>
    );
  if (members.length === 0)
    return (
      <p className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground shadow-[var(--shadow-card)]">
        {t("No team members yet.")}
      </p>
    );
  return (
    <div className="rounded-xl border border-border bg-card shadow-[var(--shadow-card)]">
      <div className="border-b border-border px-5 py-4">
        <h3 className="text-base font-semibold text-foreground">{fmtDayLabel(day)}</h3>
        <p className="text-xs text-muted-foreground">
          {shifts.length === 1
            ? t("1 shift scheduled")
            : t("{n} shifts scheduled", { n: shifts.length })}
        </p>
      </div>
      <ul className="divide-y divide-border">
        {(groups ?? [{ id: NO_TEAM, name: "", members }]).flatMap((group) => [
          ...(groups
            ? [
                <li
                  key={`head-${group.id}`}
                  className="flex items-center justify-between gap-2 bg-secondary/60 px-4 py-1.5"
                >
                  <span className="text-xs font-semibold uppercase tracking-wide text-foreground">
                    {group.name}
                  </span>
                  <span className="text-[11px] text-muted-foreground">{group.members.length}</span>
                </li>,
              ]
            : []),
          ...group.members.map((m) => {
            const mine = shifts.filter((s) => s.employee_id === m.id);
            const off = timeOffOn(timeOff, m.id, day);
            return (
              <li
                key={m.id}
                className="flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-primary-soft text-xs font-semibold text-primary">
                    {m.full_name
                      .split(" ")
                      .map((p) => p[0])
                      .join("")
                      .slice(0, 2)
                      .toUpperCase() || "?"}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-foreground">
                      {m.full_name || t("(unnamed)")}
                    </p>
                    {m.position && (
                      <p className="truncate text-xs text-muted-foreground">{m.position}</p>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {off && (
                    <span className="inline-flex items-center gap-1 rounded-md border border-dashed border-warning/60 bg-warning/15 px-2.5 py-1.5 text-xs font-semibold text-warning-foreground">
                      <Plane className="h-3.5 w-3.5" /> {timeOffLabel(off)}
                    </span>
                  )}
                  {mine.length === 0 ? (
                    off ? null : canEdit && paste ? (
                      <button
                        type="button"
                        disabled={paste.pending}
                        onClick={() => paste.onPaste(m.id, day)}
                        className="inline-flex items-center gap-1 rounded-md border border-dashed border-primary/50 px-3 py-1.5 text-xs font-medium text-primary hover:bg-primary-soft disabled:opacity-50"
                      >
                        <ClipboardPaste className="h-3.5 w-3.5" /> {t("Paste here")}
                      </button>
                    ) : canEdit ? (
                      <button
                        type="button"
                        onClick={() =>
                          onEdit({
                            memberId: m.id,
                            memberName: m.full_name || t("(unnamed)"),
                            day,
                            shift: null,
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-md border border-dashed border-border px-3 py-1.5 text-xs text-muted-foreground hover:border-primary/50 hover:text-foreground"
                      >
                        <Plus className="h-3.5 w-3.5" /> {t("Add shift")}
                      </button>
                    ) : (
                      <span className="text-xs text-muted-foreground">{t("Off")}</span>
                    )
                  ) : (
                    mine.map((s) => (
                      <button
                        key={s.id}
                        type="button"
                        disabled={!canEdit}
                        onClick={() =>
                          canEdit &&
                          onEdit({
                            memberId: m.id,
                            memberName: m.full_name || t("(unnamed)"),
                            day,
                            shift: s,
                          })
                        }
                        className={`rounded-md px-2.5 py-1.5 text-xs font-medium ${shiftColorClass(s.color)} ${!s.published ? "ring-1 ring-warning" : ""}`}
                      >
                        {fmtTime(new Date(s.starts_at))} – {fmtTime(new Date(s.ends_at))}
                        {s.position ? ` · ${s.position}` : ""}
                        {!s.published ? ` · ${t("draft")}` : ""}
                      </button>
                    ))
                  )}
                </div>
              </li>
            );
          }),
        ])}
      </ul>
    </div>
  );
}

/* ----------------------------- Month view ----------------------------- */

function MonthView({
  shifts,
  timeOff,
  anchor,
  canEdit,
  isLoading,
  onEdit,
  members,
}: BuilderProps & { onEdit: (t: EditTarget) => void }) {
  const t = useT("schedule");
  const monthStart = startOfMonth(anchor);
  const monthEnd = endOfMonth(anchor);
  const leading = (monthStart.getDay() + 6) % 7;
  const trailing = (7 - ((monthEnd.getDay() + 6) % 7)) % 7;
  const calStart = addDays(monthStart, -leading);
  const monthLen = Math.round((monthEnd.getTime() - monthStart.getTime()) / 86400000);
  const totalDays = leading + monthLen + trailing;
  const cells: Date[] = [];
  for (let i = 0; i < totalDays; i++) cells.push(addDays(calStart, i));

  const counts = new Map<string, number>();
  for (const s of shifts) {
    const k = new Date(s.starts_at).toDateString();
    counts.set(k, (counts.get(k) ?? 0) + 1);
  }

  if (isLoading)
    return (
      <p className="rounded-xl border border-border bg-card p-8 text-center text-sm text-muted-foreground shadow-[var(--shadow-card)]">
        {t("Loading…")}
      </p>
    );

  const today = new Date().toDateString();

  return (
    <div className="rounded-xl border border-border bg-card shadow-[var(--shadow-card)]">
      <div className="grid grid-cols-7 border-b border-border bg-secondary/40 text-center text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
        {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => (
          <div key={d} className="px-1 py-2">
            {t(d)}
          </div>
        ))}
      </div>
      <div className="grid grid-cols-7">
        {cells.map((d, i) => {
          const isCurMonth = d.getMonth() === monthStart.getMonth();
          const k = d.toDateString();
          const count = counts.get(k) ?? 0;
          const isToday = today === k;
          const away = members.filter((m) => timeOffOn(timeOff, m.id, d));
          return (
            <button
              key={i}
              type="button"
              disabled={!canEdit || members.length === 0}
              onClick={() => {
                if (!canEdit || members.length === 0) return;
                const m = members[0];
                onEdit({
                  memberId: m.id,
                  memberName: m.full_name || t("(unnamed)"),
                  day: d,
                  shift: null,
                });
              }}
              className={`relative min-h-[80px] border-b border-l border-border p-1.5 text-left text-xs transition-colors enabled:hover:bg-primary-soft/30 disabled:cursor-default ${!isCurMonth ? "bg-secondary/20 text-muted-foreground" : "text-foreground"} ${i % 7 === 0 ? "border-l-0" : ""}`}
            >
              <span
                className={`inline-flex h-6 w-6 items-center justify-center rounded-full text-[11px] font-semibold ${isToday ? "bg-primary text-primary-foreground" : ""}`}
              >
                {d.getDate()}
              </span>
              {count > 0 && (
                <span className="mt-1 block truncate rounded-md bg-primary-soft px-1.5 py-0.5 text-[10px] font-medium text-primary">
                  {count === 1 ? t("1 shift") : t("{n} shifts", { n: count })}
                </span>
              )}
              {away.length > 0 && (
                <span
                  className="mt-1 flex items-center gap-1 truncate rounded-md bg-warning/15 px-1.5 py-0.5 text-[10px] font-medium text-warning-foreground"
                  title={t("Off: {names}", {
                    names: away.map((m) => m.full_name || t("(unnamed)")).join(", "),
                  })}
                >
                  <Plane className="h-3 w-3 shrink-0" />
                  <span className="truncate">
                    {away.length === 1
                      ? shortName(away[0].full_name || t("(unnamed)"))
                      : t("{n} off", { n: away.length })}
                  </span>
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ----------------------------- Shift editor + conflict detection ----------------------------- */

function ShiftEditor({
  target,
  companyId,
  memberShifts,
  member,
  timeOff,
  role,
  onClose,
  onCopy,
}: {
  target: EditTarget | null;
  companyId: string;
  memberShifts: ShiftRow[];
  member: MemberRow | undefined;
  timeOff: TimeOffRow[];
  role: AppRole;
  onClose: () => void;
  onCopy: (s: ShiftRow) => void;
}) {
  // "Mark time off" swaps the shift form for the time-off one, in the same window.
  const [markingOff, setMarkingOff] = useState(false);
  useEffect(() => setMarkingOff(false), [target]);
  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {target && markingOff && (
          <MarkTimeOffForm
            memberId={target.memberId}
            memberName={target.memberName}
            day={target.day}
            existing={timeOffOn(timeOff, target.memberId, target.day)}
            isAdmin={role === "company_admin"}
            onBack={() => setMarkingOff(false)}
            onDone={onClose}
          />
        )}
        {target && !markingOff && (
          <ShiftEditorForm
            onMarkOff={() => setMarkingOff(true)}
            key={`${target.memberId}-${target.day.toISOString()}`}
            target={target}
            companyId={companyId}
            memberShifts={memberShifts}
            member={member}
            timeOff={timeOff}
            role={role}
            onClose={onClose}
            onCopy={onCopy}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ShiftEditorForm({
  onMarkOff,
  target,
  companyId,
  memberShifts,
  member,
  timeOff,
  role,
  onClose,
  onCopy,
}: {
  onMarkOff: () => void;
  target: EditTarget;
  companyId: string;
  memberShifts: ShiftRow[];
  member: MemberRow | undefined;
  timeOff: TimeOffRow[];
  role: AppRole;
  onClose: () => void;
  onCopy: (s: ShiftRow) => void;
}) {
  const t = useT("schedule");
  const qc = useQueryClient();
  const initialStart = target.shift
    ? new Date(target.shift.starts_at)
    : (() => {
        const d = new Date(target.day);
        d.setHours(9, 0, 0, 0);
        return d;
      })();
  const initialEnd = target.shift
    ? new Date(target.shift.ends_at)
    : (() => {
        const d = new Date(target.day);
        d.setHours(17, 0, 0, 0);
        return d;
      })();

  const [startStr, setStartStr] = useState(toLocalInput(initialStart));
  const [endStr, setEndStr] = useState(toLocalInput(initialEnd));
  // Most shifts are thought of as "9am for 4 hours", not "9am to 1pm". The
  // three fields stay in step: set a length and the end follows, set an end and
  // the length follows. Kept as a string so a half-typed "7." isn't clobbered.
  const [hoursStr, setHoursStr] = useState(() =>
    fmtHoursValue(hoursBetween(initialStart, initialEnd)),
  );

  /** Move the end to match a start and a length, when both make sense. */
  function applyLength(nextStart: string, nextHours: string) {
    const from = new Date(nextStart);
    const length = Number(nextHours);
    if (Number.isNaN(from.getTime()) || !Number.isFinite(length) || length <= 0) return;
    setEndStr(toLocalInput(new Date(from.getTime() + length * 3_600_000)));
  }

  function onStartChange(value: string) {
    setStartStr(value);
    applyLength(value, hoursStr);
  }

  function onHoursChange(value: string) {
    setHoursStr(value);
    applyLength(startStr, value);
  }

  function onEndChange(value: string) {
    setEndStr(value);
    const from = new Date(startStr);
    const to = new Date(value);
    if (!Number.isNaN(from.getTime()) && !Number.isNaN(to.getTime()) && to > from) {
      setHoursStr(fmtHoursValue(hoursBetween(from, to)));
    }
  }
  // "Apply to": one trip through the dialog can put the same shift on several
  // days of that week. Only when adding - repeating an edit across the week
  // would mean guessing which other shifts were meant to change.
  const clickedWeekday = (target.day.getDay() + 6) % 7;
  const [applyDays, setApplyDays] = useState<number[]>([clickedWeekday]);
  const repeating = !target.shift;
  // Offsets from the clicked day, ascending, so the clicked day stays first.
  const dayOffsets = repeating
    ? [...applyDays].sort((a, b) => a - b).map((w) => w - clickedWeekday)
    : [0];

  // The position is the employee's own, never picked here: the database
  // gives every shift the position on the person's membership
  // (shift_takes_employee_position). Someone without one keeps what the shift had.
  const position = member?.position || target.shift?.position || "";
  const positionId = member?.position_id || target.shift?.position_id || "";
  const [color, setColor] = useState<string>(target.shift?.color ?? SHIFT_COLORS[0].key);
  const [serverError, setServerError] = useState<string | null>(null);


  // Only the time range is validated locally, for instant feedback. Everything
  // else — double-booking, approved time off, stated availability, position
  // qualification, weekly-hour cap and overtime — comes from
  // check_shift_conflicts, so the warnings shown here are the same rules the
  // database applies rather than a second copy that can drift.
  const start = new Date(startStr);
  const end = new Date(endStr);
  const rangeValid = !Number.isNaN(start.getTime()) && !Number.isNaN(end.getTime()) && end > start;

  const conflictsQ = useQuery({
    queryKey: [
      "shift-conflicts",
      target.memberId,
      startStr,
      endStr,
      positionId,
      target.shift?.id ?? null,
      dayOffsets.join(","),
    ],
    enabled: rangeValid,
    queryFn: async () => {
      // Every day this save would write gets the same check the single-day
      // save has always had, so picking a second day cannot slip an unchecked
      // shift past availability, time off or the weekly hour cap.
      const found: { code: string; severity: string; message: string; day: string | null }[] = [];
      for (const off of dayOffsets) {
        const from = addCalendarDays(start, off);
        const to = addCalendarDays(end, off);
        const { data, error } = await supabase.rpc("check_shift_conflicts", {
          _employee_id: target.memberId,
          _starts_at: from.toISOString(),
          _ends_at: to.toISOString(),
          ...(positionId ? { _position_id: positionId } : {}),
          ...(target.shift?.id ? { _shift_id: target.shift.id } : {}),
        });
        if (error) throw error;
        for (const c of (data ?? []) as { code: string; severity: string; message: string }[]) {
          found.push({ ...c, day: dayOffsets.length > 1 ? fmtDayLabel(from) : null });
        }
      }
      return found;
    },
  });

  const conflicts = rangeValid
    ? (conflictsQ.data ?? [])
    : [
        {
          code: "range",
          severity: "error",
          message: t("End time must be after start time."),
          day: null,
        },
      ];

  // An admin may override any finding; only an unusable time range blocks saving.
  const blocking = !rangeValid;
  const errorCount = conflicts.filter((c) => c.severity === "error").length;

  const saveMutation = useMutation({
    mutationFn: async () => {
      const base = {
        company_id: companyId,
        employee_id: target.memberId,
        position,
        position_id: positionId || null,
        color,
      };
      if (target.shift) {
        const { error } = await supabase
          .from("shifts")
          .update({
            ...base,
            starts_at: start.toISOString(),
            ends_at: end.toISOString(),
          })
          .eq("id", target.shift.id);
        if (error) throw error;
        return;
      }
      // One row per chosen weekday, all inside the clicked day's week.
      const rows = dayOffsets.map((off) => ({
        ...base,
        starts_at: addCalendarDays(start, off).toISOString(),
        ends_at: addCalendarDays(end, off).toISOString(),
        published: false,
      }));
      const { error } = await supabase.from("shifts").insert(rows);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["shifts"] });
      onClose();
    },
    onError: (e: unknown) => setServerError(errorMessage(e)),
  });

  const deleteMutation = useMutation({
    mutationFn: async () => {
      if (!target.shift) return;
      const { error } = await supabase.from("shifts").delete().eq("id", target.shift.id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["shifts"] });
      onClose();
    },
    onError: (e: unknown) => setServerError(errorMessage(e)),
  });

  return (
    <>
      <DialogHeader>
        <DialogTitle>{target.shift ? t("Edit shift") : t("Add shift")}</DialogTitle>
        <DialogDescription>
          {target.memberName}
          {position ? ` · ${position}` : ""} · {fmtDayLabel(target.day)}
        </DialogDescription>
      </DialogHeader>
      <div className="space-y-4 py-2">
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="start">{t("Starts")}</Label>
            <Input
              id="start"
              type="datetime-local"
              value={startStr}
              onChange={(e) => onStartChange(e.target.value)}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="hours">{t("Length (hours)")}</Label>
            <Input
              id="hours"
              type="number"
              min={0.25}
              max={24}
              step={0.25}
              value={hoursStr}
              onChange={(e) => onHoursChange(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="end">{t("Ends")}</Label>
          <Input
            id="end"
            type="datetime-local"
            value={endStr}
            onChange={(e) => onEndChange(e.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            {t("Filled in from the start and length — change it directly and the length updates instead.")}
          </p>
        </div>
        <div className="space-y-1.5">
          <Label>{t("Color")}</Label>
          <div className="grid grid-cols-4 gap-2">
            {SHIFT_COLORS.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => setColor(c.key)}
                aria-pressed={color === c.key}
                title={t(c.label)}
                className={`rounded-md px-2 py-2 text-xs font-medium ${c.chip} ${color === c.key ? "ring-2 ring-ring ring-offset-2" : "opacity-60 hover:opacity-100"}`}
              >
                {t(c.label)}
              </button>
            ))}
          </div>
        </div>

        {repeating && (
          <div className="space-y-1.5">
            <Label>{t("Apply to")}</Label>
            <div className="flex flex-wrap gap-2">
              {WEEKDAYS.map((label, w) => {
                const on = applyDays.includes(w);
                const isClicked = w === clickedWeekday;
                // The day that was clicked is what this dialog is for, so it
                // cannot be switched off - cancel instead.
                return (
                  <button
                    key={label}
                    type="button"
                    aria-pressed={on}
                    disabled={isClicked}
                    title={isClicked ? t("{day} — the day you clicked", { day: t(label) }) : t(label)}
                    onClick={() =>
                      setApplyDays((d) => (d.includes(w) ? d.filter((x) => x !== w) : [...d, w]))
                    }
                    className={`h-11 w-11 rounded-full border text-xs font-medium transition-colors ${
                      on
                        ? "border-primary bg-primary text-primary-foreground"
                        : "border-border text-muted-foreground hover:border-primary/50 hover:text-foreground"
                    } ${isClicked ? "cursor-default" : ""}`}
                  >
                    {t(label)}
                  </button>
                );
              })}
            </div>
            <p className="text-xs text-muted-foreground">
              {dayOffsets.length === 1
                ? t("Just {day}.", { day: fmtDayLabel(target.day) })
                : t("Adds {n} shifts, in the week of {day}.", {
                    n: dayOffsets.length,
                    day: fmtDayLabel(startOfWeek(target.day)),
                  })}
            </p>
          </div>
        )}

        {conflictsQ.isFetching && rangeValid && (
          <p className="flex items-center gap-2 text-xs text-muted-foreground">
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            {t("Checking availability, time off and hours…")}
          </p>
        )}

        {conflicts.length > 0 && (
          <div
            className={`rounded-lg border p-3 ${errorCount > 0 ? "border-destructive/40 bg-destructive/10" : "border-warning/40 bg-warning/15"}`}
            role="alert"
          >
            <div
              className={`flex items-center gap-2 text-sm font-medium ${errorCount > 0 ? "text-destructive" : "text-warning-foreground"}`}
            >
              <AlertTriangle className="h-4 w-4" />
              {conflicts.length === 1
                ? t("1 issue found")
                : t("{n} issues found", { n: conflicts.length })}
              {errorCount > 0 &&
                conflicts.length > errorCount &&
                ` (${t("{n} blocking", { n: errorCount })})`}
            </div>
            <ul className="mt-1.5 space-y-1 text-xs">
              {conflicts.map((c) => (
                <li key={`${c.day ?? ""}-${c.code}`} className="flex gap-2">
                  <span
                    className={`mt-px shrink-0 rounded px-1 text-[10px] font-semibold uppercase ${c.severity === "error" ? "bg-destructive/20 text-destructive" : "bg-warning/30 text-warning-foreground"}`}
                  >
                    {t(c.severity)}
                  </span>
                  <span
                    className={
                      errorCount > 0 ? "text-destructive/90" : "text-warning-foreground/90"
                    }
                  >
                    {c.day && <span className="font-medium">{c.day}: </span>}
                    {c.message}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        )}
        {serverError && (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {serverError}
          </p>
        )}
        <Button type="button" variant="outline" className="w-full" onClick={onMarkOff}>
          <Plane className="h-4 w-4" /> {t("Mark time off — vacation, family leave, training…")}
        </Button>
      </div>
      <DialogFooter className="flex-row justify-between sm:justify-between">
        <div className="flex gap-1">
          {target.shift && (
            <Button
              type="button"
              variant="ghost"
              className="text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => deleteMutation.mutate()}
              disabled={deleteMutation.isPending}
            >
              <Trash2 className="h-4 w-4" /> {t("Delete")}
            </Button>
          )}
          {target.shift && (
            <Button
              type="button"
              variant="ghost"
              onClick={() => target.shift && onCopy(target.shift)}
              title={t("Copy this shift, then tap any empty day to paste it")}
            >
              <Copy className="h-4 w-4" /> {t("Copy")}
            </Button>
          )}
        </div>
        <div className="flex gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t("Cancel")}
          </Button>
          <Button
            type="button"
            disabled={blocking || saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            {saveMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            {conflicts.length > 0 && !blocking ? t("Save anyway") : t("Save")}
          </Button>
        </div>
      </DialogFooter>
    </>
  );
}

// Suppress unused-import warning for useEffect (kept for future enhancements).
void useEffect;
