import { createFileRoute } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useManagedScope } from "@/lib/supervisor-scope";
import { Button } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import type { DateRange } from "react-day-picker";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";
import { CalendarOff, Plus, Loader2, Check, X, Clock, Trash2, Pencil } from "lucide-react";
import { localeTag, useT } from "@/lib/i18n";
import {
  ApprovalTrail, DecisionDialog, adminCanApprove, awaitsMe, useRequestApprovals, waitingSupervisors,
} from "@/components/request-approvals";
import { errorMessage } from "@/lib/error-message";
import { DeleteRowButton, useDeleteRequests } from "@/components/delete-requests";

export const Route = createFileRoute("/_authenticated/time-off")({
  component: TimeOffPage,
});

type Kind = "vacation" | "sick" | "family_leave" | "personal" | "training" | "other";

interface RequestRow {
  id: string;
  employee_id: string;
  company_id: string;
  start_date: string;
  end_date: string;
  kind: string;
  status: string;
  /** While pending: 'supervisors' or 'admin', whose answer it is waiting on. */
  approval_stage: "supervisors" | "admin" | null;
  note: string | null;
  created_at: string;
}

function fmtDate(s: string) {
  return new Date(s + "T00:00:00").toLocaleDateString(localeTag(), { month: "short", day: "numeric", year: "numeric" });
}
/** A timestamp's calendar date in this browser's zone, as YYYY-MM-DD. */
function localDate(iso: string) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function fmtShift(a: string, b: string) {
  const s = new Date(a), e = new Date(b);
  const t = (d: Date) => d.toLocaleTimeString(localeTag(), { hour: "numeric", minute: "2-digit" });
  return `${s.toLocaleDateString(localeTag(), { weekday: "short", month: "short", day: "numeric" })} ${t(s)}–${t(e)}`;
}
function days(a: string, b: string) {
  return Math.round((new Date(b).getTime() - new Date(a).getTime()) / 86400000) + 1;
}

/** Stored kinds and statuses stay English; these are the words shown for them. */
const KIND_WORD: Record<string, string> = { vacation: "Vacation", sick: "Sick", family_leave: "Family leave", personal: "Personal", training: "Training", other: "Other" };
const STATUS_WORD: Record<string, string> = { pending: "Pending", approved: "Approved", denied: "Denied", cancelled: "Cancelled" };

