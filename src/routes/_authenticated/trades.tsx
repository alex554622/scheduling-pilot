import { createFileRoute } from "@tanstack/react-router";
import { sortByLastName } from "@/lib/names";
import { useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useStaffVisibility } from "@/lib/staff-visibility";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from "@/components/ui/dialog";
import { RefreshCw, Plus, Loader2, Check, X, ArrowRight, Trash2, Pencil } from "lucide-react";
import { localeTag, useT } from "@/lib/i18n";
import {
  ApprovalTrail, DecisionDialog, adminCanApprove, awaitsMe, useRequestApprovals, waitingSupervisors,
} from "@/components/request-approvals";
import { errorMessage } from "@/lib/error-message";
import { useManagedScope } from "@/lib/supervisor-scope";
import { DeleteRowButton, useDeleteRequests } from "@/components/delete-requests";

export const Route = createFileRoute("/_authenticated/trades")({
  component: TradesPage,
});

interface Trade {
  id: string;
  shift_id: string;
  to_shift_id: string | null;
  from_employee_id: string;
  to_employee_id: string;
  status: string;
  /** While 'pending_supervisor': 'supervisors' or 'admin', whose answer it is waiting on. */
  approval_stage: "supervisors" | "admin" | null;
  company_id: string;
  created_at: string;
}
interface ShiftRow {
  id: string;
  employee_id: string;
  starts_at: string;
  ends_at: string;
  position: string;
  published: boolean;
}

function fmtRange(a: string, b: string) {
  const s = new Date(a), e = new Date(b);
  const tag = localeTag();
  return `${s.toLocaleDateString(tag, { month: "short", day: "numeric" })} · ${s.toLocaleTimeString(tag, { hour: "numeric", minute: "2-digit" })} – ${e.toLocaleTimeString(tag, { hour: "numeric", minute: "2-digit" })}`;
}

