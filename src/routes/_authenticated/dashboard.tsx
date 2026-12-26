import { createFileRoute, Link } from "@tanstack/react-router";
import { compareByLastName } from "@/lib/names";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useMemberRules } from "@/lib/team-rules";
import { useStaffVisibility } from "@/lib/staff-visibility";
import { useManagedScope } from "@/lib/supervisor-scope";
import { PAID_BREAK_MINUTES, readBreak, roundPunches } from "@/lib/timecard-totals";
import { toDayString } from "@/lib/day-string";
import { keepTodaysPunches } from "@/lib/today-punches";
import { latenessByPunch } from "@/lib/lateness";
import { breakAlertsFor, type BreakAlert, type ReminderDismissal, type ReminderKind } from "@/lib/break-reminders";
import {
  fetchDepartmentHints,
  fetchDepartments,
  groupByDepartment,
  placeInDepartments,
} from "@/lib/department-groups";
import { Button } from "@/components/ui/button";
import { localeTag, translate, useLocaleTag, useT } from "@/lib/i18n";
import { Clock, Coffee, LogOut, Users, RefreshCw, CalendarDays, FileClock, AlertTriangle, X, Building2 } from "lucide-react";

export const Route = createFileRoute("/_authenticated/dashboard")({
  component: DashboardPage,
});

type Punch = {
  id: string;
  user_id: string;
  kind: "in" | "out" | "break_start" | "break_end";
  at: string;
  break_minutes: number | null;
};

type Member = {
  id: string;
  full_name: string | null;
  position: string | null;
  position_id: string | null;
  department_id: string | null;
};

/** Whether the admin roster is divided under department headings; per browser. */
const DASHBOARD_GROUP_KEY = "ps-dashboard-group-by-department";

/** A shift someone is due on today — what the roster means by "coming in". */
type ScheduledShift = {
  id: string;
  employee_id: string | null;
  starts_at: string;
  ends_at: string;
  published: boolean;
};

/**
 * `due` is someone scheduled today whose shift has not started yet. Without it
 * everybody not yet in read as a no-show from midnight on, and a roster that
 * says eight people failed to turn up at nine in the morning — when six of them
 * start at seven tonight — is a roster nobody can act on.
 */
type Status = "working" | "on_break" | "clocked_out" | "no_show" | "due";

/** What an employee is allowed to see about a colleague: a state, nothing more. */
type PresenceRow = { user_id: string; full_name: string; job_title: string | null; status: string };