function TimeOffPage() {
  const t = useT("time");
  const { user, profile, primaryRole, loading } = useAuth();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const companyId = profile?.company_id ?? null;
  // Every supervisor of the employee approves first, then an admin gives the
  // final answer. The database decides who is on each request; see
  // 20261128120000_request_approval_chain.sql.
  const scope = useManagedScope();
  const isAdmin = primaryRole === "company_admin" || primaryRole === "super_admin";
  const canManage = isAdmin || scope.isSupervisor;
  const approvalsQ = useRequestApprovals("time_off", companyId);
  const approvalsOf = (id: string) => approvalsQ.data?.get(id);
  /** The admin's turn: no supervisor is left to answer (or there never was one). */
  const adminTurn = (r: RequestRow) => adminCanApprove(r.approval_stage, approvalsQ.data, r.id);
  /** Whether this viewer has a button to press on this request right now. */
  const canAct = (r: RequestRow) =>
    r.status === "pending" &&
    (isAdmin || (r.approval_stage === "supervisors" && awaitsMe(approvalsOf(r.id), user?.id)));

  const reqQ = useQuery({
    queryKey: ["time-off", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("time_off_requests")
        .select("*")
        .eq("company_id", companyId!)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as RequestRow[];
    },
  });

  const peopleQ = useQuery({
    queryKey: ["members-mini", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("company_members")
        .select("id, full_name")
        .eq("company_id", companyId!);
      if (error) throw error;
      return data ?? [];
    },
  });

  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    (peopleQ.data ?? []).forEach((p) => m.set(p.id, p.full_name || t("Unnamed")));
    return m;
  }, [peopleQ.data, t]);

  // The shifts each pending request would take someone off, so an admin sees
  // the gap an approval opens before they approve it rather than after.
  const pendingReqs = (reqQ.data ?? []).filter((r) => r.status === "pending");
  const shiftsQ = useQuery({
    queryKey: ["time-off-shifts", companyId, pendingReqs.map((r) => r.id).join(",")],
    enabled: !!companyId && canManage && pendingReqs.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("shifts")
        .select("id, employee_id, starts_at, ends_at")
        .eq("company_id", companyId!)
        .in("employee_id", [...new Set(pendingReqs.map((r) => r.employee_id))])
        .gt("ends_at", new Date().toISOString());
      if (error) throw error;
      return data ?? [];
    },
  });

  function shiftsCovered(r: RequestRow) {
    return (shiftsQ.data ?? []).filter((s) => {
      if (s.employee_id !== r.employee_id) return false;
      const start = localDate(s.starts_at), end = localDate(s.ends_at);
      return start <= r.end_date && end >= r.start_date;
    });
  }

  const [actionError, setActionError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // The request and answer the comment box is open for.
  const [deciding, setDeciding] = useState<{ r: RequestRow; approve: boolean } | null>(null);
  // The request the edit window is open for.
  const [editing, setEditing] = useState<RequestRow | null>(null);

  function refresh() {
    for (const key of ["time-off", "time-off-shifts", "shifts", "schedule-time-off", "request-approvals"]) {
      qc.invalidateQueries({ queryKey: [key] });
    }
  }

  /**
   * A supervisor's answer goes to supervisor_decide, which moves the request on
   * to an admin once every supervisor has approved. An admin's is final and
   * goes through decide_time_off, so approval and taking the person off their
   * shifts happen together.
   */
  const decideMut = useMutation({
    mutationFn: async ({ r, approve, comment }: { r: RequestRow; approve: boolean; comment: string }) => {
      const asSupervisor = !isAdmin;
      if (asSupervisor) {
        const { data, error } = await supabase.rpc("supervisor_decide", {
          _type: "time_off", _request: r.id, _approve: approve, _comment: comment || null,
        });
        if (error) throw error;
        return { approve, final: false, stage: data as string, opened: 0 };
      }
      const { data, error } = await supabase.rpc("decide_time_off", {
        _request: r.id, _approve: approve, _comment: comment || null,
      });
      if (error) throw error;
      return { approve, final: true, stage: "", opened: (data as number | null) ?? 0 };
    },
    onMutate: () => { setActionError(null); setNotice(null); },
    onSuccess: ({ approve, final, stage, opened }) => {
      setDeciding(null);
      if (!final && approve) {
        setNotice(
          stage === "admin"
            ? t("Approved. Every supervisor has approved, so it has gone to an admin for the final answer.")
            : t("Approved. It is still waiting on another supervisor."),
        );
      } else if (final && approve && opened > 0) {
        setNotice(
          opened === 1
            ? t("Approved. 1 shift is now open on the schedule for someone to pick up.")
            : t("Approved. {n} shifts are now open on the schedule for someone to pick up.", { n: opened }),
        );
      }
      refresh();
    },
    onError: (e: Error) => setActionError(e.message),
  });

  const cancelMut = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc("cancel_time_off", { _request: id });
      if (error) throw error;
    },
    onMutate: () => { setActionError(null); setNotice(null); },
    onSuccess: refresh,
    onError: (e: Error) => setActionError(e.message),
  });

  const busy = decideMut.isPending || cancelMut.isPending;

  const removal = useDeleteRequests("time_off", (deleted, asked) => {
    setActionError(null);
    setNotice(
      deleted === asked
        ? deleted === 1
          ? t("Deleted 1 request.")
          : t("Deleted {n} requests.", { n: deleted })
        : t("Deleted {n} of {m}. The rest are not yours to delete.", { n: deleted, m: asked }),
    );
    refresh();
  });

  if (loading) return <div className="text-sm text-muted-foreground">{t("Loading…")}</div>;
  if (!companyId) return <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">{t("Join a company to use time off.")}</div>;

  const all = (reqQ.data ?? []).filter(
    (r) =>
      !scope.isSupervisor ||
      r.employee_id === user?.id ||
      scope.manages(r.employee_id) ||
      !!approvalsOf(r.id)?.some((a) => a.approver_id === user?.id),
  );
  const mine = all.filter((r) => r.employee_id === user?.id);
  // Waiting on this viewer. An admin can answer any pending request, so all of
  // them count — including ones a supervisor has not got to yet.
  const pending = all.filter((r) => canAct(r));
  const visible = canManage ? all : mine;
  const nameFor = (id: string) => nameOf.get(id) ?? t("Admin");

  // What this viewer may delete; the database checks the same rules.
  // Denied or cancelled: the employee, their supervisor or an admin. Approved
  // or pending but already over: an admin only, since an approved one is part
  // of the person's timecards.
  const today = localDate(new Date().toISOString());
  const finished = (r: RequestRow) => r.status === "denied" || r.status === "cancelled";
  const pastAndOpen = (r: RequestRow) =>
    (r.status === "approved" || r.status === "pending") && r.end_date < today;
  const canDelete = (r: RequestRow) =>
    (finished(r) && (isAdmin || r.employee_id === user?.id || scope.manages(r.employee_id))) ||
    (isAdmin && pastAndOpen(r));
  const clearable = visible.filter((r) => finished(r) && canDelete(r));
  // Any request, whatever its answer: an admin, or a supervisor of the person.
  // The database (edit_time_off) checks the same and keeps Approve for admins.
  const canEdit = (r: RequestRow) => isAdmin || scope.manages(r.employee_id);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold text-foreground">{t("Time off")}</h2>
          <p className="text-sm text-muted-foreground">
            {canManage ? t("Review your team's requests. {n} pending.", { n: pending.length }) : t("Submit and track your time-off requests.")}
          </p>
        </div>
        <Button onClick={() => setOpen(true)}><Plus className="h-4 w-4" /> {t("New request")}</Button>
      </div>

      <div className="grid gap-4 sm:grid-cols-3">
        <Stat label={t("Pending")} value={pending.length} tone="warning" />
        <Stat label={t("Approved")} value={all.filter((r) => r.status === "approved").length} tone="success" />
        <Stat label={t("Denied")} value={all.filter((r) => r.status === "denied").length} tone="muted" />
      </div>

      <div className="rounded-xl border border-border bg-card shadow-[var(--shadow-card)]">
        {actionError && (
          <p className="border-b border-border bg-destructive/10 px-5 py-3 text-sm text-destructive">{actionError}</p>
        )}
        {notice && (
          <p className="border-b border-border bg-success-soft px-5 py-3 text-sm text-success">{notice}</p>
        )}
        <div className="flex items-center justify-between border-b border-border px-5 py-4">
          <h3 className="font-semibold text-foreground">{canManage ? t("All requests") : t("My requests")}</h3>
          {clearable.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                removal.ask({
                  ids: clearable.map((r) => r.id),
                  what:
                    clearable.length === 1
                      ? t("1 denied or cancelled request")
                      : t("{n} denied or cancelled requests", { n: clearable.length }),
                })
              }
            >
              <Trash2 className="h-4 w-4" /> {t("Clear old ({n})", { n: clearable.length })}
            </Button>
          )}
        </div>
        {reqQ.isLoading ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">{t("Loading…")}</p>
        ) : visible.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">{t("No requests yet.")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {visible.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-3 px-5 py-4">
                <div className="grid h-10 w-10 place-items-center rounded-lg bg-primary-soft text-primary">
                  <CalendarOff className="h-5 w-5" />
                </div>
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-medium text-foreground">
                    {nameOf.get(r.employee_id) ?? t("Member")} · <span className="capitalize text-muted-foreground">{t(KIND_WORD[r.kind] ?? r.kind)}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {fmtDate(r.start_date)} – {fmtDate(r.end_date)} · {days(r.start_date, r.end_date) === 1 ? t("1 day") : t("{n} days", { n: days(r.start_date, r.end_date) })}
                  </p>
                  {r.note && <p className="mt-1 text-xs text-muted-foreground italic">"{r.note}"</p>}
                  <ApprovalTrail approvals={approvalsOf(r.id)} nameOf={nameFor} pending={r.status === "pending"} />
                  {canAct(r) && shiftsCovered(r).length > 0 && (
                    <p className="mt-1 text-xs text-warning-foreground">
                      {t(
                        shiftsCovered(r).length === 1
                          ? "Scheduled for 1 shift in this range ({list}). Approving makes it an open shift."
                          : "Scheduled for {n} shifts in this range ({list}). Approving makes them open shifts.",
                        {
                          n: shiftsCovered(r).length,
                          list: shiftsCovered(r).map((s) => fmtShift(s.starts_at, s.ends_at)).join(", "),
                        },
                      )}
                    </p>
                  )}
                </div>
                <StatusBadge status={r.status} stage={adminTurn(r) ? "admin" : r.approval_stage} />
                {canAct(r) && (
                  <div className="flex gap-1">
                    {/* An admin's approval is the final answer, and they need not
                        wait for the supervisors; the dialog names who is skipped. */}
                    <Button size="sm" variant="outline" onClick={() => setDeciding({ r, approve: true })} disabled={busy}>
                      <Check className="h-4 w-4" /> {t("Approve")}
                    </Button>
                    <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" onClick={() => setDeciding({ r, approve: false })} disabled={busy}>
                      <X className="h-4 w-4" /> {t("Deny")}
                    </Button>
                  </div>
                )}
                {r.employee_id === user?.id && r.status === "pending" && !pastAndOpen(r) && (
                  <Button size="sm" variant="ghost" onClick={() => cancelMut.mutate(r.id)} disabled={busy}>{t("Cancel")}</Button>
                )}
                {canEdit(r) && (
                  <Button size="sm" variant="ghost" onClick={() => setEditing(r)} disabled={busy}>
                    <Pencil className="h-4 w-4" /> {t("Edit")}
                  </Button>
                )}
                {canDelete(r) && (
                  <DeleteRowButton
                    disabled={busy}
                    onClick={() =>
                      removal.ask({
                        ids: [r.id],
                        what: t("this request"),
                        warning:
                          r.status === "approved"
                            ? t("This time off was approved. Deleting it also removes it from {name}'s timecards.", {
                                name: nameFor(r.employee_id),
                              })
                            : undefined,
                      })
                    }
                  />
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <DecisionDialog
        open={!!deciding}
        approve={deciding?.approve ?? true}
        title={
          deciding
            ? deciding.approve
              ? isAdmin ? t("Give final approval") : t("Approve as supervisor")
              : t("Deny this request")
            : ""
        }
        description={
          deciding
            ? `${nameFor(deciding.r.employee_id)} · ${fmtDate(deciding.r.start_date)} – ${fmtDate(deciding.r.end_date)}. ` +
              (deciding.approve
                ? isAdmin
                  ? t("This is the final answer. The employee and their supervisors are told.") +
                    (waitingSupervisors(approvalsOf(deciding.r.id)).length > 0
                      ? " " +
                        t("Still waiting on {names} — approving now skips them.", {
                          names: waitingSupervisors(approvalsOf(deciding.r.id)).map(nameFor).join(", "),
                        })
                      : "")
                  : t("Once every supervisor has approved, it goes to an admin for the final answer.")
                : t("A denied request goes no further. The employee is told, with your comment."))
            : undefined
        }
        busy={decideMut.isPending}
        error={actionError}
        onCancel={() => { setDeciding(null); setActionError(null); }}
        onConfirm={(comment) => deciding && decideMut.mutate({ r: deciding.r, approve: deciding.approve, comment })}
      />

      {removal.dialog}

      <EditRequestDialog
        request={editing}
        name={editing ? nameFor(editing.employee_id) : ""}
        isAdmin={isAdmin}
        onClose={() => setEditing(null)}
        onSaved={(opened) => {
          setEditing(null);
          setActionError(null);
          setNotice(
            opened === 0
              ? t("Request updated.")
              : opened === 1
                ? t("Request updated. 1 shift is now open on the schedule for someone to pick up.")
                : t("Request updated. {n} shifts are now open on the schedule for someone to pick up.", { n: opened }),
          );
          refresh();
        }}
      />

      <NewRequestDialog
        open={open}
        onClose={() => setOpen(false)}
        userId={user!.id}
        companyId={companyId}
        onSaved={() => { setOpen(false); qc.invalidateQueries({ queryKey: ["time-off"] }); }}
      />
    </div>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone: "success" | "warning" | "muted" }) {
  const map = { success: "bg-success-soft text-success", warning: "bg-warning/20 text-warning-foreground", muted: "bg-muted text-muted-foreground" };
  return (
    <div className="rounded-xl border border-border bg-card p-5 shadow-[var(--shadow-card)]">
      <p className="text-sm text-muted-foreground">{label}</p>
      <div className="mt-2 flex items-center justify-between">
        <p className="text-2xl font-semibold text-foreground">{value}</p>
        <div className={`grid h-9 w-9 place-items-center rounded-lg ${map[tone]}`}><Clock className="h-4 w-4" /></div>
      </div>
    </div>
  );
}

