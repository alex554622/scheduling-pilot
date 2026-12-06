import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { sortByLastName } from "@/lib/names";
import { useEffect, useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useManagedScope } from "@/lib/supervisor-scope";
import { useMemberRules } from "@/lib/team-rules";
import { useAppRules } from "@/lib/app-rules";
import { Button } from "@/components/ui/button";
import { useT, useLocaleTag } from "@/lib/i18n";
import { BarChart3, Download, Clock, Users, CalendarOff, AlertTriangle } from "lucide-react";
import { saveFile } from "@/lib/native/files";

export const Route = createFileRoute("/_authenticated/reports")({
  component: ReportsPage,
});

interface ShiftRow {
  id: string;
  employee_id: string;
  starts_at: string;
  ends_at: string;
  position: string;
  published: boolean;
}
interface MemberRow { id: string; full_name: string; position: string | null }
interface TimeOffRow { id: string; employee_id: string; start_date: string; end_date: string; kind: string; status: string }

/** The company's week-start day on or before `d` (Company rules → Pay periods). */
function startOfWeek(d: Date, weekStartDay: number) {
  const x = new Date(d); const dow = (x.getDay() - weekStartDay + 7) % 7;
  x.setHours(0, 0, 0, 0); x.setDate(x.getDate() - dow); return x;
}
function addDays(d: Date, n: number) { const x = new Date(d); x.setDate(x.getDate() + n); return x; }
function fmtDay(d: Date, tag?: string) { return d.toLocaleDateString(tag ?? [], { weekday: "short", month: "short", day: "numeric" }); }
function isoDate(d: Date) { return d.toISOString().slice(0, 10); }

type RangeKey = "this_week" | "last_week" | "last_30" | "this_month";

function rangeFor(key: RangeKey, weekStartDay: number): { start: Date; end: Date; label: string } {
  const now = new Date();
  if (key === "this_week") {
    const start = startOfWeek(now, weekStartDay); return { start, end: addDays(start, 7), label: "This week" };
  }
  if (key === "last_week") {
    const start = addDays(startOfWeek(now, weekStartDay), -7); return { start, end: addDays(start, 7), label: "Last week" };
  }
  if (key === "this_month") {
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    return { start, end, label: "This month" };
  }
  const end = new Date(now); end.setHours(0, 0, 0, 0); end.setDate(end.getDate() + 1);
  const start = addDays(end, -30);
  return { start, end, label: "Last 30 days" };
}

