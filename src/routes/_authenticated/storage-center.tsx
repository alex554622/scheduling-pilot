import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowRight,
  HardDrive,
  Loader2,
  RefreshCw,
  Shield,
  Users,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useT, localeTag } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Switch } from "@/components/ui/switch";
import { errorMessage } from "@/lib/error-message";
import { formatBytes, formatMoney, formatGB, useSalePlans } from "@/lib/pricing";
import type { Database } from "@/integrations/supabase/types";

export const Route = createFileRoute("/_authenticated/storage-center")({
  component: StorageCenterPage,
});

type OverviewRow = Database["public"]["Functions"]["storage_overview"]["Returns"][number];
type PreviewRow = Database["public"]["Functions"]["plan_migration_preview"]["Returns"][number];

/** Share of the allowance in use, reservations included. Null when there is no allowance. */
function usedPct(r: OverviewRow): number | null {
  if (!r.allowance_bytes) return null;
  return ((Number(r.used_bytes) + Number(r.reserved_bytes)) / Number(r.allowance_bytes)) * 100;
}

function StorageCenterPage() {
  const t = useT("admin");
  const { primaryRole, loading } = useAuth();
  const navigate = useNavigate();
  const isSuper = primaryRole === "super_admin";

  useEffect(() => {
    if (!loading && primaryRole && !isSuper) navigate({ to: "/dashboard" });
  }, [loading, primaryRole, isSuper, navigate]);

  if (loading || !isSuper)
    return <div className="text-sm text-muted-foreground">{t("Loading…")}</div>;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">{t("Storage Management Center")}</h1>
        <p className="text-sm text-muted-foreground">
          {t(
            "Files each company stores against what its plan and add-ons allow, and moving companies onto the new plans.",
          )}
        </p>
      </div>
      <UsagePanel />
      <MigrationPanel />
    </div>
  );
}