function TradesPage() {
  // Not `t`: the trade rows below are mapped as `t`.
  const tx = useT("time");
  const { user, profile, primaryRole, loading } = useAuth();
  const staff = useStaffVisibility();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const companyId = profile?.company_id ?? null;
  const canAdminister = primaryRole === "company_admin" || primaryRole === "super_admin";
  const scope = useManagedScope();
  // After the teammate accepts, every supervisor of either person approves,
  // then an admin gives the final answer (20261128120000_request_approval_chain.sql).
  const approvalsQ = useRequestApprovals("shift_trade", companyId);
  const approvalsOf = (id: string) => approvalsQ.data?.get(id);
  const [deciding, setDeciding] = useState<{ trade: Trade; approve: boolean } | null>(null);
  // The trade the edit window is open for.
  const [editing, setEditing] = useState<Trade | null>(null);

  const tradesQ = useQuery({
    queryKey: ["trades", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("shift_trades")
        .select("*")
        .eq("company_id", companyId!)
        .order("created_at", { ascending: false });
      if (error) throw error;
      return (data ?? []) as Trade[];
    },
  });

  const shiftsQ = useQuery({
    queryKey: ["trades-shifts", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("shifts")
        .select("id, employee_id, starts_at, ends_at, position, published")
        .eq("company_id", companyId!)
        .gte("starts_at", new Date().toISOString())
        .order("starts_at");
      if (error) throw error;
      return (data ?? []) as ShiftRow[];
    },
  });

  const peopleQ = useQuery({
    queryKey: ["members-mini", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("company_members")
        .select("id, full_name")
        .eq("company_id", companyId!)
        .order("full_name");
      if (error) throw error;
      return sortByLastName(data ?? [], (m) => m.full_name);
    },
  });

  const shiftById = useMemo(() => {
    const m = new Map<string, ShiftRow>();
    (shiftsQ.data ?? []).forEach((s) => m.set(s.id, s));
    return m;
  }, [shiftsQ.data]);
  const nameOf = useMemo(() => {
    const m = new Map<string, string>();
    (peopleQ.data ?? []).forEach((p) => m.set(p.id, p.full_name || tx("Unnamed")));
    return m;
  }, [peopleQ.data, tx]);

  const [actionError, setActionError] = useState<string | null>(null);

  function refreshAll() {
    setActionError(null);
    for (const key of ["trades", "shifts", "trades-shifts", "request-approvals"]) {
      qc.invalidateQueries({ queryKey: [key] });
    }
  }

  /**
   * Every state change goes through a database function now. Approval used to
   * be two writes from this browser — flip the status, then move the shift —
   * which could leave a trade marked approved with the roster unchanged.
   */
  const respondMut = useMutation({
    mutationFn: async ({ id, accept }: { id: string; accept: boolean }) => {
      const { error } = await supabase.rpc("respond_to_trade", { _trade: id, _accept: accept });
      if (error) throw error;
    },
    onSuccess: refreshAll,
    onError: (e: Error) => setActionError(e.message),
  });

  /** A supervisor's answer, or an admin's final one. */
  const approveMut = useMutation({
    mutationFn: async ({ id, approve, comment }: { id: string; approve: boolean; comment: string }) => {
      const { error } = canAdminister
        ? await supabase.rpc("approve_trade", { _trade: id, _approve: approve, _comment: comment || null })
        : await supabase.rpc("supervisor_decide", {
            _type: "shift_trade", _request: id, _approve: approve, _comment: comment || null,
          });
      if (error) throw error;
    },
    onMutate: () => setActionError(null),
    onSuccess: () => { setDeciding(null); refreshAll(); },
    onError: (e: Error) => setActionError(e.message),
  });

  const cancelMut = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("shift_trades").update({ status: "cancelled" }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: refreshAll,
    onError: (e: Error) => setActionError(e.message),
  });

  const busy = respondMut.isPending || approveMut.isPending || cancelMut.isPending;

  const [notice, setNotice] = useState<string | null>(null);
  const removal = useDeleteRequests("shift_trade", (deleted, asked) => {
    setNotice(
      deleted === asked
        ? deleted === 1
          ? tx("Deleted 1 trade.")
          : tx("Deleted {n} trades.", { n: deleted })
        : tx("Deleted {n} of {m}. The rest are not yours to delete.", { n: deleted, m: asked }),
    );
    refreshAll();
  });

  if (loading) return <div className="text-sm text-muted-foreground">{tx("Loading…")}</div>;
  if (!companyId) return <div className="rounded-xl border border-border bg-card p-6 text-sm text-muted-foreground">{tx("Join a company to use shift trades.")}</div>;

  const trades = tradesQ.data ?? [];
  // Old: answered one way or the other, or its shift has passed. Either
  // person, a supervisor of either, or an admin may delete it. Deleting an
  // approved trade moves no shifts back; the approval already moved them.
  const isOld = (tr: Trade) =>
    ["declined", "denied", "cancelled", "approved"].includes(tr.status) ||
    (!shiftsQ.isLoading && !shiftById.has(tr.shift_id));
  const canDelete = (tr: Trade) =>
    isOld(tr) &&
    (canAdminister ||
      tr.from_employee_id === user?.id ||
      tr.to_employee_id === user?.id ||
      scope.manages(tr.from_employee_id) ||
      scope.manages(tr.to_employee_id));
  const clearable = trades.filter(canDelete);
  // Any trade, whatever its answer: an admin, or a supervisor of either person.
  // The database (edit_trade) checks the same and keeps Approve for admins.
  const canEdit = (tr: Trade) =>
    canAdminister || scope.manages(tr.from_employee_id) || scope.manages(tr.to_employee_id);
  const myShifts = (shiftsQ.data ?? []).filter((s) => s.employee_id === user?.id && s.published);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-2xl font-semibold text-foreground">{tx("Shift trades")}</h2>
          <p className="text-sm text-muted-foreground">{tx("Propose a swap with a teammate. They accept, your supervisors approve, then a company admin gives the final answer.")}</p>
        </div>
        <Button onClick={() => setOpen(true)} disabled={myShifts.length === 0}>
          <Plus className="h-4 w-4" /> {tx("Propose trade")}
        </Button>
      </div>

      {/* Without this the button is simply greyed out with no reason given,
          which reads as broken rather than "there's nothing to trade yet". */}
      {!shiftsQ.isLoading && myShifts.length === 0 && (
        <p className="rounded-xl border border-border bg-muted/30 px-4 py-3 text-sm text-muted-foreground">
          {tx("You have no upcoming published shifts, so there's nothing to trade yet. Shifts appear here once a manager builds the schedule and posts it.")}
        </p>
      )}

      <div className="rounded-xl border border-border bg-card shadow-[var(--shadow-card)]">
        {actionError && (
          <p className="border-b border-border bg-destructive/10 px-5 py-3 text-sm text-destructive">{actionError}</p>
        )}
        {notice && (
          <p className="border-b border-border bg-success-soft px-5 py-3 text-sm text-success">{notice}</p>
        )}
        <div className="flex items-center justify-between gap-2 border-b border-border px-5 py-4">
          <h3 className="font-semibold text-foreground">{tx("All trade requests")}</h3>
          {clearable.length > 0 && (
            <Button
              size="sm"
              variant="outline"
              disabled={busy}
              onClick={() =>
                removal.ask({
                  ids: clearable.map((tr) => tr.id),
                  what:
                    clearable.length === 1
                      ? tx("1 old trade")
                      : tx("{n} old trades", { n: clearable.length }),
                })
              }
            >
              <Trash2 className="h-4 w-4" /> {tx("Clear old ({n})", { n: clearable.length })}
            </Button>
          )}
        </div>
        {tradesQ.isLoading ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">{tx("Loading…")}</p>
        ) : trades.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-muted-foreground">{tx("No trade requests yet.")}</p>
        ) : (
          <ul className="divide-y divide-border">
            {trades.map((t) => {
              const shift = shiftById.get(t.shift_id);
              const returnShift = t.to_shift_id ? shiftById.get(t.to_shift_id) : null;
              const isFrom = t.from_employee_id === user?.id;
              const isTo = t.to_employee_id === user?.id;
              const canEmployeeAct = isTo && t.status === "pending_employee";
              // "pending_supervisor" means accepted and in the approval chain;
              // approval_stage says whether supervisors or an admin are next.
              const inChain = t.status === "pending_supervisor";
              const canSupervisorAct =
                !canAdminister && inChain && t.approval_stage === "supervisors" && awaitsMe(approvalsOf(t.id), user?.id);
              const canAdminAct = canAdminister && inChain;
              // An admin gives the final answer at any point, without waiting for
              // the supervisors; the dialog names who is skipped.
              const adminTurn = inChain && adminCanApprove(t.approval_stage, approvalsQ.data, t.id);
              const canApprove = canSupervisorAct || canAdminAct;
              const canDeny = canSupervisorAct || canAdminAct;
              return (
                <li key={t.id} className="flex flex-wrap items-center gap-4 px-5 py-4">
                  <div className="grid h-10 w-10 place-items-center rounded-lg bg-primary-soft text-primary">
                    <RefreshCw className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium text-foreground">
                      {nameOf.get(t.from_employee_id) ?? tx("Member")} <ArrowRight className="inline h-3 w-3 text-muted-foreground" /> {nameOf.get(t.to_employee_id) ?? tx("Member")}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {tx("Gives:")} {shift ? `${fmtRange(shift.starts_at, shift.ends_at)}${shift.position ? " · " + shift.position : ""}` : tx("Shift no longer available")}
                    </p>
                    {/* Only a two-way swap has a return leg; a hand-off has none. */}
                    {t.to_shift_id && (
                      <p className="text-xs text-muted-foreground">
                        {tx("Takes:")} {returnShift ? `${fmtRange(returnShift.starts_at, returnShift.ends_at)}${returnShift.position ? " · " + returnShift.position : ""}` : tx("Shift no longer available")}
                      </p>
                    )}
                    <ApprovalTrail
                      approvals={approvalsOf(t.id)}
                      nameOf={(id) => nameOf.get(id) ?? tx("Admin")}
                      pending={inChain}
                    />
                  </div>
                  <TradeBadge status={t.status} stage={adminTurn ? "admin" : t.approval_stage} />
                  {canEmployeeAct && (
                    <div className="flex gap-1">
                      <Button size="sm" variant="outline" disabled={busy} onClick={() => respondMut.mutate({ id: t.id, accept: true })}>
                        <Check className="h-4 w-4" /> {tx("Accept")}
                      </Button>
                      <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => respondMut.mutate({ id: t.id, accept: false })}>
                        <X className="h-4 w-4" /> {tx("Decline")}
                      </Button>
                    </div>
                  )}
                  {canDeny && (
                    <div className="flex gap-1">
                      {canApprove && (
                        <Button size="sm" variant="outline" disabled={busy} onClick={() => setDeciding({ trade: t, approve: true })}>
                          <Check className="h-4 w-4" /> {tx("Approve")}
                        </Button>
                      )}
                      <Button size="sm" variant="ghost" className="text-destructive hover:text-destructive" disabled={busy} onClick={() => setDeciding({ trade: t, approve: false })}>
                        <X className="h-4 w-4" /> {tx("Deny")}
                      </Button>
                    </div>
                  )}
                  {isFrom && (t.status === "pending_employee" || inChain) && (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => cancelMut.mutate(t.id)}>{tx("Cancel")}</Button>
                  )}
                  {canEdit(t) && (
                    <Button size="sm" variant="ghost" disabled={busy} onClick={() => setEditing(t)}>
                      <Pencil className="h-4 w-4" /> {tx("Edit")}
                    </Button>
                  )}
                  {canDelete(t) && (
                    <DeleteRowButton
                      disabled={busy}
                      onClick={() => removal.ask({ ids: [t.id], what: tx("this trade") })}
                    />
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <DecisionDialog
        open={!!deciding}
        approve={deciding?.approve ?? true}
        title={
          deciding
            ? deciding.approve
              ? canAdminister ? tx("Give final approval") : tx("Approve as supervisor")
              : tx("Deny this trade")
            : ""
        }
        description={
          deciding
            ? `${nameOf.get(deciding.trade.from_employee_id) ?? tx("Member")} → ${nameOf.get(deciding.trade.to_employee_id) ?? tx("Member")}. ` +
              (deciding.approve
                ? canAdminister
                  ? tx("This is the final answer: the shifts move now, and both people and their supervisors are told.") +
                    (waitingSupervisors(approvalsOf(deciding.trade.id)).length > 0
                      ? " " +
                        tx("Still waiting on {names} — approving now skips them.", {
                          names: waitingSupervisors(approvalsOf(deciding.trade.id))
                            .map((id) => nameOf.get(id) ?? tx("Member"))
                            .join(", "),
                        })
                      : "")
                  : tx("Once every supervisor has approved, it goes to an admin for the final answer.")
                : tx("A denied trade goes no further. Both people are told, with your comment."))
            : undefined
        }
        busy={approveMut.isPending}
        error={actionError}
        onCancel={() => { setDeciding(null); setActionError(null); }}
        onConfirm={(comment) =>
          deciding && approveMut.mutate({ id: deciding.trade.id, approve: deciding.approve, comment })
        }
      />

      {removal.dialog}

      <EditTradeDialog
        trade={editing}
        label={
          editing
            ? `${nameOf.get(editing.from_employee_id) ?? tx("Member")} → ${nameOf.get(editing.to_employee_id) ?? tx("Member")}`
            : ""
        }
        canApprove={canAdminister}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
          setNotice(tx("Trade updated."));
          refreshAll();
        }}
      />

      <ProposeTradeDialog
        open={open}
        onClose={() => setOpen(false)}
        userId={user!.id}
        companyId={companyId}
        myShifts={myShifts}
        allShifts={shiftsQ.data ?? []}
        /* Someone an employee can't see on the schedule isn't someone they can
           offer a shift to either, so the picker drops them too. */
        teammates={staff.visible(
          (peopleQ.data ?? []).filter((p) => p.id !== user?.id),
          (p) => p.id,
          "schedule",
        )}
        onSaved={() => { setOpen(false); qc.invalidateQueries({ queryKey: ["trades"] }); }}
      />
    </div>
  );
}

function TradeBadge({ status, stage }: { status: string; stage: Trade["approval_stage"] }) {
  const t = useT("time");
  const map: Record<string, [string, string]> = {
    pending_employee: ["bg-warning/20 text-warning-foreground", "Awaiting teammate"],
    pending_supervisor: [
      "bg-primary-soft text-primary",
      stage === "supervisors" ? "Awaiting supervisors" : "Awaiting admin",
    ],
    declined: ["bg-muted text-muted-foreground", "Declined"],
    approved: ["bg-success-soft text-success", "Approved"],
    denied: ["bg-destructive/15 text-destructive", "Denied"],
    cancelled: ["bg-muted text-muted-foreground", "Cancelled"],
  };
  const [cls, label] = map[status] ?? ["bg-muted text-muted-foreground", status];
  return <span className={`rounded-full px-2.5 py-1 text-xs font-medium ${cls}`}>{t(label)}</span>;
}

/** Words for the statuses an edit can set; the rest are shown by TradeBadge. */
const EDIT_STATUS_WORD: Record<string, string> = { approved: "Approved", denied: "Denied", cancelled: "Cancelled" };

/**
 * Change a trade's answer, whatever it is now. Goes through edit_trade, which
 * swaps the shifts when it becomes approved and swaps them back when an
 * approved one is denied or cancelled (20261223120000_edit_answered_requests.sql).
 */
function EditTradeDialog({ trade, label, canApprove, onClose, onSaved }: {
  trade: Trade | null; label: string; canApprove: boolean;
  onClose: () => void; onSaved: () => void;
}) {
  const t = useT("time");
  const [status, setStatus] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [forId, setForId] = useState<string | null>(null);
  // Start from the trade's own answer each time the window opens on one.
  if (trade && trade.id !== forId) {
    setForId(trade.id);
    setStatus(EDIT_STATUS_WORD[trade.status] ? trade.status : "");
    setErr(null);
  }
  if (!trade && forId) setForId(null);

  const statuses = Object.keys(EDIT_STATUS_WORD).filter(
    (st) => st !== "approved" || canApprove || trade?.status === "approved",
  );

  const save = useMutation({
    mutationFn: async () => {
      if (!trade || !status) throw new Error(t("Pick a status"));
      const { error } = await supabase.rpc("edit_trade", { _trade: trade.id, _status: status });
      if (error) throw error;
    },
    onSuccess: onSaved,
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  return (
    <Dialog open={!!trade} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Edit trade")}</DialogTitle>
          <DialogDescription>{label}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="ets">{t("Status")}</Label>
            <select id="ets" value={status} onChange={(e) => setStatus(e.target.value)} className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm">
              {!status && <option value="">{t("Select a status…")}</option>}
              {statuses.map((st) => (<option key={st} value={st}>{t(EDIT_STATUS_WORD[st])}</option>))}
            </select>
          </div>
          {trade && status === "approved" && trade.status !== "approved" && (
            <p className="rounded-md bg-warning/20 px-3 py-2 text-xs text-warning-foreground">
              {t("Saving swaps the shifts now.")}
            </p>
          )}
          {trade && trade.status === "approved" && status && status !== "approved" && (
            <p className="rounded-md bg-warning/20 px-3 py-2 text-xs text-warning-foreground">
              {t("Saving swaps the shifts back for any that haven't ended yet.")}
            </p>
          )}
          {err && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t("Cancel")}</Button>
          <Button
            type="button"
            onClick={() => { setErr(null); save.mutate(); }}
            disabled={save.isPending || !status || status === trade?.status}
          >
            {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />} {t("Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ProposeTradeDialog({ open, onClose, userId, companyId, myShifts, allShifts, teammates, onSaved }: {
  open: boolean; onClose: () => void; userId: string; companyId: string;
  myShifts: ShiftRow[]; allShifts: ShiftRow[];
  teammates: { id: string; full_name: string }[]; onSaved: () => void;
}) {
  const t = useT("time");
  const [shiftId, setShiftId] = useState("");
  const [toId, setToId] = useState("");
  const [toShiftId, setToShiftId] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const theirShifts = allShifts.filter((s) => s.employee_id === toId && s.published);

  const submit = useMutation({
    mutationFn: async () => {
      if (!shiftId || !toId) throw new Error(t("Pick a shift and a teammate"));
      const { error } = await supabase.from("shift_trades").insert({
        shift_id: shiftId,
        from_employee_id: userId,
        to_employee_id: toId,
        to_shift_id: toShiftId || null,
        company_id: companyId,
        status: "pending_employee",
      });
      if (error) throw error;
    },
    onSuccess: () => { setShiftId(""); setToId(""); setToShiftId(""); setErr(null); onSaved(); },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  return (
    <Dialog open={open} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("Propose a shift trade")}</DialogTitle>
          <DialogDescription>{t("Pick one of your published shifts and who you want to trade with. Optionally take one of theirs in return.")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="sh">{t("Your shift to trade away")}</Label>
            <select id="sh" value={shiftId} onChange={(e) => setShiftId(e.target.value)} className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm">
              <option value="">{t("Select a shift…")}</option>
              {myShifts.map((s) => (
                <option key={s.id} value={s.id}>{fmtRange(s.starts_at, s.ends_at)}{s.position ? ` · ${s.position}` : ""}</option>
              ))}
            </select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="to">{t("Trade with")}</Label>
            <select
              id="to"
              value={toId}
              onChange={(e) => { setToId(e.target.value); setToShiftId(""); }}
              className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
            >
              <option value="">{t("Select teammate…")}</option>
              {teammates.map((p) => (<option key={p.id} value={p.id}>{p.full_name || t("Unnamed")}</option>))}
            </select>
          </div>

          {/* Optional second leg. Leaving it blank is a straight hand-off —
              they cover your shift and give nothing up. */}
          {toId && (
            <div className="space-y-1.5">
              <Label htmlFor="toshift">{t("Take their shift in return (optional)")}</Label>
              <select
                id="toshift"
                value={toShiftId}
                onChange={(e) => setToShiftId(e.target.value)}
                className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                disabled={theirShifts.length === 0}
              >
                <option value="">
                  {theirShifts.length === 0 ? t("They have no upcoming shifts") : t("Nothing — just cover mine")}
                </option>
                {theirShifts.map((s) => (
                  <option key={s.id} value={s.id}>{fmtRange(s.starts_at, s.ends_at)}{s.position ? ` · ${s.position}` : ""}</option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                {t("Pick one to make it a straight swap; leave it blank to just hand yours over.")}
              </p>
            </div>
          )}
          {err && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t("Cancel")}</Button>
          <Button type="button" onClick={() => submit.mutate()} disabled={submit.isPending}>
            {submit.isPending && <Loader2 className="h-4 w-4 animate-spin" />} {t("Send request")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