function fmtTime(s: string) {
  return new Date(s).toLocaleTimeString(localeTag(), { hour: "2-digit", minute: "2-digit" });
}
/** "Shift started 9:00" once the start has passed, "Shift starts 9:00" before it. */
function shiftStartLabel(startsAt: string, now: number) {
  const started = new Date(startsAt).getTime() <= now;
  return translate(started ? "Shift started {time}" : "Shift starts {time}", { time: fmtTime(startsAt) });
}
function fmtHours(ms: number) {
  if (ms <= 0) return "0h 00m";
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  return `${h}h ${String(m).padStart(2, "0")}m`;
}
/** The seconds hand for a clock that is still running: "22s". */
function fmtSeconds(ms: number) {
  return `${String(Math.floor(Math.max(0, ms) / 1000) % 60).padStart(2, "0")}s`;
}
/** mm:ss, or h:mm:ss past the hour — the same countdown the time clock shows. */
function fmtCountdown(ms: number) {
  const total = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => String(n).padStart(2, "0");
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`;
}

/** How far back to look for a shift that is still running from yesterday. */
const OVERNIGHT_LOOKBACK_MS = 24 * 3_600_000;

/**
 * How often a manager's roster re-reads itself while it is on screen. Realtime
 * normally gets there first; this catches what it misses: a computer that
 * slept, a dropped connection, or an account whose default company is another
 * one (realtime checks access against that, not against this tab's company).
 */
const LIVE_REFRESH_MS = 20_000;
/** Shifts and dismissals change far less often than punches. */
const SLOW_REFRESH_MS = 60_000;

function startOfDay(d = new Date()) { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; }
function endOfDay(d = new Date()) { const x = new Date(d); x.setHours(23, 59, 59, 999); return x; }

function DashboardPage() {
  const t = useT("time");
  const tag = useLocaleTag();
  const { company, primaryRole, loading, user } = useAuth();
  // Rounding and break counting follow each person's position rules.
  const { rulesFor } = useMemberRules();
  const staff = useStaffVisibility();
  const isManager = primaryRole === "company_admin" || primaryRole === "super_admin";
  const scope = useManagedScope();
  // Who else an employee's dashboard lists. A supervisor always sees everyone
  // in the departments they run. An employee sees only themselves unless their
  // team (or the company, in App rules) lets them see their own department —
  // and `company_presence()` draws the same line in the database.
  const seeOthers = scope.isSupervisor || rulesFor(user?.id).staff_see_coworkers;
  const qc = useQueryClient();
  const [now, setNow] = useState(Date.now());

  // Follows the clock, so a dashboard left open overnight moves on to the new
  // day instead of staying on the one it was opened on.
  const dayStartMs = startOfDay(new Date(now)).getTime();
  const dayStart = useMemo(() => new Date(dayStartMs), [dayStartMs]);
  const dayEnd = useMemo(() => endOfDay(new Date(dayStartMs)), [dayStartMs]);

  const membersQ = useQuery<Member[]>({
    queryKey: ["today-members", company?.id],
    enabled: !!company?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("company_members")
        .select("id, full_name, position, position_id, department_id")
        .eq("company_id", company!.id);
      if (error) throw error;
      return (data ?? []) as Member[];
    },
  });

  // The company's departments, and what places someone whose own department is
  // blank — the same queries (and cache) the schedule uses, so a person sits
  // under the same heading on both. Only the admin roster divides by them.
  const departmentsQ = useQuery({
    queryKey: ["schedule-teams", company?.id],
    enabled: !!company?.id && isManager,
    queryFn: () => fetchDepartments(company!.id),
  });
  const hintsQ = useQuery({
    queryKey: ["schedule-department-hints", company?.id],
    enabled: !!company?.id && isManager,
    queryFn: () => fetchDepartmentHints(company!.id),
  });
  const departments = useMemo(() => departmentsQ.data ?? [], [departmentsQ.data]);
  // "all", or one department's id.
  const [dept, setDept] = useState("all");
  // Headings on unless this browser switched them off.
  const [groupOn, setGroupOn] = useState(true);
  useEffect(() => {
    try {
      if (localStorage.getItem(DASHBOARD_GROUP_KEY) === "0") setGroupOn(false);
    } catch {
      /* private mode, or storage switched off */
    }
  }, []);
  function toggleGroup() {
    setGroupOn((on) => {
      const next = !on;
      try {
        localStorage.setItem(DASHBOARD_GROUP_KEY, next ? "1" : "0");
      } catch {
        /* not worth failing the click over */
      }
      return next;
    });
  }

  const punchesQ = useQuery<Punch[]>({
    queryKey: ["today-punches", company?.id, dayStart.toISOString()],
    enabled: !!company?.id,
    refetchInterval: isManager ? LIVE_REFRESH_MS : SLOW_REFRESH_MS,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("time_punches")
        .select("id, user_id, kind, at, break_minutes")
        .eq("company_id", company!.id)
        // From a day back, so someone still on a shift that crossed midnight
        // stays on; `keepTodaysPunches` drops what is yesterday's work.
        .gte("at", new Date(dayStart.getTime() - OVERNIGHT_LOOKBACK_MS).toISOString())
        .lte("at", dayEnd.toISOString())
        .order("at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as Punch[];
    },
  });
  const todaysPunches = useMemo(
    () => keepTodaysPunches(punchesQ.data ?? [], dayStart.getTime()),
    [punchesQ.data, dayStart],
  );

  /** Is anyone still on the clock? Nothing needs counting if they all went home. */
  const hasLiveClock = useMemo(() => {
    const last = new Map<string, Punch>();
    // The punches arrive oldest first, so the last one written wins.
    for (const p of todaysPunches) last.set(p.user_id, p);
    return [...last.values()].some((p) => p.kind !== "out");
  }, [todaysPunches]);

  // Once a second, not once every thirty: the break countdowns and the worked
  // clocks below are meant to run, and a roster that moves in half-minute jumps
  // is not a clock. Everything downstream is derived from `now`, so it idles
  // back down when there is nobody on the clock to count.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), hasLiveClock ? 1_000 : 30_000);
    return () => clearInterval(id);
  }, [hasLiveClock]);

  // Who is due in today, and when. A manager sees the lot, drafts included —
  // the roster is where they check the plan against the floor. An employee is
  // shown the posted schedule only, plus their own shift whether or not it has
  // been published yet.
  const shiftsTodayQ = useQuery<ScheduledShift[]>({
    queryKey: ["today-shifts", company?.id, dayStart.toISOString(), isManager, seeOthers],
    // Waiting for `user` keeps the narrowing below from being skipped in the
    // moment before the session lands, which would pull draft shifts down to
    // someone who may not see them.
    enabled: !!company?.id && (isManager || !!user),
    refetchInterval: SLOW_REFRESH_MS,
    queryFn: async () => {
      let q = supabase
        .from("shifts")
        .select("id, employee_id, starts_at, ends_at, published")
        .eq("company_id", company!.id)
        .gte("starts_at", dayStart.toISOString())
        .lte("starts_at", dayEnd.toISOString());
      if (!isManager) {
        // With coworkers hidden, an employee's dashboard asks only for their
        // own shifts — other people's are not this screen's to show.
        q = seeOthers
          ? q.or(`published.eq.true,employee_id.eq.${user!.id}`)
          : q.eq("employee_id", user!.id);
      }
      const { data, error } = await q.order("starts_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as ScheduledShift[];
    },
  });

  /**
   * Per person, the first shift they are due on today and how many more follow.
   * A "no show" at nine in the morning says nothing until you know whether they
   * were due in at seven or are not due until seven tonight.
   */
  const dueToday = useMemo(() => {
    const m = new Map<
      string,
      { starts_at: string; ends_at: string; published: boolean; more: number }
    >();
    for (const s of shiftsTodayQ.data ?? []) {
      if (!s.employee_id) continue;
      const seen = m.get(s.employee_id);
      // The query is ordered by start, so the first one seen is the earliest.
      if (seen) seen.more += 1;
      else
        m.set(s.employee_id, {
          starts_at: s.starts_at,
          ends_at: s.ends_at,
          published: s.published,
          more: 0,
        });
    }
    return m;
  }, [shiftsTodayQ.data]);

  // An employee cannot read a colleague's punches, so their view of the floor
  // comes from a definer function that answers with states only — no times, no
  // totals, nothing that adds up to someone else's hours.
  const presenceQ = useQuery<PresenceRow[]>({
    queryKey: ["company-presence", company?.id],
    enabled: !!company?.id && !isManager,
    refetchInterval: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("company_presence");
      if (error) throw error;
      return (data ?? []) as PresenceRow[];
    },
  });

  // Dismissed break reminders, shared across managers so one dismissal is
  // enough. Only managers can read them, so employees skip the query entirely.
  const dismissalsQ = useQuery<ReminderDismissal[]>({
    queryKey: ["break-dismissals", company?.id],
    enabled: !!company?.id && isManager,
    refetchInterval: SLOW_REFRESH_MS,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("break_reminder_dismissals")
        .select("user_id, kind, stretch_start")
        .eq("company_id", company!.id);
      if (error) throw error;
      return (data ?? []) as ReminderDismissal[];
    },
  });

  const dismissMut = useMutation({
    mutationFn: async (v: { userId: string; kind: ReminderKind; stretchStart: number }) => {
      const { error } = await supabase.rpc("dismiss_break_reminder", {
        _user: v.userId,
        _kind: v.kind,
        _stretch_start: new Date(v.stretchStart).toISOString(),
      });
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["break-dismissals", company?.id] }),
  });

  // Realtime, for managers only. Every punch in the company is checked against
  // each subscriber's row-level security, so with everyone subscribed one
  // shift-change rush costs (people × punches) checks on the database — the
  // moment clock-ins most need it. Employees only see their own punches, and
  // their own clock page refreshes this list when they punch.
  useEffect(() => {
    if (!company?.id || !isManager) return;
    const ch = supabase
      .channel(`today_punches_${company.id}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "time_punches", filter: `company_id=eq.${company.id}` },
        () => qc.invalidateQueries({ queryKey: ["today-punches", company.id] }),
      )
      // Also on every (re)connect: whatever happened while it was down was
      // never sent, so read it now.
      .subscribe((status) => {
        if (status === "SUBSCRIBED") {
          void qc.invalidateQueries({ queryKey: ["today-punches", company.id] });
        }
      });
    return () => { supabase.removeChannel(ch); };
  }, [company?.id, isManager, qc]);

  const rows = useMemo(() => {
    const byUser = new Map<string, Punch[]>();
    for (const p of todaysPunches) {
      if (!byUser.has(p.user_id)) byUser.set(p.user_id, []);
      byUser.get(p.user_id)!.push(p);
    }
    type Row = {
      id: string;
      name: string;
      position: string | null;
      /** Their department for the headings, placed the way the schedule places them. */
      departmentId: string | null;
      status: Status;
      firstIn: string | null;
      /** How late today's first clock-in was, when their team tracks it. */
      lateMinutes: number | null;
      lastOut: string | null;
      workedMs: number;
      unpaidBreakMs: number;
      paidBreakMs: number;
      breakLabel: string | null;
      /** Breaks today they came back from early — flagged, never docked. */
      shortBreaks: number;
      /** Time left on the break running right now; negative once it is over. */
      breakRemainingMs: number | null;
      /** How long the running break has lasted — all there is when no length was picked. */
      breakElapsedMs: number | null;
      /** Whether their worked clock is actually ticking, so the seconds mean something. */
      workedLive: boolean;
      alerts: BreakAlert[];
      /** The shift they are due on today, if any. */
      due: { starts_at: string; ends_at: string; published: boolean; more: number } | null;
    };
    // "Keep the office off the rosters" applies here too, not only to what an
    // employee is shown: a company that has decided its admins are not part of
    // the roster should not find them on it. Nobody is hidden from themselves.
    // Today's roster is today's people: anyone scheduled to start today, and
    // anyone who has punched today whether they were scheduled or not. The rest
    // of the company is not missing, it is off, and listing all of it buried
    // the handful actually working under a column of "no show".
    const members = staff
      .visible(placeInDepartments(membersQ.data ?? [], departments, hintsQ.data), (m) => m.id, "roster")
      .filter((m) => dueToday.has(m.id) || byUser.has(m.id));
    const list: Row[] = members.map((m) => {
      // Only what has happened: a clock-out a manager set for later leaves them
      // working until its time comes.
      const punches = (byUser.get(m.id) ?? []).filter((p) => new Date(p.at).getTime() <= now);
      // Hours follow the rounding rule so this roster and the timecard agree.
      // The break reminders below keep the raw punches: how long someone has
      // really been on their feet is not a payroll question.
      const own = rulesFor(m.id);
      const counted = roundPunches(punches, own.punch_round_minutes);
      let openIn: Punch | null = null;
      let openBreak: Punch | null = null;
      let workedMs = 0;
      let unpaid = 0;
      let paid = 0;
      let currentUnpaid = 0;
      let currentPaid = 0;
      let shortBreaks = 0;
      let firstIn: string | null = null;
      let lastOut: string | null = null;
      for (const p of counted) {
        if (p.kind === "in") {
          if (!firstIn) firstIn = p.at;
          openIn = p;
          currentUnpaid = 0;
          currentPaid = 0;
          openBreak = null;
        } else if (p.kind === "out") {
          if (openIn) {
            const gross = new Date(p.at).getTime() - new Date(openIn.at).getTime();
            workedMs += Math.max(0, gross - currentUnpaid);
            unpaid += currentUnpaid;
            paid += currentPaid;
            openIn = null;
            currentUnpaid = 0;
            currentPaid = 0;
            openBreak = null;
          }
          lastOut = p.at;
        } else if (p.kind === "break_start") {
          if (openIn && !openBreak) openBreak = p;
        } else if (p.kind === "break_end") {
          if (openBreak) {
            // The same reading the timecard will pay from, so the roster and
            // the card never disagree about a break that ran long.
            const read = readBreak(
              new Date(p.at).getTime() - new Date(openBreak.at).getTime(),
              openBreak.break_minutes,
              own.cap_break_to_length,
            );
            if (read.paid) currentPaid += read.countedMs;
            else currentUnpaid += read.countedMs;
            if (read.incomplete) shortBreaks += 1;
            openBreak = null;
          }
        }
      }
      // The countdown runs off the raw punch, not the rounded one: rounding is
      // a payroll rule, and it would have the break end at a time the employee
      // never started it.
      const lastRaw = punches[punches.length - 1] ?? null;
      const rawBreakStart = lastRaw?.kind === "break_start" ? lastRaw : null;

      // Live counts for ongoing shift / break
      let status: Status = "no_show";
      let breakLabel: string | null = null;
      if (openIn && openBreak) {
        status = "on_break";
        // A break still running is capped the same way, so the worked clock
        // stops falling the moment they run past the length they picked.
        const live = readBreak(
          now - new Date(openBreak.at).getTime(),
          openBreak.break_minutes,
          own.cap_break_to_length,
        );
        const liveBreak = live.countedMs;
        if (live.paid) currentPaid += liveBreak;
        else currentUnpaid += liveBreak;
        breakLabel = openBreak.break_minutes
          ? t(openBreak.break_minutes === 10 ? "{n}m · paid" : "{n}m · unpaid", { n: openBreak.break_minutes })
          : t("Break");
      } else if (openIn) {
        status = "working";
        const live = Math.max(0, now - new Date(openIn.at).getTime() - currentUnpaid);
        workedMs += live;
        unpaid += currentUnpaid;
        paid += currentPaid;
      } else if (firstIn) {
        status = "clocked_out";
      } else {
        // Not in, and never punched today. Late only once their shift has begun.
        const due = dueToday.get(m.id);
        if (due && new Date(due.starts_at).getTime() > now) status = "due";
      }
      const breakStartedAt = rawBreakStart ? new Date(rawBreakStart.at).getTime() : null;
      const allowanceMs = rawBreakStart?.break_minutes
        ? rawBreakStart.break_minutes * 60_000
        : null;
      const onBreakNow = status === "on_break" && breakStartedAt != null;

      return {
        id: m.id,
        name: m.full_name || t("Unnamed"),
        position: m.position,
        departmentId: m.department_id,
        status,
        firstIn,
        // Read against today's published schedule, by this person's own rules
        // (their team may mark lateness, or give a longer grace, than the company).
        lateMinutes: own.schedule_lateness
          ? ([...latenessByPunch(punches, shiftsTodayQ.data ?? [], own.late_grace_minutes).values()].find(
              (l) => l.late,
            )?.minutesLate ?? null)
          : null,
        lastOut,
        workedMs,
        unpaidBreakMs: unpaid,
        paidBreakMs: paid,
        breakLabel,
        shortBreaks,
        breakRemainingMs:
          onBreakNow && allowanceMs != null ? breakStartedAt! + allowanceMs - now : null,
        breakElapsedMs: onBreakNow ? now - breakStartedAt! : null,
        // A 10 is paid, so the worked clock keeps running through it; a 30 or a
        // 60 is not, so it stops and the seconds would sit there lying.
        workedLive:
          status === "working" ||
          (status === "on_break" && rawBreakStart?.break_minutes === PAID_BREAK_MINUTES),
        alerts: breakAlertsFor(punches, own, dismissalsQ.data?.filter((d) => d.user_id === m.id) ?? [], now),
        due: dueToday.get(m.id) ?? null,
      };
    });
    const order: Record<Status, number> = {
      working: 0,
      on_break: 1,
      clocked_out: 2,
      no_show: 3,
      due: 4,
    };
    // Within each status, alphabetical by last name.
    list.sort((a, b) => order[a.status] - order[b.status] || compareByLastName(a.name, b.name));
    return list;
  }, [membersQ.data, departments, hintsQ.data, todaysPunches, shiftsTodayQ.data, dismissalsQ.data, dueToday, rulesFor, staff, now, t]);

  // A department that has since been deleted falls back to all of them.
  const oneDept = dept !== "all" && departments.some((d) => d.id === dept) ? dept : null;
  // One department picked: its people only, and the counts above follow it.
  const shownRows = useMemo(
    () => (oneDept ? rows.filter((r) => r.departmentId === oneDept) : rows),
    [rows, oneDept],
  );
  /** Headings while every department is shown; null is one flat list. */
  const rowGroups = useMemo(
    () =>
      groupOn && !oneDept && departments.length > 0
        ? groupByDepartment(shownRows, departments, (r) => r.departmentId)
        : null,
    [groupOn, oneDept, departments, shownRows],
  );

  const overdueCount = shownRows.filter((r) => r.alerts.length > 0).length;

  const totals = useMemo(() => {
    const counts = { working: 0, on_break: 0, clocked_out: 0, no_show: 0, due: 0 };
    let workedMs = 0;
    let unpaidMs = 0;
    let paidMs = 0;
    for (const r of shownRows) {
      counts[r.status]++;
      workedMs += r.workedMs;
      unpaidMs += r.unpaidBreakMs;
      paidMs += r.paidBreakMs;
    }
    return { counts, workedMs, unpaidMs, paidMs };
  }, [shownRows]);

  if (loading) return <div className="text-sm text-muted-foreground">{t("Loading…")}</div>;
  // Only a super admin gets this far without a company — everyone else is caught
  // by the join gate in the authenticated layout.
  if (!company) {
    return (
      <div className="text-sm text-muted-foreground">
        {t("This roster belongs to a company.")}{" "}
        <Link to="/platform" className="text-primary underline">
          {t("Open the platform overview")}
        </Link>{" "}
        {t("to pick one.")}
      </div>
    );
  }

  const today = new Date();

  // Employees get presence and nothing else: who is here, who is on a break.
  // Hours, punch times and break totals stay on the manager's side of this
  // page, the same line the database draws for the punch rows themselves.
  if (!isManager) {
    // `company_presence()` leaves the admins out too, so this is belt and
    // braces — but it is also what keeps the list right in a company whose
    // database hasn't taken the newer function yet.
    // Today's people only, the same rule as the manager's roster. An employee
    // cannot read a colleague's punches, so "punched today" is what the presence
    // state can say: on the clock or on a break right now. Someone who worked a
    // morning off the schedule and has gone home drops off, which is the one
    // thing this list cannot know.
    // With coworkers hidden the database already sends only their own row;
    // filtering here as well keeps that true before it has the newer function.
    // A supervisor's own people stay on their list even when marked as ghosts.
    const punchedToday = new Set(todaysPunches.map((p) => p.user_id));
    const presence = (presenceQ.data ?? [])
      .filter(
        (p) =>
          p.user_id === user?.id ||
          (seeOthers &&
            ((scope.isSupervisor && scope.manages(p.user_id)) || !staff.isHidden(p.user_id, "roster"))),
      )
      // Today's people only: scheduled today, on the clock now, or clocked in
      // earlier today (whose punches this viewer can read — a supervisor's
      // own team, or themselves).
      .filter(
        (p) =>
          dueToday.has(p.user_id) ||
          punchedToday.has(p.user_id) ||
          p.status === "working" ||
          p.status === "on_break",
      )
      // Alphabetical by last name. A supervisor's list puts who is on the
      // clock first, then on a break, then off.
      .sort((a, b) => {
        if (scope.isSupervisor) {
          const rank = { working: 0, on_break: 1, off: 2 } as Record<string, number>;
          const r = (rank[a.status] ?? 3) - (rank[b.status] ?? 3);
          if (r) return r;
        }
        return compareByLastName(a.full_name, b.full_name);
      });
    // Until the admin list has landed, saying "loading" beats showing a roster
    // that is about to lose rows.
    const presenceLoading = presenceQ.isLoading || staff.isLoading;
    // The one thing the person opening this page came to check.
    const mine = user ? (dueToday.get(user.id) ?? null) : null;
    // Their own row out of the roster maths above. A colleague's punches never
    // reach this browser, so this is the only row with a clock on it.
    const me = user ? (rows.find((r) => r.id === user.id) ?? null) : null;
    const present = {
      working: presence.filter((p) => p.status === "working").length,
      onBreak: presence.filter((p) => p.status === "on_break").length,
      off: presence.filter((p) => p.status === "off").length,
    };
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-foreground">
              {seeOthers ? t("Who's on duty") : t("My day")}
            </h1>
            <p className="text-sm text-muted-foreground">
              <CalendarDays className="mr-1 inline h-4 w-4 align-text-bottom" />
              {today.toLocaleDateString(tag, {
                weekday: "long",
                month: "long",
                day: "numeric",
                year: "numeric",
              })}
            </p>
            {/* Scheduled, not clocked: what time they are due in today. */}
            {mine && (
              <p className="mt-1 text-sm font-medium text-primary">
                {t(
                  new Date(mine.starts_at).getTime() <= now
                    ? "Your shift started {start} — until {end}"
                    : "Your shift starts {start} — until {end}",
                  { start: fmtTime(mine.starts_at), end: fmtTime(mine.ends_at) },
                )}
                {!mine.published && <span className="text-muted-foreground"> {t("(not published yet)")}</span>}
                {mine.more > 0 && (
                  <span className="text-muted-foreground">
                    {" "}
                    · {mine.more === 1 ? t("1 more shift today") : t("{n} more shifts today", { n: mine.more })}
                  </span>
                )}
              </p>
            )}
            {/* Their own clock, running by the second: worked so far, and what
                is left of the break they are on. */}
            {me && me.breakElapsedMs != null && (
              <p
                className={`mt-2 text-sm font-medium ${
                  me.breakRemainingMs != null && me.breakRemainingMs <= 0
                    ? "text-destructive"
                    : "text-amber-700 dark:text-amber-300"
                }`}
              >
                {me.breakRemainingMs == null
                  ? t("On break for")
                  : me.breakRemainingMs > 0
                    ? t("Break ends in")
                    : t("Break over by")}{" "}
                <span className="font-mono text-base font-semibold tabular-nums">
                  {fmtCountdown(
                    me.breakRemainingMs == null
                      ? me.breakElapsedMs
                      : Math.abs(me.breakRemainingMs),
                  )}
                </span>
              </p>
            )}
            {me && (me.status === "working" || me.status === "on_break") && (
              <p className="mt-1 text-sm text-muted-foreground">
                {t("On the clock")}{" "}
                <span className="font-mono font-semibold tabular-nums text-foreground">
                  {fmtHours(me.workedMs)}
                  {me.workedLive && ` ${fmtSeconds(me.workedMs)}`}
                </span>
                {me.firstIn && <> · {t("in at {time}", { time: fmtTime(me.firstIn) })}</>}
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild className="shadow">
              <Link to="/timeclock">
                <Clock className="mr-2 h-4 w-4" />
                {t("Time clock")}
              </Link>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link to="/timecards">
                <FileClock className="mr-2 h-4 w-4" />
                {t("My timecard")}
              </Link>
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => qc.invalidateQueries({ queryKey: ["company-presence", company.id] })}
            >
              <RefreshCw className="mr-2 h-4 w-4" />
              {t("Refresh")}
            </Button>
          </div>
        </div>

        {seeOthers && (
        <div className="grid grid-cols-3 gap-3">
          <Stat
            label={t("Working")}
            value={present.working}
            icon={<Clock className="h-4 w-4" />}
            color="emerald"
          />
          <Stat
            label={t("On break")}
            value={present.onBreak}
            icon={<Coffee className="h-4 w-4" />}
            color="amber"
          />
          <Stat
            label={t("Off")}
            value={present.off}
            icon={<LogOut className="h-4 w-4" />}
            color="slate"
          />
        </div>
        )}

        <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
          <div className="grid grid-cols-[2fr_1fr] border-b border-border bg-muted/30 px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            <div>{t("Employee")}</div>
            <div className="text-right">{t("Status")}</div>
          </div>
          {presenceLoading && (
            <div className="px-4 py-6 text-center text-sm text-muted-foreground">{t("Loading…")}</div>
          )}
          {!presenceLoading && presence.length === 0 && (
            <div className="px-4 py-6 text-center text-sm text-muted-foreground">
              {t("Nobody is scheduled or clocked in today.")}
            </div>
          )}
          {presence.map((p) => (
            <div
              key={p.user_id}
              className="grid grid-cols-[2fr_1fr] items-center gap-2 border-b border-border px-4 py-3 text-sm last:border-0"
            >
              <div className="min-w-0">
                <div className="truncate font-medium text-foreground">
                  {p.full_name || t("Unnamed")}
                </div>
                {p.job_title && (
                  <div className="truncate text-xs text-muted-foreground">{p.job_title}</div>
                )}
                {/* Only ever from the published schedule — a draft week is the
                    builder's business, not the floor's. */}
                {dueToday.get(p.user_id)?.published && (
                  <div className="truncate text-xs text-muted-foreground">
                    {shiftStartLabel(dueToday.get(p.user_id)!.starts_at, now)}
                  </div>
                )}
              </div>
              <div className="text-right">
                <PresencePill status={p.status} />
              </div>
            </div>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("Today's roster")}</h1>
          <p className="text-sm text-muted-foreground">
            <CalendarDays className="mr-1 inline h-4 w-4 align-text-bottom" />
            {today.toLocaleDateString(tag, { weekday: "long", month: "long", day: "numeric", year: "numeric" })}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Every department at once, divided under headings like the
              schedule, or one department on its own. */}
          {departments.length > 0 && (
            <label className="inline-flex min-w-0 items-center gap-2">
              <Building2 className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="sr-only">{t("Department")}</span>
              <select
                value={oneDept ?? "all"}
                onChange={(e) => setDept(e.target.value)}
                className="h-9 min-w-0 max-w-[16rem] rounded-md border border-input bg-background px-2 text-sm font-medium shadow-sm"
              >
                <option value="all">{t("All departments")}</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
            </label>
          )}
          {departments.length > 0 && !oneDept && (
            <Button
              variant={groupOn ? "default" : "outline"}
              size="sm"
              onClick={toggleGroup}
              aria-pressed={groupOn}
              title={groupOn ? t("Show everyone in one list") : t("Divide the rows under each department")}
            >
              <Users className="mr-2 h-4 w-4" />
              {groupOn ? t("Departments on") : t("Group by department")}
            </Button>
          )}
          {/* The button people reach for all day, so it gets the solid treatment
              and a taller hit area while the rest stay quiet outlines. */}
          <Button asChild className="shadow">
            <Link to="/timeclock"><Clock className="mr-2 h-4 w-4" />{t("Time clock")}</Link>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link to="/timecards"><FileClock className="mr-2 h-4 w-4" />{t("Timecards")}</Link>
          </Button>
          <Button variant="outline" size="sm" onClick={() => {
            for (const key of ["today-punches", "today-shifts", "today-members", "break-dismissals"]) {
              void qc.invalidateQueries({ queryKey: [key] });
            }
          }}>
            <RefreshCw className="mr-2 h-4 w-4" />{t("Refresh")}
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label={t("Working")} value={totals.counts.working} icon={<Clock className="h-4 w-4" />} color="emerald" />
        <Stat label={t("On break")} value={totals.counts.on_break} icon={<Coffee className="h-4 w-4" />} color="amber" />
        <Stat label={t("Clocked out")} value={totals.counts.clocked_out} icon={<LogOut className="h-4 w-4" />} color="blue" />
        <Stat label={t("No show")} value={totals.counts.no_show} icon={<Users className="h-4 w-4" />} color="slate" />
      </div>

      {overdueCount > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            <span className="font-medium">
              {overdueCount === 1
                ? t("1 person is overdue for a break")
                : t("{n} people are overdue for a break", { n: overdueCount })}
            </span>{" "}
            {t("— flagged in red below. The flag clears itself when they take one.")}
          </span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        <SmallStat label={t("Total worked today")} value={fmtHours(totals.workedMs)} />
        <SmallStat label={t("Unpaid breaks")} value={fmtHours(totals.unpaidMs)} />
        <SmallStat label={t("Paid breaks")} value={fmtHours(totals.paidMs)} />
      </div>

      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <div className="grid grid-cols-[1.6fr_1fr_1fr_1fr_1fr] border-b border-border bg-muted/30 px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
          <div>{t("Employee")}</div>
          <div>{t("Status")}</div>
          <div>{t("Shift / In / Out")}</div>
          <div className="text-right">{t("Break")}</div>
          <div className="text-right">{t("Worked")}</div>
        </div>
        {shownRows.length === 0 && (
          <div className="px-4 py-6 text-center text-sm text-muted-foreground">
            {(membersQ.data ?? []).length === 0
              ? t("No employees yet.")
              : t("Nobody is scheduled or clocked in today.")}
          </div>
        )}
        {(rowGroups ?? [{ id: "", name: "", members: shownRows }]).flatMap((group) => [
          ...(rowGroups
            ? [
                <DepartmentHeading
                  key={`head-${group.id}`}
                  name={group.name}
                  total={group.members.length}
                  working={group.members.filter((r) => r.status === "working").length}
                  onBreak={group.members.filter((r) => r.status === "on_break").length}
                  overdue={group.members.filter((r) => r.alerts.length > 0).length}
                />,
              ]
            : []),
          ...group.members.map((r) => (
          <div
            key={r.id}
            className={`grid grid-cols-[1.6fr_1fr_1fr_1fr_1fr] items-center gap-2 border-b border-border px-4 py-3 text-sm last:border-0 ${
              r.alerts.length > 0 ? "bg-destructive/5" : ""
            }`}
          >
            <div>
              {/* An overdue break turns the name red — the thing a manager scans
                  for — with the reason underneath. */}
              {/* A manager fixes a day from here: the name opens that person's
                  timecard with today's editor up, breaks and shift times alike. */}
              {isManager ? (
                <Link
                  to="/timecards"
                  search={{ user: r.id, day: toDayString(dayStart) }}
                  title={t("Edit {name}'s punches for today", { name: r.name })}
                  className={`font-medium underline-offset-2 hover:underline ${r.alerts.length > 0 ? "text-destructive" : "text-foreground hover:text-primary"}`}
                >
                  {r.name}
                </Link>
              ) : (
                <div className={`font-medium ${r.alerts.length > 0 ? "text-destructive" : "text-foreground"}`}>
                  {r.name}
                </div>
              )}
              {r.alerts.length > 0 ? (
                <div className="mt-0.5 space-y-0.5">
                  {r.alerts.map((a) => (
                    <div key={a.kind} className="flex items-start gap-1 text-xs text-destructive">
                      <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />
                      <span className="min-w-0">{a.message}</span>
                      {isManager && (
                        <button
                          type="button"
                          title={t("Dismiss until their next break")}
                          disabled={dismissMut.isPending}
                          onClick={() =>
                            dismissMut.mutate({ userId: r.id, kind: a.kind, stretchStart: a.stretchStart })
                          }
                          className="ml-0.5 shrink-0 rounded p-0.5 text-destructive/70 hover:bg-destructive/10 hover:text-destructive"
                        >
                          <X className="h-3 w-3" />
                        </button>
                      )}
                    </div>
                  ))}
                </div>
              ) : (
                r.position && <div className="text-xs text-muted-foreground">{r.position}</div>
              )}
            </div>
            <div>
              {r.status === "working" && <span className="rounded bg-emerald-100 dark:bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">{t("● Working")}</span>}
              {r.status === "on_break" && (
                <span className="rounded bg-amber-100 dark:bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                  {t("● On break")}{r.breakLabel ? ` (${r.breakLabel})` : ""}
                </span>
              )}
              {r.status === "clocked_out" && <span className="rounded bg-blue-100 dark:bg-blue-500/15 px-2 py-0.5 text-xs font-medium text-blue-700 dark:text-blue-300">{t("Clocked out")}</span>}
              {r.status === "no_show" && <span className="rounded bg-slate-100 dark:bg-slate-500/15 px-2 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-300">{t("No show")}</span>}
              {r.status === "due" && <span className="rounded bg-blue-50 dark:bg-blue-500/10 px-2 py-0.5 text-xs font-medium text-blue-700 dark:text-blue-300">{t("Starts later")}</span>}
            </div>
            <div className="text-xs text-muted-foreground">
              {/* What the schedule says, above what the clock says. */}
              {r.due && (
                <div className="font-medium text-foreground">
                  {shiftStartLabel(r.due.starts_at, now)}
                  {!r.due.published && <span className="font-normal"> · {t("draft")}</span>}
                  {r.due.more > 0 && <span className="font-normal"> +{r.due.more}</span>}
                </div>
              )}
              {r.firstIn ? <>{t("In {time}", { time: fmtTime(r.firstIn) })}</> : r.due ? t("Not in yet") : "—"}
              {r.lateMinutes != null && (
                <span className="text-amber-700 dark:text-amber-300"> · {t("Late {n} min", { n: r.lateMinutes })}</span>
              )}
              {r.lastOut && <><br />{t("Out {time}", { time: fmtTime(r.lastOut) })}</>}
            </div>
            <div className="text-right text-xs">
              {/* The break running right now, counting down to zero and then
                  past it in red. Without a length picked all we can honestly
                  show is how long they have been gone. */}
              {r.breakElapsedMs != null && (
                <div
                  className={`font-mono text-sm font-semibold tabular-nums ${
                    r.breakRemainingMs != null && r.breakRemainingMs <= 0
                      ? "text-destructive"
                      : "text-amber-700 dark:text-amber-300"
                  }`}
                >
                  {r.breakRemainingMs == null
                    ? fmtCountdown(r.breakElapsedMs)
                    : r.breakRemainingMs > 0
                      ? fmtCountdown(r.breakRemainingMs)
                      : `-${fmtCountdown(-r.breakRemainingMs)}`}
                  <span className="ml-1 font-sans text-[10px] font-medium uppercase tracking-wide">
                    {r.breakRemainingMs == null
                      ? t("on break")
                      : r.breakRemainingMs > 0
                        ? t("left")
                        : t("over")}
                  </span>
                </div>
              )}
              {r.unpaidBreakMs > 0 && <div className="text-muted-foreground">{t("unpaid {time}", { time: fmtHours(r.unpaidBreakMs) })}</div>}
              {r.paidBreakMs > 0 && <div className="text-muted-foreground">{t("paid {time}", { time: fmtHours(r.paidBreakMs) })}</div>}
              {/* Came back before the break was up — the timecard carries the
                  same flag, this is just where a manager sees it first. */}
              {r.shortBreaks > 0 && (
                <div className="text-destructive">
                  ⚠ {r.shortBreaks === 1 ? t("incomplete break") : t("{n} incomplete", { n: r.shortBreaks })}
                </div>
              )}
              {r.breakElapsedMs == null && r.shortBreaks === 0 && r.unpaidBreakMs === 0 && r.paidBreakMs === 0 && <span className="text-muted-foreground">—</span>}
            </div>
            {/* A clock that is still running shows its seconds; one that has
                stopped would only look broken ticking against nothing. */}
            <div className="text-right font-medium tabular-nums text-foreground">
              {fmtHours(r.workedMs)}
              {r.workedLive && (
                <span className="ml-1 text-xs font-normal text-muted-foreground">
                  {fmtSeconds(r.workedMs)}
                </span>
              )}
            </div>
          </div>
          )),
        ])}
      </div>
    </div>
  );
}

/** A department's heading on the admin roster, with who in it is on the clock. */
function DepartmentHeading({
  name,
  total,
  working,
  onBreak,
  overdue,
}: {
  name: string;
  total: number;
  working: number;
  onBreak: number;
  overdue: number;
}) {
  const t = useT("time");
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-secondary/60 px-4 py-1.5">
      <span className="text-xs font-semibold uppercase tracking-wide text-foreground">{name}</span>
      <span className="flex flex-wrap items-center gap-3 text-[11px] text-muted-foreground">
        {overdue > 0 && (
          <span className="font-medium text-destructive">
            {overdue === 1 ? t("1 overdue break") : t("{n} overdue breaks", { n: overdue })}
          </span>
        )}
        <span className="text-emerald-700 dark:text-emerald-300">{t("{n} working", { n: working })}</span>
        <span className="text-amber-700 dark:text-amber-300">{t("{n} on break", { n: onBreak })}</span>
        <span>{total === 1 ? t("1 person") : t("{n} people", { n: total })}</span>
      </span>
    </div>
  );
}

/** The employee-facing badge: a state, with no time attached to it. */
function PresencePill({ status }: { status: string }) {
  const t = useT("time");
  if (status === "working") {
    return (
      <span className="rounded bg-emerald-100 dark:bg-emerald-500/15 px-2 py-0.5 text-xs font-medium text-emerald-700 dark:text-emerald-300">
        {t("● Working")}
      </span>
    );
  }
  if (status === "on_break") {
    return (
      <span className="rounded bg-amber-100 dark:bg-amber-500/15 px-2 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
        {t("● On break")}
      </span>
    );
  }
  return (
    <span className="rounded bg-slate-100 dark:bg-slate-500/15 px-2 py-0.5 text-xs font-medium text-slate-600 dark:text-slate-300">{t("Off")}</span>
  );
}

function Stat({ label, value, icon, color }: { label: string; value: number; icon: React.ReactNode; color: "emerald" | "amber" | "blue" | "slate" }) {
  const map = {
    emerald: "bg-emerald-50 dark:bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-500/30",
    amber: "bg-amber-50 dark:bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-500/30",
    blue: "bg-blue-50 dark:bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-200 dark:border-blue-500/30",
    slate: "bg-slate-50 dark:bg-slate-500/10 text-slate-700 dark:text-slate-200 border-slate-200 dark:border-slate-500/30",
  } as const;
  return (
    <div className={`rounded-xl border p-4 ${map[color]}`}>
      <div className="flex items-center gap-2 text-xs font-medium uppercase tracking-wide">{icon} {label}</div>
      <div className="mt-1 text-2xl font-semibold">{value}</div>
    </div>
  );
}

function SmallStat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{label}</div>
      <div className="mt-1 text-xl font-semibold text-foreground">{value}</div>
    </div>
  );
}