function UsagePanel() {
  const t = useT("admin");
  const qc = useQueryClient();
  const [err, setErr] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "attention">("all");

  const q = useQuery({
    queryKey: ["storage-overview"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("storage_overview");
      if (error) throw error;
      return (data ?? []) as OverviewRow[];
    },
  });

  const reconcile = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("reconcile_storage_usage");
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["storage-overview"] });
      setErr(null);
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  const enforce = useMutation({
    mutationFn: async (v: { company: string; on: boolean }) => {
      const { error } = await supabase.rpc("set_storage_enforcement", {
        _company: v.company,
        _on: v.on,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["storage-overview"] });
      qc.invalidateQueries({ queryKey: ["company-plan-summary"] });
      setErr(null);
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  const rows = useMemo(() => q.data ?? [], [q.data]);
  const totals = useMemo(() => {
    const used = rows.reduce((s, r) => s + Number(r.used_bytes), 0);
    const allowance = rows.reduce((s, r) => s + Number(r.allowance_bytes), 0);
    const over = rows.filter(
      (r) => (usedPct(r) ?? (Number(r.used_bytes) > 0 ? 101 : 0)) > 100,
    ).length;
    const near = rows.filter((r) => {
      const p = usedPct(r);
      return p != null && p >= 80 && p <= 100;
    }).length;
    const enforced = rows.filter((r) => r.storage_enforced).length;
    const requests = rows.reduce((s, r) => s + r.pending_addon_requests, 0);
    const measured =
      rows
        .map((r) => r.measured_at)
        .filter(Boolean)
        .sort()
        .pop() ?? null;
    return { used, allowance, over, near, enforced, requests, measured };
  }, [rows]);

  const shown =
    filter === "all"
      ? rows
      : rows.filter((r) => {
          const p = usedPct(r);
          return (
            r.pending_addon_requests > 0 ||
            (p != null ? p >= 80 : Number(r.used_bytes) > 0) ||
            (r.employee_limit != null && r.employees > r.employee_limit)
          );
        });

  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Metric
          icon={HardDrive}
          label={t("Stored")}
          value={formatBytes(totals.used)}
          sub={t("of {total} sold", { total: formatGB(totals.allowance / 1e9) })}
        />
        <Metric
          icon={AlertTriangle}
          label={t("Over allowance")}
          value={String(totals.over)}
          sub={t("{n} at 80% or more", { n: totals.near })}
          tone={totals.over ? "warning" : "muted"}
        />
        <Metric
          icon={Shield}
          label={t("Limit enforced")}
          value={String(totals.enforced)}
          sub={t("of {n} companies", { n: rows.length })}
          tone="muted"
        />
        <Metric
          icon={HardDrive}
          label={t("Add-on requests")}
          value={String(totals.requests)}
          sub={t("approve on Platform")}
          tone={totals.requests ? "warning" : "muted"}
        />
      </div>

      <div className="rounded-2xl border border-border bg-card shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
          <div>
            <h2 className="text-sm font-semibold text-foreground">{t("Usage by company")}</h2>
            <p className="text-xs text-muted-foreground">
              {totals.measured
                ? t("Measured live. Last reconciled {when}; it runs every hour.", {
                    when: new Date(totals.measured).toLocaleString(localeTag()),
                  })
                : t("Measured live. Reconciliation runs every hour.")}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <select
              className="h-8 rounded-md border border-input bg-transparent px-2 text-sm"
              value={filter}
              onChange={(e) => setFilter(e.target.value as "all" | "attention")}
              aria-label={t("Show")}
            >
              <option value="all">{t("All companies")}</option>
              <option value="attention">{t("Needs attention")}</option>
            </select>
            <Button
              size="sm"
              variant="outline"
              disabled={reconcile.isPending}
              onClick={() => reconcile.mutate()}
            >
              {reconcile.isPending ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <RefreshCw className="mr-2 h-4 w-4" />
              )}
              {t("Reconcile now")}
            </Button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-sm">
            <thead>
              <tr className="border-b border-border text-left text-xs text-muted-foreground">
                <th className="px-5 py-2 font-medium">{t("Company")}</th>
                <th className="px-3 py-2 font-medium">{t("Plan")}</th>
                <th className="px-3 py-2 font-medium">{t("Employees")}</th>
                <th className="px-3 py-2 font-medium">{t("Storage")}</th>
                <th className="px-3 py-2 font-medium">{t("Enforce limit")}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {q.isLoading && (
                <tr>
                  <td colSpan={5} className="px-5 py-6 text-center text-muted-foreground">
                    {t("Loading…")}
                  </td>
                </tr>
              )}
              {!q.isLoading && shown.length === 0 && (
                <tr>
                  <td colSpan={5} className="px-5 py-6 text-center text-muted-foreground">
                    {t("Nothing here.")}
                  </td>
                </tr>
              )}
              {shown.map((r) => {
                const pct = usedPct(r);
                const overSeats = r.employee_limit != null && r.employees > r.employee_limit;
                return (
                  <tr key={r.company_id} className="align-top">
                    <td className="px-5 py-3">
                      <Link
                        to="/companies"
                        search={{ company: r.company_id }}
                        className="font-medium text-foreground hover:underline"
                      >
                        {r.company_name}
                      </Link>
                      {r.company_status !== "active" && (
                        <span className="ml-2 text-xs text-muted-foreground">
                          {t(r.company_status)}
                        </span>
                      )}
                      {r.pending_addon_requests > 0 && (
                        <p className="text-xs text-warning-foreground">
                          {t("{n} add-on request waiting", { n: r.pending_addon_requests })}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-3">
                      <span className="text-foreground">{t(r.plan_name)}</span>
                      {r.plan_is_legacy && (
                        <span className="ml-1.5 rounded-full bg-secondary px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground">
                          {t("Legacy")}
                        </span>
                      )}
                    </td>
                    <td
                      className={`px-3 py-3 tabular-nums ${overSeats ? "font-medium text-destructive" : "text-foreground"}`}
                    >
                      {r.employees} / {r.employee_limit ?? "∞"}
                    </td>
                    <td className="px-3 py-3">
                      <div className="flex items-baseline justify-between gap-3 tabular-nums">
                        <span className="text-foreground">
                          {formatBytes(Number(r.used_bytes))}
                          <span className="text-muted-foreground">
                            {" "}
                            / {formatGB(Number(r.allowance_bytes) / 1e9)}
                          </span>
                        </span>
                        <span
                          className={`text-xs ${pct != null && pct > 100 ? "font-medium text-destructive" : pct != null && pct >= 80 ? "text-warning-foreground" : "text-muted-foreground"}`}
                        >
                          {pct == null ? "—" : `${Math.round(pct)}%`}
                        </span>
                      </div>
                      {pct != null && (
                        <Progress
                          value={Math.min(100, pct)}
                          className={`mt-1 h-1.5 ${pct > 100 ? "[&>div]:bg-destructive" : pct >= 80 ? "[&>div]:bg-warning" : ""}`}
                        />
                      )}
                      <p className="mt-1 text-xs text-muted-foreground">
                        {r.files === 1 ? t("1 file") : t("{n} files", { n: r.files })}
                        {Number(r.reserved_bytes) > 0 &&
                          ` · ${t("{size} uploading", { size: formatBytes(Number(r.reserved_bytes)) })}`}
                        {r.over_since &&
                          ` · ${t("over since {date}", { date: new Date(r.over_since).toLocaleDateString(localeTag()) })}`}
                      </p>
                    </td>
                    <td className="px-3 py-3">
                      <Switch
                        checked={r.storage_enforced}
                        disabled={enforce.isPending}
                        onCheckedChange={(on) => enforce.mutate({ company: r.company_id, on })}
                        aria-label={t("Enforce storage limit for {name}", { name: r.company_name })}
                      />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground">
          {t(
            "With the limit enforced, an upload that would go past the allowance is refused. Nothing already stored is deleted, and the company can still delete files. Storage counts uploaded files only; today that is the time clock slideshow pictures.",
          )}
        </p>
        {err && (
          <p className="mx-5 mb-4 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {err}
          </p>
        )}
      </div>
    </div>
  );
}

function MigrationPanel() {
  const t = useT("admin");
  const qc = useQueryClient();
  const plansQ = useSalePlans();
  const [err, setErr] = useState<string | null>(null);
  const [choice, setChoice] = useState<Record<string, string>>({});

  const q = useQuery({
    queryKey: ["plan-migration-preview"],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("plan_migration_preview");
      if (error) throw error;
      return (data ?? []) as PreviewRow[];
    },
  });

  const move = useMutation({
    mutationFn: async (v: { company: string; plan: string }) => {
      const { error } = await supabase.rpc("move_company_to_plan", {
        _company: v.company,
        _plan: v.plan,
        _note: "Plan migration",
      });
      if (error) throw error;
    },
    onSuccess: () => {
      for (const key of [
        "plan-migration-preview",
        "storage-overview",
        "company-plan-summary",
        "company-subscription",
        "billing-overview",
        "platform-subs",
      ]) {
        qc.invalidateQueries({ queryKey: [key] });
      }
      setErr(null);
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  const rows = q.data ?? [];
  const plans = plansQ.data ?? [];

  return (
    <div className="rounded-2xl border border-border bg-card shadow-sm">
      <div className="border-b border-border px-5 py-4">
        <h2 className="text-sm font-semibold text-foreground">
          {t("Move companies to the new plans")}
        </h2>
        <p className="text-xs text-muted-foreground">
          {t(
            "Companies on a legacy plan or none, with the smallest new plan that fits their people and files today. Nothing changes until you press Move for a company. The new plan's employee limit applies from then on; nobody already in the company is removed.",
          )}
        </p>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[820px] text-sm">
          <thead>
            <tr className="border-b border-border text-left text-xs text-muted-foreground">
              <th className="px-5 py-2 font-medium">{t("Company")}</th>
              <th className="px-3 py-2 font-medium">{t("Now")}</th>
              <th className="px-3 py-2 font-medium">{t("Uses")}</th>
              <th className="px-3 py-2 font-medium">{t("Move to")}</th>
              <th className="px-3 py-2 font-medium">{t("New price")}</th>
              <th />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {q.isLoading && (
              <tr>
                <td colSpan={6} className="px-5 py-6 text-center text-muted-foreground">
                  {t("Loading…")}
                </td>
              </tr>
            )}
            {!q.isLoading && rows.length === 0 && (
              <tr>
                <td colSpan={6} className="px-5 py-6 text-center text-muted-foreground">
                  {t("Every company is on a current plan.")}
                </td>
              </tr>
            )}
            {rows.map((r) => {
              const picked = choice[r.company_id] ?? r.suggested_plan_id ?? "";
              const plan = plans.find((p) => p.id === picked);
              const price =
                plan?.prices.find(
                  (p) => p.currency === r.currency && p.billing_interval === r.billing_interval,
                )?.amount_cents ?? null;
              const tooSmall = plan?.max_employees != null && r.employees > plan.max_employees;
              const tooLittle =
                plan?.storage_gb != null && Number(r.used_bytes) > plan.storage_gb * 1e9;
              return (
                <tr key={r.company_id} className="align-top">
                  <td className="px-5 py-3">
                    <Link
                      to="/companies"
                      search={{ company: r.company_id }}
                      className="font-medium text-foreground hover:underline"
                    >
                      {r.company_name}
                    </Link>
                    <p className="text-xs text-muted-foreground">{t(r.sub_status)}</p>
                  </td>
                  <td className="px-3 py-3">
                    <p className="text-foreground">{t(r.current_plan)}</p>
                    <p className="text-xs text-muted-foreground">
                      {r.current_price_cents != null
                        ? `${formatMoney(r.current_price_cents, "USD")} ${t("/month")}`
                        : "—"}
                    </p>
                  </td>
                  <td className="px-3 py-3 text-xs text-muted-foreground">
                    <p className="flex items-center gap-1">
                      <Users className="h-3 w-3" />
                      {r.employees}
                    </p>
                    <p className="flex items-center gap-1">
                      <HardDrive className="h-3 w-3" />
                      {formatBytes(Number(r.used_bytes))}
                    </p>
                  </td>
                  <td className="px-3 py-3">
                    <select
                      className="h-8 rounded-md border border-input bg-transparent px-2 text-sm"
                      value={picked}
                      onChange={(e) => setChoice((c) => ({ ...c, [r.company_id]: e.target.value }))}
                      aria-label={t("New plan for {name}", { name: r.company_name })}
                    >
                      <option value="">{t("Choose…")}</option>
                      {plans.map((p) => (
                        <option key={p.id} value={p.id}>
                          {t(p.name)}
                          {p.id === r.suggested_plan_id ? ` (${t("fits")})` : ""}
                        </option>
                      ))}
                    </select>
                    {!r.suggested_plan_id && (
                      <p className="mt-1 text-xs text-warning-foreground">
                        {t("No standard plan fits; consider Custom Enterprise.")}
                      </p>
                    )}
                    {(tooSmall || tooLittle) && (
                      <p className="mt-1 text-xs text-destructive">
                        {tooSmall
                          ? t("Has more people than this plan allows.")
                          : t("Stores more than this plan includes.")}
                      </p>
                    )}
                  </td>
                  <td className="px-3 py-3 tabular-nums text-foreground">
                    {plan?.is_custom
                      ? t("Set on the company")
                      : price != null
                        ? `${formatMoney(price, r.currency)} ${r.billing_interval === "year" ? t("/year") : t("/month")}`
                        : "—"}
                  </td>
                  <td className="px-3 py-3 text-right">
                    <Button
                      size="sm"
                      disabled={!picked || move.isPending}
                      onClick={() => move.mutate({ company: r.company_id, plan: picked })}
                    >
                      {move.isPending && move.variables?.company === r.company_id ? (
                        <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <ArrowRight className="mr-1.5 h-3.5 w-3.5" />
                      )}
                      {t("Move")}
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="border-t border-border px-5 py-3 text-xs text-muted-foreground">
        {t(
          "Prices shown are in each company's billing currency and period. Moving a company doesn't send an invoice or tell the company; let them know first.",
        )}
      </p>
      {err && (
        <p className="mx-5 mb-4 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {err}
        </p>
      )}
    </div>
  );
}

function Metric({
  icon: Icon,
  label,
  value,
  sub,
  tone = "primary",
}: {
  icon: typeof HardDrive;
  label: string;
  value: string;
  sub?: string;
  tone?: "primary" | "warning" | "muted";
}) {
  const toneCls = {
    primary: "bg-primary-soft text-primary",
    warning: "bg-warning/20 text-warning-foreground",
    muted: "bg-secondary text-muted-foreground",
  }[tone];
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <div className="flex items-center gap-3">
        <div className={`grid h-9 w-9 shrink-0 place-items-center rounded-lg ${toneCls}`}>
          <Icon className="h-4 w-4" />
        </div>
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">{label}</p>
          <p className="truncate text-xl font-semibold text-foreground">{value}</p>
        </div>
      </div>
      {sub && <p className="mt-2 truncate text-xs text-muted-foreground">{sub}</p>}
    </div>
  );
}
