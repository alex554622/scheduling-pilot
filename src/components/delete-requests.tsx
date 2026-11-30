import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Loader2, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { useT } from "@/lib/i18n";
import { errorMessage } from "@/lib/error-message";

export type RequestType = "time_off" | "shift_trade";

/** What the confirm window is about to delete. */
export interface PendingDelete {
  ids: string[];
  /** "This request" or "12 old requests" — what the title names. */
  what: string;
  /** Extra warning, e.g. that approved time off leaves the timecards too. */
  warning?: string;
}

/**
 * Deleting old time-off requests and shift trades, for good.
 *
 * The database (`delete_requests`) decides row by row what this person may
 * delete and skips the rest, so the count it returns is what actually went.
 */
export function useDeleteRequests(type: RequestType, onDone: (deleted: number, asked: number) => void) {
  const [pending, setPending] = useState<PendingDelete | null>(null);
  const [error, setError] = useState<string | null>(null);
  const mutation = useMutation({
    mutationFn: async (ids: string[]) => {
      const { data, error } = await supabase.rpc("delete_requests", { _type: type, _ids: ids });
      if (error) throw error;
      return { deleted: (data as number | null) ?? 0, asked: ids.length };
    },
    onMutate: () => setError(null),
    onSuccess: ({ deleted, asked }) => {
      setPending(null);
      onDone(deleted, asked);
    },
    onError: (e: unknown) => setError(errorMessage(e)),
  });
  return {
    ask: (p: PendingDelete) => {
      setError(null);
      setPending(p);
    },
    dialog: (
      <ConfirmDelete
        pending={pending}
        busy={mutation.isPending}
        error={error}
        onCancel={() => setPending(null)}
        onConfirm={() => pending && mutation.mutate(pending.ids)}
      />
    ),
  };
}

function ConfirmDelete({
  pending,
  busy,
  error,
  onCancel,
  onConfirm,
}: {
  pending: PendingDelete | null;
  busy: boolean;
  error: string | null;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const t = useT("time");
  return (
    <AlertDialog open={!!pending} onOpenChange={(o) => !o && !busy && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("Delete {what}?", { what: pending?.what ?? "" })}</AlertDialogTitle>
          <AlertDialogDescription>
            {t("This can't be undone. It is removed from the list for everyone; the audit log keeps a copy.")}
          </AlertDialogDescription>
        </AlertDialogHeader>
        {pending?.warning && (
          <p className="rounded-md border border-warning/40 bg-warning/15 px-3 py-2 text-sm text-warning-foreground">
            {pending.warning}
          </p>
        )}
        {error && <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={busy}>{t("Cancel")}</AlertDialogCancel>
          <Button variant="destructive" disabled={busy} onClick={onConfirm}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
            {t("Delete")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** The small trash button on a request's row. */
export function DeleteRowButton({ onClick, disabled }: { onClick: () => void; disabled?: boolean }) {
  const t = useT("time");
  return (
    <Button
      size="sm"
      variant="ghost"
      className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
      onClick={onClick}
      disabled={disabled}
      title={t("Delete")}
      aria-label={t("Delete")}
    >
      <Trash2 className="h-4 w-4" />
    </Button>
  );
}