function StatusBadge({ status, stage }: { status: string; stage: RequestRow["approval_stage"] }) {
  const t = useT("time");
  const styles: Record<string, string> = {
    pending: "bg-warning/20 text-warning-foreground",
    approved: "bg-success-soft text-success",
    denied: "bg-destructive/15 text-destructive",
    cancelled: "bg-muted text-muted-foreground",
  };
  const word =
    status === "pending" && stage === "supervisors"
      ? "Awaiting supervisors"
      : status === "pending" && stage === "admin"
        ? "Awaiting admin"
        : STATUS_WORD[status] ?? status;
  return <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${styles[status] ?? "bg-muted text-muted-foreground"}`}>{t(word)}</span>;
}

/**
 * Picked days folded into runs of consecutive dates, so Mon–Wed plus Friday is
 * two requests (Mon–Wed, Fri) rather than one that quietly covers Thursday.
 */
function toRuns(picked: Date[]): { start: string; end: string }[] {
  const keys = [...new Set(picked.map((d) => localDate(d.toISOString())))].sort();
  const runs: { start: string; end: string }[] = [];
  for (const k of keys) {
    const last = runs[runs.length - 1];
    if (last && days(last.end, k) === 2) last.end = k;
    else runs.push({ start: k, end: k });
  }
  return runs;
}

function NewRequestDialog({ open, onClose, userId, companyId, onSaved }: { open: boolean; onClose: () => void; userId: string; companyId: string; onSaved: () => void }) {
  const t = useT("time");
  const [mode, setMode] = useState<"days" | "range">("days");
  const [picked, setPicked] = useState<Date[]>([]);
  const [range, setRange] = useState<DateRange | undefined>();
  const [kind, setKind] = useState<Kind>("vacation");
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const runs = useMemo(() => {
    if (mode === "days") return toRuns(picked);
    if (!range?.from) return [];
    const s = localDate(range.from.toISOString());
    return [{ start: s, end: range.to ? localDate(range.to.toISOString()) : s }];
  }, [mode, picked, range]);
  const dayCount = runs.reduce((n, r) => n + days(r.start, r.end), 0);

  function reset() {
    setPicked([]); setRange(undefined); setKind("vacation"); setNote(""); setErr(null);
  }

  const submit = useMutation({
    mutationFn: async () => {
      if (runs.length === 0) throw new Error(t("Pick at least one day"));
      const { error } = await supabase.from("time_off_requests").insert(
        runs.map((r) => ({
          employee_id: userId,
          company_id: companyId,
          start_date: r.start,
          end_date: r.end,
          kind,
          note: note.trim() || null,
        })),
      );
      if (error) throw error;
    },
    onSuccess: () => {
      reset();
      onSaved();
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Request time off")}</DialogTitle>
          <DialogDescription>{t("Pick the days you need off. Your supervisors review it first, then a company admin gives the final answer.")}</DialogDescription>
        </DialogHeader>
        <div className="max-h-[70vh] space-y-4 overflow-y-auto py-2">
          <div className="space-y-2">
            <div className="inline-flex rounded-lg bg-secondary p-1">
              {([["days", "Pick days"], ["range", "Date range"]] as const).map(([m, label]) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setMode(m)}
                  className={`rounded-md px-3 py-1.5 text-xs font-semibold transition-colors ${mode === m ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"}`}
                >
                  {t(label)}
                </button>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">
              {mode === "days"
                ? t("Tap each day you need off — they don't have to be next to each other.")
                : t("Tap the first day, then the last day.")}
            </p>
            <div className="flex justify-center rounded-lg border border-border">
              {mode === "days" ? (
                <Calendar mode="multiple" selected={picked} onSelect={(d) => setPicked(d ?? [])} />
              ) : (
                <Calendar mode="range" selected={range} onSelect={setRange} />
              )}
            </div>
            {runs.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-medium text-foreground">
                  {dayCount === 1 ? t("1 day:") : t("{n} days:", { n: dayCount })}
                </span>
                {runs.map((r) => (
                  <span key={r.start} className="rounded-full bg-primary-soft px-2 py-0.5 text-xs text-primary">
                    {r.start === r.end ? fmtDate(r.start) : `${fmtDate(r.start)} – ${fmtDate(r.end)}`}
                  </span>
                ))}
              </div>
            )}
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="k">{t("Type")}</Label>
            <select id="k" value={kind} onChange={(e) => setKind(e.target.value as Kind)} className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm">
              <option value="vacation">{t("Vacation")}</option>
              <option value="sick">{t("Sick")}</option>
              <option value="family_leave">{t("Family leave")}</option>
              <option value="personal">{t("Personal")}</option>
              <option value="training">{t("Training")}</option>
              <option value="other">{t("Other")}</option>
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="n">{t("Note (optional)")}</Label>
            <Textarea id="n" value={note} onChange={(e) => setNote(e.target.value)} placeholder={t("Anything your manager should know?")} rows={3} />
          </div>
          {err && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t("Cancel")}</Button>
          <Button type="button" onClick={() => submit.mutate()} disabled={submit.isPending}>
            {submit.isPending && <Loader2 className="h-4 w-4 animate-spin" />} {t("Submit")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Change a request's days, type, note or answer, whatever its status. Goes
 * through edit_time_off, which opens the person's shifts in the new days when
 * the result is approved (20261223120000_edit_answered_requests.sql).
 */
function EditRequestDialog({ request, name, isAdmin, onClose, onSaved }: {
  request: RequestRow | null; name: string; isAdmin: boolean;
  onClose: () => void; onSaved: (opened: number) => void;
}) {
  return (
    <Dialog open={!!request} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {/* Keyed so the form starts from this request each time it opens. */}
        {request && (
          <EditRequestForm key={request.id} request={request} name={name} isAdmin={isAdmin} onClose={onClose} onSaved={onSaved} />
        )}
      </DialogContent>
    </Dialog>
  );
}

function EditRequestForm({ request, name, isAdmin, onClose, onSaved }: {
  request: RequestRow; name: string; isAdmin: boolean;
  onClose: () => void; onSaved: (opened: number) => void;
}) {
  const t = useT("time");
  const [range, setRange] = useState<DateRange | undefined>({
    from: new Date(request.start_date + "T00:00:00"),
    to: new Date(request.end_date + "T00:00:00"),
  });
  const [kind, setKind] = useState(request.kind);
  const [note, setNote] = useState(request.note ?? "");
  const [status, setStatus] = useState(request.status);
  const [err, setErr] = useState<string | null>(null);

  const start = range?.from ? localDate(range.from.toISOString()) : null;
  const end = range?.from ? localDate((range.to ?? range.from).toISOString()) : null;

  // Pending only while it still is; Approved is an admin's answer, unless it
  // already was one (then a supervisor may keep it while fixing the dates).
  const statuses = [
    ...(request.status === "pending" ? ["pending"] : []),
    ...(isAdmin || request.status === "approved" ? ["approved"] : []),
    "denied",
    "cancelled",
  ];

  const willOpenShifts =
    status === "approved" &&
    (request.status !== "approved" || start !== request.start_date || end !== request.end_date);

  const save = useMutation({
    mutationFn: async () => {
      if (!start || !end) throw new Error(t("Pick at least one day"));
      const { data, error } = await supabase.rpc("edit_time_off", {
        _request: request.id, _start: start, _end: end, _kind: kind,
        _note: note.trim() || null, _status: status,
      });
      if (error) throw error;
      return (data as number | null) ?? 0;
    },
    onSuccess: onSaved,
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("Edit time off")}</DialogTitle>
        <DialogDescription>{t("{name}'s request. You can change it whether or not it has been answered.", { name })}</DialogDescription>
      </DialogHeader>
      <div className="max-h-[70vh] space-y-4 overflow-y-auto py-2">
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">{t("Tap the first day, then the last day.")}</p>
          <div className="flex justify-center rounded-lg border border-border">
            <Calendar mode="range" selected={range} onSelect={setRange} defaultMonth={range?.from} />
          </div>
          {start && end && (
            <p className="text-xs font-medium text-foreground">
              {start === end ? fmtDate(start) : `${fmtDate(start)} – ${fmtDate(end)}`} ·{" "}
              {days(start, end) === 1 ? t("1 day") : t("{n} days", { n: days(start, end) })}
            </p>
          )}
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-1.5">
            <Label htmlFor="ek">{t("Type")}</Label>
            <select id="ek" value={kind} onChange={(e) => setKind(e.target.value)} className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm">
              {Object.entries(KIND_WORD).map(([k, w]) => (<option key={k} value={k}>{t(w)}</option>))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="es">{t("Status")}</Label>
            <select id="es" value={status} onChange={(e) => setStatus(e.target.value)} className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm">
              {statuses.map((st) => (<option key={st} value={st}>{t(STATUS_WORD[st])}</option>))}
            </select>
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="en">{t("Note (optional)")}</Label>
          <Textarea id="en" value={note} onChange={(e) => setNote(e.target.value)} rows={3} />
        </div>
        {willOpenShifts && (
          <p className="rounded-md bg-warning/20 px-3 py-2 text-xs text-warning-foreground">
            {t("Saving takes {name} off any shifts in these days; they become open shifts.", { name })}
          </p>
        )}
        {request.status === "approved" && status !== "approved" && (
          <p className="rounded-md bg-muted px-3 py-2 text-xs text-muted-foreground">
            {t("Shifts opened when this was approved are not given back. Reassign them on the schedule if needed.")}
          </p>
        )}
        {err && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>{t("Cancel")}</Button>
        <Button type="button" onClick={() => { setErr(null); save.mutate(); }} disabled={save.isPending}>
          {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} {t("Save")}
        </Button>
      </DialogFooter>
    </>
  );
}