function downloadCsv(filename: string, rows: (string | number)[][]) {
  const escape = (v: string | number) => {
    const s = String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = rows.map((r) => r.map(escape).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  // A browser download, or the share sheet in the apps (lib/native/files.ts).
  void saveFile(blob, filename);
}

function ReportsPage() {
  const t = useT("people");
  const tag = useLocaleTag();
  const { primaryRole, profile, loading } = useAuth();
  const navigate = useNavigate();
  const companyId = profile?.company_id ?? null;
  // A supervisor gets the same reports, about their own departments' people.
  const scope = useManagedScope();
  const canView =
    primaryRole === "company_admin" || primaryRole === "super_admin" || primaryRole === "supervisor";

  useEffect(() => {
    if (!loading && primaryRole && !canView) navigate({ to: "/dashboard" });
  }, [loading, primaryRole, canView, navigate]);

  const [rangeKey, setRangeKey] = useState<RangeKey>("this_week");
  const { week_start_day: weekStartDay } = useAppRules();
  const range = useMemo(() => rangeFor(rangeKey, weekStartDay), [rangeKey, weekStartDay]);
  // Each person's weekly overtime threshold (their team's, else the company's),
  // stretched to the length of the range.
  const { rulesFor } = useMemberRules();
  const rangeWeeks = (range.end.getTime() - range.start.getTime()) / (7 * 86_400_000);
  const overAt = (id: string) => {
    const weekly = rulesFor(id).overtime_threshold_hours;
    return weekly > 0 ? weekly * rangeWeeks : Infinity;
  };

  const membersQ = useQuery({
    queryKey: ["report-members", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("company_members").select("id, full_name, position")
        .eq("company_id", companyId!).order("full_name");
      if (error) throw error;
      return sortByLastName((data ?? []) as MemberRow[], (m) => m.full_name);
    },
  });

  const shiftsQ = useQuery({
    queryKey: ["report-shifts", companyId, range.start.toISOString(), range.end.toISOString()],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("shifts")
        .select("id, employee_id, starts_at, ends_at, position, published")
        .eq("company_id", companyId!)
        .gte("starts_at", range.start.toISOString())
        .lt("starts_at", range.end.toISOString())
        .order("starts_at");
      if (error) throw error;
      return (data ?? []) as ShiftRow[];
    },
  });

  const timeOffQ = useQuery({
    queryKey: ["report-timeoff", companyId, isoDate(range.start), isoDate(range.end)],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("time_off_requests")
        .select("id, employee_id, start_date, end_date, kind, status")
        .eq("company_id", companyId!)
        .gte("start_date", isoDate(range.start))
        .lt("start_date", isoDate(range.end));
      if (error) throw error;
      return (data ?? []) as TimeOffRow[];
    },
  });

  const members = useMemo(
    () => scope.narrow(membersQ.data ?? [], (m) => m.id),
    [membersQ.data, scope],
  );
  const shifts = useMemo(
    () => scope.narrow(shiftsQ.data ?? [], (s) => s.employee_id),
    [shiftsQ.data, scope],
  );
  const timeOff = useMemo(
    () => scope.narrow(timeOffQ.data ?? [], (r) => r.employee_id),
    [timeOffQ.data, scope],
  );
  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    members.forEach((p) => m.set(p.id, p.full_name || t("Unnamed")));
    return m;
  }, [members, t]);

  // Hours per employee
  const perEmployee = useMemo(() => {
    const map = new Map<string, { shifts: number; minutes: number; published: number }>();
    members.forEach((m) => map.set(m.id, { shifts: 0, minutes: 0, published: 0 }));
    shifts.forEach((s) => {
      const e = map.get(s.employee_id) ?? { shifts: 0, minutes: 0, published: 0 };
      e.shifts++;
      e.minutes += (new Date(s.ends_at).getTime() - new Date(s.starts_at).getTime()) / 60000;
      if (s.published) e.published++;
      map.set(s.employee_id, e);
    });
    return members.map((m) => ({
      id: m.id,
      name: m.full_name || t("Unnamed"),
      position: m.position ?? "",
      ...(map.get(m.id) ?? { shifts: 0, minutes: 0, published: 0 }),
    })).sort((a, b) => b.minutes - a.minutes);
  }, [members, shifts, t]);

  const totalMinutes = perEmployee.reduce((s, e) => s + e.minutes, 0);
  const totalShifts = shifts.length;
  const draftShifts = shifts.filter((s) => !s.published).length;

  // Time off summary
  const timeOffSummary = useMemo(() => {
    const byEmp = new Map<string, number>();
    const byKind: Record<string, number> = {};
    let approved = 0, pending = 0, denied = 0;
    timeOff.forEach((r) => {
      const d = Math.max(1, Math.round((new Date(r.end_date).getTime() - new Date(r.start_date).getTime()) / 86400000) + 1);
      byEmp.set(r.employee_id, (byEmp.get(r.employee_id) ?? 0) + d);
      byKind[r.kind] = (byKind[r.kind] ?? 0) + d;
      if (r.status === "approved") approved += d;
      else if (r.status === "pending") pending++;
      else if (r.status === "denied") denied++;
    });
    return { byEmp, byKind, approved, pending, denied, count: timeOff.length };
  }, [timeOff]);

  // Coverage gaps: days in the range with zero published shifts
  const coverageGaps = useMemo(() => {
    const days: Date[] = [];
    for (let d = new Date(range.start); d < range.end; d = addDays(d, 1)) days.push(new Date(d));
    return days.map((d) => {
      const next = addDays(d, 1);
      const count = shifts.filter((s) => {
        const ts = new Date(s.starts_at).getTime();
        return s.published && ts >= d.getTime() && ts < next.getTime();
      }).length;
      return { day: d, count };
    });
  }, [shifts, range]);
  const emptyDays = coverageGaps.filter((c) => c.count === 0).length;

  const exportShiftsCsv = () => {
    const rows: (string | number)[][] = [[t("Employee"), t("Position"), t("Date"), t("Start"), t("End"), t("Hours"), t("Status")]];
    shifts.forEach((s) => {
      const start = new Date(s.starts_at), end = new Date(s.ends_at);
      const hours = ((end.getTime() - start.getTime()) / 3600000).toFixed(2);
      rows.push([
        nameOf.get(s.employee_id) ?? s.employee_id,
        s.position || "",
        start.toLocaleDateString(tag),
        start.toLocaleTimeString(tag),
        end.toLocaleTimeString(tag),
        hours,
        s.published ? t("published") : t("draft"),
      ]);
    });
    downloadCsv(`shifts_${isoDate(range.start)}_${isoDate(addDays(range.end, -1))}.csv`, rows);
  };

  const exportHoursCsv = () => {
    const rows: (string | number)[][] = [[t("Employee"), t("Position"), t("Shifts"), t("Published"), t("Hours")]];
    perEmployee.forEach((e) => rows.push([e.name, e.position, e.shifts, e.published, (e.minutes / 60).toFixed(2)]));
    downloadCsv(`hours_${isoDate(range.start)}_${isoDate(addDays(range.end, -1))}.csv`, rows);
  };

  if (loading) return <div className="text-sm text-muted-foreground">{t("Loading…")}</div>;
  if (!canView) return <div className="text-sm text-muted-foreground">{t("You don't have access to this page.")}</div>;
  if (!companyId) return <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">{t("Join or create a company to see reports.")}</div>;

  const maxMinutes = Math.max(1, ...perEmployee.map((e) => e.minutes));

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold text-foreground">{t("Reports")}</h2>
          <p className="text-sm text-muted-foreground">{t("Hours, coverage, and time off for {range}.", { range: t(range.label).toLowerCase() })}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {(["this_week", "last_week", "this_month", "last_30"] as RangeKey[]).map((k) => (
            <Button key={k} size="sm" variant={rangeKey === k ? "default" : "outline"} onClick={() => setRangeKey(k)}>
              {t(rangeFor(k, weekStartDay).label)}
            </Button>
          ))}
        </div>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <StatTile icon={Clock} label={t("Scheduled hours")} value={(totalMinutes / 60).toFixed(1)} sub={totalShifts === 1 ? t("1 shift") : t("{n} shifts", { n: totalShifts })} />
        <StatTile icon={Users} label={t("Staff with shifts")} value={String(perEmployee.filter((e) => e.shifts > 0).length)} sub={t("{n} total", { n: members.length })} />
        <StatTile icon={CalendarOff} label={t("Time-off days")} value={String(timeOffSummary.approved)} sub={timeOffSummary.count === 1 ? t("1 request") : t("{n} requests", { n: timeOffSummary.count })} tone="muted" />
        <StatTile icon={AlertTriangle} label={t("Uncovered days")} value={String(emptyDays)} sub={draftShifts === 1 ? t("1 draft shift") : t("{n} draft shifts", { n: draftShifts })} tone={emptyDays > 0 ? "warning" : "success"} />
      </div>

      <Section title={t("Hours per employee")} action={
        <Button variant="outline" size="sm" onClick={exportHoursCsv} disabled={perEmployee.length === 0}>
          <Download className="mr-1.5 h-3.5 w-3.5" /> {t("Export CSV")}
        </Button>
      }>
        {shiftsQ.isLoading ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t("Loading…")}</p>
        ) : perEmployee.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t("No employees in this company yet.")}</p>
        ) : (
          <div className="space-y-2">
            {perEmployee.map((e) => {
              const hours = e.minutes / 60;
              const limit = overAt(e.id);
              const over = hours > limit;
              const pct = (e.minutes / maxMinutes) * 100;
              return (
                <div key={e.id} className="grid grid-cols-[1fr_auto] items-center gap-3">
                  <div>
                    <div className="flex items-baseline justify-between gap-3">
                      <span className="truncate text-sm font-medium text-foreground">{e.name}</span>
                      <span className="text-xs text-muted-foreground">{e.shifts === 1 ? t("1 shift") : t("{n} shifts", { n: e.shifts })} · {hours.toFixed(1)}h</span>
                    </div>
                    <div className="mt-1 h-2 w-full overflow-hidden rounded-full bg-secondary">
                      <div className="h-full rounded-full bg-primary transition-all" style={{ width: `${pct}%` }} />
                    </div>
                  </div>
                  <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${over ? "bg-warning/20 text-warning-foreground" : "bg-muted text-muted-foreground"}`}>
                    {over ? t("Over {n}h", { n: Math.round(limit) }) : `${hours.toFixed(0)}h`}
                  </span>
                </div>
              );
            })}
          </div>
        )}
      </Section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Section title={t("Coverage by day")}>
          {coverageGaps.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t("No data.")}</p>
          ) : (
            <ul className="divide-y divide-border">
              {coverageGaps.map((c) => (
                <li key={c.day.toISOString()} className="flex items-center justify-between py-2 text-sm">
                  <span className="text-foreground">{fmtDay(c.day, tag)}</span>
                  <span className={c.count === 0 ? "rounded-full bg-warning/20 px-2 py-0.5 text-xs font-medium text-warning-foreground" : "text-muted-foreground"}>
                    {c.count === 0 ? t("No coverage") : c.count === 1 ? t("1 shift") : t("{n} shifts", { n: c.count })}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title={t("Time off breakdown")}>
          {timeOff.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t("No time-off requests in this range.")}</p>
          ) : (
            <div className="space-y-4">
              <div className="grid grid-cols-3 gap-2 text-center text-xs">
                <div className="rounded-md bg-success-soft p-2"><div className="font-semibold text-success">{timeOffSummary.approved}</div><div className="text-muted-foreground">{t("Approved days")}</div></div>
                <div className="rounded-md bg-warning/20 p-2"><div className="font-semibold text-warning-foreground">{timeOffSummary.pending}</div><div className="text-muted-foreground">{t("Pending")}</div></div>
                <div className="rounded-md bg-muted p-2"><div className="font-semibold text-foreground">{timeOffSummary.denied}</div><div className="text-muted-foreground">{t("Denied")}</div></div>
              </div>
              <div>
                <p className="mb-2 text-xs uppercase tracking-wide text-muted-foreground">{t("By kind")}</p>
                <div className="space-y-1.5">
                  {Object.entries(timeOffSummary.byKind).sort((a, b) => b[1] - a[1]).map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between text-sm">
                      <span className="capitalize text-foreground">{k.replace(/_/g, " ")}</span>
                      <span className="text-muted-foreground">{v === 1 ? t("1 day") : t("{n} days", { n: v })}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </Section>
      </div>

      <Section title={t("All shifts in range")} action={
        <Button variant="outline" size="sm" onClick={exportShiftsCsv} disabled={shifts.length === 0}>
          <Download className="mr-1.5 h-3.5 w-3.5" /> {t("Export CSV")}
        </Button>
      }>
        {shifts.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t("No shifts scheduled in this range.")}</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr><th className="px-3 py-2">{t("Employee")}</th><th className="px-3 py-2">{t("Date")}</th><th className="px-3 py-2">{t("Time")}</th><th className="px-3 py-2">{t("Position")}</th><th className="px-3 py-2">{t("Status")}</th></tr>
              </thead>
              <tbody className="divide-y divide-border">
                {shifts.slice(0, 50).map((s) => {
                  const start = new Date(s.starts_at), end = new Date(s.ends_at);
                  return (
                    <tr key={s.id} className="text-foreground">
                      <td className="px-3 py-2">{nameOf.get(s.employee_id) ?? "—"}</td>
                      <td className="px-3 py-2 text-muted-foreground">{start.toLocaleDateString(tag)}</td>
                      <td className="px-3 py-2 text-muted-foreground">{start.toLocaleTimeString(tag ?? [], { hour: "numeric", minute: "2-digit" })} – {end.toLocaleTimeString(tag ?? [], { hour: "numeric", minute: "2-digit" })}</td>
                      <td className="px-3 py-2 text-muted-foreground">{s.position || "—"}</td>
                      <td className="px-3 py-2"><span className={s.published ? "rounded-full bg-success-soft px-2 py-0.5 text-xs text-success" : "rounded-full bg-warning/20 px-2 py-0.5 text-xs text-warning-foreground"}>{s.published ? t("Published") : t("Draft")}</span></td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {shifts.length > 50 && (
              <p className="mt-3 text-center text-xs text-muted-foreground">{t("Showing 50 of {n}. Export CSV for the full list.", { n: shifts.length })}</p>
            )}
          </div>
        )}
      </Section>
    </div>
  );
}

function StatTile({ icon: Icon, label, value, sub, tone = "primary" }: { icon: typeof BarChart3; label: string; value: string; sub?: string; tone?: "primary" | "success" | "warning" | "muted" }) {
  const map = {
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
        <div className={`grid h-10 w-10 place-items-center rounded-lg ${map[tone]}`}>
          <Icon className="h-5 w-5" />
        </div>
      </div>
    </div>
  );
}

function Section({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="rounded-xl border border-border bg-card shadow-[var(--shadow-card)]">
      <div className="flex items-center justify-between border-b border-border px-5 py-4">
        <h3 className="font-semibold text-foreground">{title}</h3>
        {action}
      </div>
      <div className="p-5">{children}</div>
    </div>
  );
}
