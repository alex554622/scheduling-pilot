import { useState } from "react";
import { Loader2, Plus, Trash2 } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";
import { errorMessage } from "@/lib/error-message";
import { usePayCodeChange, usePayCodes, type PayCodeCategory } from "@/lib/pay-codes";

/**
 * Add and remove a company's pay codes. Opened from the timecard's Notes by an
 * admin or a supervisor; the `pay_codes` policy refuses anyone else.
 */
export function PayCodesDialog({
  companyId,
  open,
  onOpenChange,
}: {
  companyId: string | null | undefined;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const t = useT("timecards");
  const codes = usePayCodes(companyId);
  const change = usePayCodeChange(companyId);
  const [err, setErr] = useState<string | null>(null);
  const [draft, setDraft] = useState<Record<PayCodeCategory, string>>({
    time_off: "",
    pay_category: "",
  });

  function run(action: "add" | "remove", category: PayCodeCategory, label: string) {
    setErr(null);
    change.mutate(
      { action, category, label, lists: codes.lists, custom: codes.custom },
      {
        onSuccess: () => {
          if (action === "add") setDraft((d) => ({ ...d, [category]: "" }));
        },
        onError: (e) => setErr(errorMessage(e)),
      },
    );
  }

  const groups: { key: PayCodeCategory; title: string; placeholder: string }[] = [
    { key: "time_off", title: t("Time off"), placeholder: t("e.g. Floating Holiday") },
    { key: "pay_category", title: t("Pay categories"), placeholder: t("e.g. Training=TR") },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{t("Pay codes")}</DialogTitle>
          <DialogDescription>
            {t(
              "The codes in the Notes Type list, for everyone in this company. Removing a code leaves notes already filed under it as they are.",
            )}
          </DialogDescription>
        </DialogHeader>

        {codes.missing ? (
          <p className="text-sm text-destructive">
            {t(
              "Pay codes can't be changed until the server has the company pay codes update. Ask your administrator to apply it.",
            )}
          </p>
        ) : codes.isLoading ? (
          <p className="text-sm text-muted-foreground">{t("Loading…")}</p>
        ) : (
          <div className="grid gap-5 sm:grid-cols-2">
            {groups.map((g) => (
              <section key={g.key} className="min-w-0 space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  {g.title} · {codes.lists[g.key].length}
                </h3>
                <ul className="divide-y divide-border rounded-md border border-border">
                  {codes.lists[g.key].length === 0 && (
                    <li className="px-3 py-2 text-sm text-muted-foreground">
                      {t("No codes yet.")}
                    </li>
                  )}
                  {codes.lists[g.key].map((c) => (
                    <li
                      key={c}
                      className="flex items-center justify-between gap-2 px-3 py-1.5 text-sm"
                    >
                      <span className="min-w-0 truncate text-foreground">{c}</span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-muted-foreground hover:text-destructive"
                        disabled={change.isPending}
                        onClick={() => run("remove", g.key, c)}
                        aria-label={t("Remove {code}", { code: c })}
                        title={t("Remove {code}", { code: c })}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </Button>
                    </li>
                  ))}
                </ul>
                <form
                  className="flex gap-2"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (draft[g.key].trim()) run("add", g.key, draft[g.key]);
                  }}
                >
                  <Input
                    className="h-9"
                    maxLength={80}
                    placeholder={g.placeholder}
                    value={draft[g.key]}
                    onChange={(e) => setDraft((d) => ({ ...d, [g.key]: e.target.value }))}
                    aria-label={t("New code under {group}", { group: g.title })}
                  />
                  <Button
                    type="submit"
                    size="sm"
                    className="h-9 shrink-0"
                    disabled={!draft[g.key].trim() || change.isPending}
                  >
                    {change.isPending ? (
                      <Loader2 className="mr-1 h-4 w-4 animate-spin" />
                    ) : (
                      <Plus className="mr-1 h-4 w-4" />
                    )}
                    {t("Add")}
                  </Button>
                </form>
              </section>
            ))}
          </div>
        )}
        {err && <p className="text-sm text-destructive">{err}</p>}
      </DialogContent>
    </Dialog>
  );
}
