import { useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Plus, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT } from "@/lib/i18n";
import { errorMessage } from "@/lib/error-message";

export const CLOCK_ASSIGNMENTS_KEY = "clock-assignments";

/**
 * The assignments people pick from after they clock in (clock_assignments).
 *
 * With no `positionId` it is the company's list; with one, that position's
 * own list, which its people pick from instead of the company's. Saved as
 * soon as something is added or removed. Removing one leaves the clock-ins
 * already filed under it alone: they keep the name.
 * See 20261227120000_assignments_after_clock_in.sql.
 */
export function AssignmentList({
  companyId,
  positionId,
  canEdit,
}: {
  companyId: string;
  positionId?: string | null;
  canEdit: boolean;
}) {
  const t = useT("people");
  const qc = useQueryClient();
  const [name, setName] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const listQ = useQuery({
    queryKey: [CLOCK_ASSIGNMENTS_KEY, companyId, positionId ?? "company"],
    queryFn: async () => {
      let q = supabase
        .from("clock_assignments")
        .select("id, name, sort_order")
        .eq("company_id", companyId);
      q = positionId ? q.eq("position_id", positionId) : q.is("position_id", null);
      const { data, error } = await q.order("sort_order").order("name");
      if (error) throw error;
      return data ?? [];
    },
  });
  const list = listQ.data ?? [];

  const refresh = () => qc.invalidateQueries({ queryKey: [CLOCK_ASSIGNMENTS_KEY] });

  const add = useMutation({
    mutationFn: async () => {
      const clean = name.trim();
      if (!clean) throw new Error(t("Type a name for the assignment."));
      const { error } = await supabase.from("clock_assignments").insert({
        company_id: companyId,
        position_id: positionId ?? null,
        name: clean,
        sort_order: list.length,
      });
      if (error) {
        if (error.code === "23505") throw new Error(t("That assignment is already on the list."));
        throw error;
      }
    },
    onMutate: () => setErr(null),
    onSuccess: () => {
      setName("");
      refresh();
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("clock_assignments").delete().eq("id", id);
      if (error) throw error;
    },
    onMutate: () => setErr(null),
    onSuccess: refresh,
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  return (
    <div className="space-y-3 rounded-md border border-border bg-secondary/20 p-3">
      <div>
        <div className="text-sm font-medium text-foreground">
          {positionId ? t("This position's assignments") : t("Assignments")}
        </div>
        <div className="text-xs text-muted-foreground">
          {positionId
            ? t("People in this position pick from this list instead of the company's. Leave it empty to use the company's list. Changes save right away.")
            : t("What people pick from after they clock in. Changes here save right away.")}
        </div>
      </div>
      {listQ.isLoading ? (
        <p className="text-xs text-muted-foreground">{t("Loading…")}</p>
      ) : list.length === 0 ? (
        positionId ? (
          <p className="text-xs text-muted-foreground">{t("None yet: this position uses the company's list.")}</p>
        ) : (
          <p className="rounded-md bg-warning/20 px-3 py-2 text-xs text-warning-foreground">
            {t("No assignments yet. Add at least one so people have something to pick.")}
          </p>
        )
      ) : (
        <ul className="flex flex-wrap gap-2">
          {list.map((a) => (
            <li
              key={a.id}
              className="inline-flex items-center gap-1 rounded-full border border-border bg-card py-1 pl-3 pr-1 text-sm text-foreground"
            >
              {a.name}
              {canEdit && (
                <button
                  type="button"
                  onClick={() => remove.mutate(a.id)}
                  disabled={remove.isPending}
                  aria-label={t("Remove {name}", { name: a.name })}
                  className="grid h-6 w-6 place-items-center rounded-full text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
      {canEdit ? (
        <form
          className="flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add.mutate();
          }}
        >
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder={t("e.g. Patrol, Front desk, Event detail")}
            maxLength={80}
          />
          <Button type="submit" variant="outline" disabled={add.isPending}>
            <Plus className="h-4 w-4" /> {t("Add")}
          </Button>
        </form>
      ) : (
        <p className="text-xs text-muted-foreground">{t("Only an admin can change the list.")}</p>
      )}
      {err && <p className="text-xs text-destructive">{err}</p>}
    </div>
  );
}
