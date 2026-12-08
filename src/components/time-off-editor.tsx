import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CalendarX, Loader2, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { MARKABLE_TIME_OFF } from "@/components/mark-time-off";
import { useLocaleTag, useT } from "@/lib/i18n";
import { errorMessage } from "@/lib/error-message";
import { toDayString } from "@/lib/day-string";

/** A tapped day of someone's time off on the schedule. */
export interface TimeOffTarget {
  requestId: string;
  memberName: string;
  day: Date;
}

interface RequestRow {
  id: string;
  start_date: string;
  end_date: string;
  kind: string;
  note: string | null;
  status: string;
}

/** YYYY-MM-DD plus or minus whole days. */
function shiftDay(d: string, by: number) {
  const x = new Date(d + "T00:00:00");
  x.setDate(x.getDate() + by);
  return toDayString(x);
}

/**
 * Change or remove time off straight from the schedule, approved or not:
 * its days, type and note (`edit_time_off`), one day out of it
 * (`remove_time_off_day`, which splits the range when the day is in the
 * middle), or all of it (cancelled through `edit_time_off`). The database
 * checks who may, writes the audit log and tells the person.
 */
export function TimeOffEditor({
  target,
  onClose,
}: {
  target: TimeOffTarget | null;
  onClose: () => void;
}) {
  return (
    <Dialog open={!!target} onOpenChange={(o) => !o && onClose()}>
      <DialogContent>
        {target && (
          <TimeOffEditorBody
            key={`${target.requestId}-${toDayString(target.day)}`}
            target={target}
            onClose={onClose}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function TimeOffEditorBody({ target, onClose }: { target: TimeOffTarget; onClose: () => void }) {
  const t = useT("schedule");
  const q = useQuery({
    queryKey: ["time-off-request", target.requestId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("time_off_requests")
        .select("id, start_date, end_date, kind, note, status")
        .eq("id", target.requestId)
        .single();
      if (error) throw error;
      return data as RequestRow;
    },
  });

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("Edit time off")}</DialogTitle>
        <DialogDescription>{target.memberName}</DialogDescription>
      </DialogHeader>
      {q.isLoading ? (
        <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> {t("Loading…")}
        </p>
      ) : q.error || !q.data ? (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {q.error ? errorMessage(q.error) : t("This time off is no longer there.")}
        </p>
      ) : (
        <TimeOffEditorForm request={q.data} target={target} onClose={onClose} />
      )}
    </>
  );
}

function TimeOffEditorForm({
  request,
  target,
  onClose,
}: {
  request: RequestRow;
  target: TimeOffTarget;
  onClose: () => void;
}) {
  const t = useT("schedule");
  const tag = useLocaleTag();
  const qc = useQueryClient();
  const [kind, setKind] = useState(request.kind);
  const [start, setStart] = useState(request.start_date);
  const [end, setEnd] = useState(request.end_date);
  const [note, setNote] = useState(request.note ?? "");
  const [confirmAll, setConfirmAll] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const day = toDayString(target.day);
  const dayLabel = target.day.toLocaleDateString(tag, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const singleDay = request.start_date === request.end_date;
  // An answered request keeps its answer; a pending one stays pending.
  const status = request.status;

  const refresh = () =>
    Promise.all(
      [
        "schedule-time-off",
        "schedule-time-off-company",
        "shifts",
        "timecard-absences",
        "time-off",
        "time-off-request",
      ].map((k) => qc.invalidateQueries({ queryKey: [k] })),
    );
  const done = async () => {
    await refresh();
    onClose();
  };
  const fail = (e: unknown) => setErr(errorMessage(e));

  const edit = (s: string, e: string, st: string) =>
    supabase.rpc("edit_time_off", {
      _request: request.id,
      _start: s,
      _end: e,
      _kind: kind,
      _note: note.trim() || null,
      _status: st,
    });

  const save = useMutation({
    mutationFn: async () => {
      if (!start || !end) throw new Error(t("Pick the first and last day."));
      const { error } = await edit(start, end < start ? start : end, status);
      if (error) throw error;
    },
    onSuccess: done,
    onError: fail,
  });

  const removeDay = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("remove_time_off_day", {
        _request: request.id,
        _day: day,
      });
      if (!error) return;
      // Before 20270101120000_remove_time_off_day.sql is applied: the first or
      // last day can still come off by shortening the request.
      if (!/remove_time_off_day/.test(error.message)) throw error;
      const s = request.start_date;
      const e = request.end_date;
      const fallback =
        s === e
          ? await edit(s, e, "cancelled")
          : day === s
            ? await edit(shiftDay(s, 1), e, status)
            : day === e
              ? await edit(s, shiftDay(e, -1), status)
              : null;
      if (!fallback) throw error;
      if (fallback.error) throw fallback.error;
    },
    onSuccess: done,
    onError: fail,
  });

  const removeAll = useMutation({
    mutationFn: async () => {
      const { error } = await edit(request.start_date, request.end_date, "cancelled");
      if (error) throw error;
    },
    onSuccess: done,
    onError: fail,
  });

  const busy = save.isPending || removeDay.isPending || removeAll.isPending;
  const changed =
    kind !== request.kind ||
    start !== request.start_date ||
    end !== request.end_date ||
    note.trim() !== (request.note ?? "");

  return (
    <>
      <div className="space-y-4 py-2">
        <div className="space-y-1.5">
          <Label htmlFor="toe-kind">{t("Type")}</Label>
          <select
            id="toe-kind"
            className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-sm"
            value={kind}
            onChange={(e) => setKind(e.target.value)}
          >
            {MARKABLE_TIME_OFF.map((k) => (
              <option key={k.key} value={k.key}>
                {t(k.label)}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="toe-start">{t("First day")}</Label>
            <Input
              id="toe-start"
              type="date"
              value={start}
              onChange={(e) => {
                setStart(e.target.value);
                if (end < e.target.value) setEnd(e.target.value);
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="toe-end">{t("Last day")}</Label>
            <Input
              id="toe-end"
              type="date"
              min={start}
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="toe-note">{t("Note (optional)")}</Label>
          <Input id="toe-note" value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        {status === "approved" && (start < request.start_date || end > request.end_date) && (
          <p className="rounded-md bg-warning/20 px-3 py-2 text-xs text-warning-foreground">
            {t("Their shifts on the added days become open shifts.")}
          </p>
        )}

        <div className="space-y-2 rounded-lg border border-border p-3">
          <p className="text-xs text-muted-foreground">
            {t(
              "Removing time off doesn't give back shifts opened when it was approved. Reassign them on the schedule if needed.",
            )}
          </p>
          <div className="flex flex-wrap gap-2">
            {!singleDay && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setErr(null);
                  removeDay.mutate();
                }}
              >
                {removeDay.isPending ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <CalendarX className="h-4 w-4" />
                )}
                {t("Remove {day} only", { day: dayLabel })}
              </Button>
            )}
            <Button
              type="button"
              size="sm"
              variant={confirmAll ? "destructive" : "outline"}
              className={
                confirmAll ? "" : "text-destructive hover:bg-destructive/10 hover:text-destructive"
              }
              disabled={busy}
              onClick={() => {
                setErr(null);
                if (!confirmAll) setConfirmAll(true);
                else removeAll.mutate();
              }}
            >
              {removeAll.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Trash2 className="h-4 w-4" />
              )}
              {confirmAll
                ? t("Click again to remove it")
                : singleDay
                  ? t("Remove this time off")
                  : t("Remove all {n} days", {
                      n:
                        Math.round(
                          (new Date(request.end_date + "T00:00:00").getTime() -
                            new Date(request.start_date + "T00:00:00").getTime()) /
                            86_400_000,
                        ) + 1,
                    })}
            </Button>
          </div>
        </div>

        {err && (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>
        )}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose}>
          {t("Cancel")}
        </Button>
        <Button
          type="button"
          disabled={busy || !changed || !start}
          onClick={() => {
            setErr(null);
            save.mutate();
          }}
        >
          {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          {t("Save changes")}
        </Button>
      </DialogFooter>
    </>
  );
}
