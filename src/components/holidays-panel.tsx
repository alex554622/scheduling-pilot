import { useMemo, useState } from "react";
import { CalendarHeart, Loader2, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAuth } from "@/lib/auth";
import { useT, localeTag } from "@/lib/i18n";
import { errorMessage } from "@/lib/error-message";
import { fromDayString, toDayString } from "@/lib/day-string";
import { usePositionPayRules } from "@/lib/use-pay-rules";
import {
  HOLIDAY_OFF_CODE,
  HOLIDAY_WORKED_CODE,
  useHolidayChange,
  useHolidays,
} from "@/lib/holidays";

/**
 * The company's preset holidays. In Company rules it lists every holiday and
 * adds one for the whole company or a single position; in Employee position
 * rules (`positionId`) it lists that position's and the company's, and adds
 * for that position. Admins only: everyone else sees nothing here, and the
 * table's policy refuses them anyway.
 */
export function HolidaysPanel({ positionId }: { positionId?: string }) {
  const t = useT("people");
  const { primaryRole, company } = useAuth();
  const isAdmin = primaryRole === "company_admin" || primaryRole === "super_admin";
  // From the start of this year on: last year's are no longer worth listing.
  const from = `${new Date().getFullYear()}-01-01`;
  const { holidays, missing, isLoading, error } = useHolidays(isAdmin ? company?.id : null, from);
  const change = useHolidayChange(company?.id);
  const { positions } = usePositionPayRules();
  const positionName = useMemo(() => new Map(positions.map((p) => [p.id, p.name])), [positions]);

  const [day, setDay] = useState(() => toDayString(new Date()));
  const [name, setName] = useState("");
  const [appliesTo, setAppliesTo] = useState<string>("");
  const [err, setErr] = useState<string | null>(null);

  if (!isAdmin) return null;

  const shown = positionId
    ? holidays.filter((h) => !h.position_id || h.position_id === positionId)
    : holidays;
  const target = positionId ?? (appliesTo || null);

  function add() {
    setErr(null);
    change.mutate(
      { action: "add", day, name, positionId: target },
      { onSuccess: () => setName(""), onError: (e) => setErr(errorMessage(e)) },
    );
  }

  return (
    <section className="max-w-3xl rounded-xl border border-border bg-card p-6 shadow-[var(--shadow-card)]">
      <div className="mb-1 flex items-center gap-2">
        <CalendarHeart className="h-5 w-5 text-primary" />
        <h3 className="font-semibold text-foreground">
          {positionId ? t("Holidays for this position") : t("Holidays")}
        </h3>
      </div>
      <p className="mb-4 text-sm text-muted-foreground">
        {t(
          "On a holiday, anyone scheduled who doesn't clock in gets {off} for their scheduled hours, and anyone who clocks in gets {worked} for the hours they work. A pay type picked on the day by hand still wins.",
          { off: HOLIDAY_OFF_CODE, worked: HOLIDAY_WORKED_CODE },
        )}
      </p>

      {missing ? (
        <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">
          {t(
            "Holidays aren't set up on the server yet (migration 20261221120000_company_holidays.sql).",
          )}
        </p>
      ) : (
        <>
          <div className="flex flex-wrap items-end gap-2">
            <label className="space-y-1 text-xs font-medium text-muted-foreground">
              <span>{t("Day")}</span>
              <Input
                type="date"
                value={day}
                onChange={(e) => setDay(e.target.value)}
                className="h-9 w-40"
              />
            </label>
            <label className="min-w-[10rem] flex-1 space-y-1 text-xs font-medium text-muted-foreground">
              <span>{t("Name")}</span>
              <Input
                value={name}
                placeholder={t("e.g. Thanksgiving")}
                onChange={(e) => setName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter") add();
                }}
                className="h-9"
              />
            </label>
            {!positionId && (
              <label className="space-y-1 text-xs font-medium text-muted-foreground">
                <span>{t("Applies to")}</span>
                <select
                  className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
                  value={appliesTo}
                  onChange={(e) => setAppliesTo(e.target.value)}
                >
                  <option value="">{t("Whole company")}</option>
                  {[...positions]
                    .sort((a, b) => a.name.localeCompare(b.name))
                    .map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name}
                      </option>
                    ))}
                </select>
              </label>
            )}
            <Button onClick={add} disabled={change.isPending || !name.trim() || !day}>
              {change.isPending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
              {t("Add holiday")}
            </Button>
          </div>

          {(err || error) && (
            <p className="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {err ?? errorMessage(error)}
            </p>
          )}

          {isLoading ? (
            <p className="mt-4 text-sm text-muted-foreground">{t("Loading…")}</p>
          ) : shown.length === 0 ? (
            <p className="mt-4 text-sm text-muted-foreground">{t("No holidays set yet.")}</p>
          ) : (
            <ul className="mt-4 divide-y divide-border rounded-md border border-border">
              {shown.map((h) => {
                const whole = !h.position_id;
                const lockedHere = !!positionId && whole;
                return (
                  <li key={h.id} className="flex items-center gap-3 px-3 py-2 text-sm">
                    <span className="w-36 shrink-0 font-medium text-foreground">
                      {fromDayString(h.day).toLocaleDateString(localeTag(), {
                        weekday: "short",
                        month: "short",
                        day: "numeric",
                        year: "numeric",
                      })}
                    </span>
                    <span className="flex-1 text-foreground">{h.name}</span>
                    <span className="rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                      {whole
                        ? t("Whole company")
                        : (positionName.get(h.position_id!) ?? t("Position"))}
                    </span>
                    {lockedHere ? (
                      <span className="w-8" title={t("Set in Company rules")} />
                    ) : (
                      <Button
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        aria-label={t("Remove {name}", { name: h.name })}
                        disabled={change.isPending}
                        onClick={() => {
                          setErr(null);
                          change.mutate(
                            { action: "remove", id: h.id },
                            { onError: (e) => setErr(errorMessage(e)) },
                          );
                        }}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
