import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, Loader2, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useT } from "@/lib/i18n";
import { errorMessage } from "@/lib/error-message";
import { toDayString } from "@/lib/day-string";

/** Kinds an admin or supervisor can mark from the schedule, in menu order. */
export const MARKABLE_TIME_OFF = [
  { key: "vacation", label: "Vacation" },
  { key: "family_leave", label: "Family leave" },
  { key: "training", label: "Training" },
  { key: "sick", label: "Sick" },
  { key: "personal", label: "Personal" },
  { key: "other", label: "Day off" },
] as const;

/**
 * Mark someone off — vacation, family leave, training and the rest — straight
 * from the schedule, for when the employee never asked on the Time off page.
 *
 * It is the same `manager_record_absence` as "Mark absence" on a time card: an
 * admin's is approved at once and opens that person's shifts on those days; a
 * supervisor's goes to an admin to approve first.
 */
export function MarkTimeOffForm({
  memberId,
  memberName,
  day,
  existing,
  isAdmin,
  onBack,
  onDone,
}: {
  memberId: string;
  memberName: string;
  day: Date;
  /** Approved time off already covering this day, if any. */
  existing?: { id?: string; kind: string; start_date: string; end_date: string };
  isAdmin: boolean;
  onBack: () => void;
  onDone: () => void;
}) {
  const t = useT("schedule");
  const qc = useQueryClient();
  const first = toDayString(day);
  const [kind, setKind] = useState<string>("vacation");
  const [start, setStart] = useState(first);
  const [end, setEnd] = useState(first);
  const [note, setNote] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [sentForApproval, setSentForApproval] = useState(false);

  const refresh = () =>
    Promise.all([
      qc.invalidateQueries({ queryKey: ["schedule-time-off"] }),
      qc.invalidateQueries({ queryKey: ["schedule-time-off-company"] }),
      qc.invalidateQueries({ queryKey: ["shifts"] }),
      qc.invalidateQueries({ queryKey: ["timecard-absences"] }),
    ]);

  const save = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("manager_record_absence", {
        _employee: memberId,
        _kind: kind,
        _start: start,
        _end: end && end >= start ? end : start,
        _note: note.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: async () => {
      await refresh();
      if (isAdmin) onDone();
      else setSentForApproval(true);
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  const remove = useMutation({
    mutationFn: async () => {
      if (!existing?.id) return;
      const { error } = await supabase.rpc("manager_remove_absence", { _request: existing.id });
      if (error) throw error;
    },
    onSuccess: async () => {
      await refresh();
      onDone();
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  const label = (k: string) =>
    t(MARKABLE_TIME_OFF.find((x) => x.key === k)?.label ?? "Day off");

  if (sentForApproval) {
    return (
      <>
        <DialogHeader>
          <DialogTitle>{t("Sent to an admin")}</DialogTitle>
          <DialogDescription>{memberName}</DialogDescription>
        </DialogHeader>
        <p className="py-2 text-sm text-muted-foreground">
          {t("An admin approves it, then it shows on the schedule and their shifts on those days open up.")}
        </p>
        <DialogFooter>
          <Button type="button" onClick={onDone}>
            {t("Done")}
          </Button>
        </DialogFooter>
      </>
    );
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>{t("Mark time off")}</DialogTitle>
        <DialogDescription>{memberName}</DialogDescription>
      </DialogHeader>
      <div className="space-y-4 py-2">
        {existing && (
          <div className="flex items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/15 px-3 py-2 text-sm">
            <span>
              {t("Already off: {kind}, {from} – {to}", {
                kind: label(existing.kind),
                from: existing.start_date,
                to: existing.end_date,
              })}
            </span>
            {isAdmin && existing.id && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                disabled={remove.isPending}
                onClick={() => remove.mutate()}
              >
                <Trash2 className="h-4 w-4" /> {t("Remove")}
              </Button>
            )}
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor="off-kind">{t("Type")}</Label>
          <select
            id="off-kind"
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
            <Label htmlFor="off-start">{t("First day")}</Label>
            <Input
              id="off-start"
              type="date"
              value={start}
              onChange={(e) => {
                setStart(e.target.value);
                if (end < e.target.value) setEnd(e.target.value);
              }}
            />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="off-end">{t("Last day")}</Label>
            <Input
              id="off-end"
              type="date"
              min={start}
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </div>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="off-note">{t("Note (optional)")}</Label>
          <Input
            id="off-note"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder={t("e.g. Academy refresher course")}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          {isAdmin
            ? t("Their shifts on these days become open shifts.")
            : t("An admin approves it before it shows on the schedule.")}
        </p>
        {err && (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>
        )}
      </div>
      <DialogFooter className="flex-row justify-between sm:justify-between">
        <Button type="button" variant="ghost" onClick={onBack}>
          <ArrowLeft className="h-4 w-4" /> {t("Back to shift")}
        </Button>
        <Button type="button" disabled={!start || save.isPending} onClick={() => save.mutate()}>
          {save.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          {t("Mark {kind}", { kind: label(kind).toLowerCase() })}
        </Button>
      </DialogFooter>
    </>
  );
}
