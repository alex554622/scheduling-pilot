import { useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, ChevronRight, EyeOff, Loader2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useT } from "@/lib/i18n";
import { errorMessage } from "@/lib/error-message";
import type { VisibilityMode } from "@/lib/staff-visibility";

/**
 * "Shows up on" for the people on this schedule, from the schedule itself.
 *
 * The Employees page is an admin screen, so this is where a supervisor sets it
 * for the people they run (admins get it too, as a shortcut). Someone set to
 * "Timecards only" or "Nowhere (ghost)" drops off the grid — which is why this
 * lists the people before that filter, so they can be brought back.
 *
 * The database decides who may change whom (`can_set_visibility()`): an admin
 * anyone, a supervisor the people in the departments they run, never
 * themselves and never an admin.
 */
export function ScheduleVisibilityPanel({
  companyId,
  people,
  excludeAdmins,
}: {
  companyId: string;
  people: { id: string; full_name: string; position?: string | null }[];
  /** A supervisor cannot change an admin's setting, so leave them out. */
  excludeAdmins: boolean;
}) {
  const t = useT("people");
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);

  // Same key as useStaffVisibility, so a change here re-filters the grid.
  const settingsQ = useQuery({
    queryKey: ["member-visibility", companyId],
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("member_visibility")
        .select("user_id, mode")
        .eq("company_id", companyId);
      if (error) return [];
      return (data ?? []) as { user_id: string; mode: VisibilityMode }[];
    },
  });

  const adminsQ = useQuery({
    queryKey: ["company-admin-ids", companyId],
    enabled: excludeAdmins,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("user_roles")
        .select("user_id")
        .eq("company_id", companyId)
        .in("role", ["super_admin", "company_admin"]);
      if (error) throw error;
      return (data ?? []).map((r) => r.user_id);
    },
  });

  const modes = useMemo(
    () => new Map((settingsQ.data ?? []).map((r) => [r.user_id, r.mode])),
    [settingsQ.data],
  );
  const list = useMemo(() => {
    const admins = new Set(adminsQ.data ?? []);
    return excludeAdmins ? people.filter((p) => !admins.has(p.id)) : people;
  }, [people, excludeAdmins, adminsQ.data]);
  const hiddenCount = list.filter((p) => {
    const m = modes.get(p.id);
    return m === "ghost" || m === "timecards_only";
  }).length;

  async function change(userId: string, mode: VisibilityMode | "") {
    setSavingId(userId);
    setErr(null);
    const { error } = mode
      ? await supabase.from("member_visibility").upsert({
          user_id: userId,
          company_id: companyId,
          mode,
          updated_at: new Date().toISOString(),
        })
      : await supabase
          .from("member_visibility")
          .delete()
          .eq("user_id", userId)
          .eq("company_id", companyId);
    setSavingId(null);
    if (error) {
      setErr(errorMessage(error));
      return;
    }
    await qc.invalidateQueries({ queryKey: ["member-visibility", companyId] });
  }

  if (list.length === 0) return null;

  return (
    <div className="rounded-xl border border-border bg-card">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-center gap-2 px-4 py-3 text-left text-sm font-medium text-foreground"
      >
        {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        <EyeOff className="h-4 w-4 text-muted-foreground" />
        <span>{t("Who shows up on the schedule")}</span>
        {hiddenCount > 0 && (
          <span className="ml-auto rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
            {t("{n} hidden", { n: hiddenCount })}
          </span>
        )}
      </button>
      {open && (
        <div className="border-t border-border px-4 py-3">
          <p className="mb-3 text-xs text-muted-foreground">
            {t("“Timecards only” and “Nowhere (ghost)” keep someone off the schedule.")}
          </p>
          {err && <p className="mb-2 text-xs text-destructive">{err}</p>}
          <ul className="divide-y divide-border">
            {list.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 py-2">
                <div className="min-w-0">
                  <p className="truncate text-sm text-foreground">{p.full_name || t("(unnamed)")}</p>
                  {p.position && (
                    <p className="truncate text-xs text-muted-foreground">{p.position}</p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  {savingId === p.id && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  <select
                    aria-label={t("Shows up on")}
                    className="h-8 rounded-md border border-input bg-transparent px-2 text-sm shadow-sm"
                    value={modes.get(p.id) ?? ""}
                    disabled={settingsQ.isLoading || savingId !== null}
                    onChange={(e) => void change(p.id, e.target.value as VisibilityMode | "")}
                  >
                    <option value="">{t("Company default")}</option>
                    <option value="everywhere">{t("Schedule and timecards")}</option>
                    <option value="schedule_only">{t("Schedule only")}</option>
                    <option value="timecards_only">{t("Timecards only")}</option>
                    <option value="ghost">{t("Nowhere (ghost)")}</option>
                  </select>
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
