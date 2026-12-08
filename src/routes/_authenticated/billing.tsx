import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useT, translate, localeTag } from "@/lib/i18n";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { AlertTriangle, CreditCard, HardDrive, Loader2, Mail, Plus, Users, X } from "lucide-react";
import { errorMessage } from "@/lib/error-message";
import { SUPPORT_EMAIL } from "@/lib/contact";
import {
  BYTES_PER_GB,
  addonPrice,
  formatBytes,
  formatGB,
  formatMoney,
  priceFor,
  useCompanyPlanSummary,
  useSalePlans,
  useStorageAddons,
  type CompanyPlanSummary,
} from "@/lib/pricing";

export const Route = createFileRoute("/_authenticated/billing")({
  component: SubscriptionPage,
});

const STATUS_TONE: Record<string, { label: string; cls: string }> = {
  trialing: { label: "Trial", cls: "bg-primary-soft text-primary" },
  active: { label: "Active", cls: "bg-success/15 text-success" },
  past_due: { label: "Past due", cls: "bg-warning/20 text-warning-foreground" },
  canceled: { label: "Canceled", cls: "bg-destructive/10 text-destructive" },
  inactive: { label: "Inactive", cls: "bg-destructive/10 text-destructive" },
};

/** What each storage bucket holds, in words a customer recognises. */
const BUCKET_LABELS: Record<string, string> = {
  "kiosk-slides": "Time clock slideshow pictures",
};

function SubscriptionPage() {
  const t = useT("admin");
  const { company, primaryRole, loading } = useAuth();
  const isSuper = primaryRole === "super_admin";
  const summaryQ = useCompanyPlanSummary(company?.id);

  if (loading) return <div className="text-sm text-muted-foreground">{t("Loading…")}</div>;

  // A super admin normally belongs to no company, so this page has nothing of
  // theirs to show. Point them at the platform-wide tools instead of a dead end.
  if (!company) {
    return isSuper ? (
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-semibold text-foreground">{t("Subscription & Storage")}</h1>
          <p className="text-sm text-muted-foreground">
            {t(
              "This page shows one company’s own subscription, and your account isn’t attached to a company.",
            )}
          </p>
        </div>
        <div className="rounded-2xl border border-border bg-card p-5 text-sm text-muted-foreground">
          <p>
            {t(
              "Manage subscriptions per tenant from Companies, or see revenue and plans on Platform.",
            )}
          </p>
          <div className="mt-3 flex gap-2">
            <Button asChild size="sm">
              <Link to="/companies">{t("Go to Companies")}</Link>
            </Button>
            <Button asChild size="sm" variant="outline">
              <Link to="/platform">{t("Go to Platform")}</Link>
            </Button>
          </div>
        </div>
      </div>
    ) : (
      <div className="text-sm text-muted-foreground">{t("Join a company first.")}</div>
    );
  }

  const s = summaryQ.data;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">{t("Subscription & Storage")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("Plan, employees and storage for {name}.", { name: company.name })}
        </p>
      </div>

      {summaryQ.isLoading ? (
        <p className="text-sm text-muted-foreground">{t("Loading…")}</p>
      ) : summaryQ.error ? (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {errorMessage(summaryQ.error)}
        </p>
      ) : s ? (
        <>
          <Warnings s={s} />
          <div className="grid gap-6 lg:grid-cols-2">
            <PlanCard s={s} />
            <div className="space-y-6">
              <EmployeesCard s={s} />
              <StorageCard s={s} />
            </div>
          </div>
          <AddonsCard s={s} />
          <PlansCard s={s} />
        </>
      ) : null}
    </div>
  );
}

function Warnings({ s }: { s: CompanyPlanSummary }) {
  const t = useT("admin");
  const blocked =
    s.subscription &&
    (s.subscription.status === "inactive" || s.subscription.status === "canceled");
  const overSeats = s.employee_limit != null && s.employees_used > s.employee_limit;
  return (
    <>
      {blocked && (
        <div className="flex items-start gap-3 rounded-xl border border-destructive/30 bg-destructive/10 p-4">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-destructive" />
          <div className="text-sm">
            <p className="font-medium text-destructive">{t("New schedules are blocked")}</p>
            <p className="text-muted-foreground">
              {t(
                "Existing schedules and shifts stay visible to everyone, but no new schedule can be created until billing is restored.",
              )}
            </p>
          </div>
        </div>
      )}
      {overSeats && (
        <div className="flex items-start gap-3 rounded-xl border border-warning/40 bg-warning/15 p-4">
          <Users className="mt-0.5 h-5 w-5 shrink-0 text-warning-foreground" />
          <div className="text-sm">
            <p className="font-medium text-warning-foreground">{t("Over your employee limit")}</p>
            <p className="text-muted-foreground">
              {t("{seats} people are in this company but the plan covers {limit}.", {
                seats: s.employees_used,
                limit: s.employee_limit ?? 0,
              })}
            </p>
          </div>
        </div>
      )}
    </>
  );
}

function PlanCard({ s }: { s: CompanyPlanSummary }) {
  const t = useT("admin");
  const { primaryRole } = useAuth();
  const isSuper = primaryRole === "super_admin";
  const qc = useQueryClient();
  const [err, setErr] = useState<string | null>(null);
  const sub = s.subscription;
  const tone = STATUS_TONE[sub?.status ?? "trialing"] ?? STATUS_TONE.trialing;
  const interval = sub?.billing_interval ?? "month";

  // Only super admins may write billing; RLS enforces this too.
  const setStatus = useMutation({
    mutationFn: async (status: string) => {
      const { error } = await supabase
        .from("company_subscriptions")
        .update({ status })
        .eq("company_id", s.company_id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["company-plan-summary"] });
      setErr(null);
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  let priceText = "—";
  if (s.price_cents != null) {
    priceText = `${formatMoney(s.price_cents, s.currency)} ${interval === "year" ? t("/year") : t("/month")}`;
  } else if (s.plan?.is_legacy && s.legacy_price_usd_cents != null) {
    priceText = `${formatMoney(s.legacy_price_usd_cents, "USD")} ${t("/month")}`;
  }

  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <div className="flex items-center gap-2 text-sm font-medium text-foreground">
        <CreditCard className="h-4 w-4 text-primary" /> {t("Current subscription")}
      </div>

      {!sub ? (
        <p className="py-6 text-sm text-muted-foreground">
          {t(
            "No subscription record yet — this company is treated as being on trial and can schedule normally.",
          )}
        </p>
      ) : (
        <dl className="mt-4 grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
          <dt className="text-muted-foreground">{t("Status")}</dt>
          <dd>
            <span
              className={`inline-flex rounded-full px-2 py-0.5 text-xs font-medium ${tone.cls}`}
            >
              {t(tone.label)}
            </span>
          </dd>
          <dt className="text-muted-foreground">{t("Plan")}</dt>
          <dd className="font-medium text-foreground">
            {s.plan ? t(s.plan.name) : "—"}
            {s.plan?.is_legacy && (
              <span className="ml-2 rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                {t("Legacy plan")}
              </span>
            )}
          </dd>
          <dt className="text-muted-foreground">{t("Billing")}</dt>
          <dd className="text-foreground">{interval === "year" ? t("Annual") : t("Monthly")}</dd>
          <dt className="text-muted-foreground">{t("Price")}</dt>
          <dd className="text-foreground">{priceText}</dd>
          <dt className="text-muted-foreground">{t("Renews")}</dt>
          <dd className="text-foreground">
            {sub.current_period_end
              ? new Date(sub.current_period_end).toLocaleDateString(localeTag())
              : "—"}
          </dd>
          <dt className="text-muted-foreground">{t("Billing country")}</dt>
          <dd className="text-foreground">
            {s.billing_country ?? t("Not set")} · {s.currency}
          </dd>
        </dl>
      )}

      {s.plan?.is_legacy && (
        <p className="mt-4 rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
          {t(
            "This plan is no longer sold. You keep it, at its current price and limits, until you change plans.",
          )}
        </p>
      )}

      {isSuper && sub && (
        <div className="mt-5 border-t border-border pt-4">
          <Label className="text-xs text-muted-foreground">
            {t("Platform admin — set status")}
          </Label>
          <div className="mt-2 flex flex-wrap gap-2">
            {["trialing", "active", "past_due", "inactive", "canceled"].map((st) => (
              <Button
                key={st}
                size="sm"
                variant={sub.status === st ? "default" : "outline"}
                disabled={setStatus.isPending}
                onClick={() => setStatus.mutate(st)}
              >
                {setStatus.isPending && setStatus.variables === st && (
                  <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" />
                )}
                {t(STATUS_TONE[st].label)}
              </Button>
            ))}
          </div>
        </div>
      )}

      {err && (
        <p className="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {err}
        </p>
      )}

      <p className="mt-5 rounded-lg border border-border bg-muted/30 p-3 text-xs text-muted-foreground">
        {t(
          "You're billed by invoice, paid by bank transfer or cash. Prices are before taxes such as IVA. To change plans or billing period, contact us.",
        )}
      </p>
    </div>
  );
}

function Meter({ used, limit }: { used: number; limit: number | null }) {
  if (limit == null || limit <= 0) return null;
  const pct = Math.min(100, (used / limit) * 100);
  return (
    <Progress
      value={pct}
      className={`mt-3 h-2 ${pct >= 100 ? "[&>div]:bg-destructive" : pct >= 90 ? "[&>div]:bg-warning" : ""}`}
    />
  );
}

function EmployeesCard({ s }: { s: CompanyPlanSummary }) {
  const t = useT("admin");
  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <div className="flex items-center gap-2 text-sm font-medium text-foreground">
        <Users className="h-4 w-4 text-primary" /> {t("Employees")}
      </div>
      <p className="mt-3 text-2xl font-semibold tabular-nums text-foreground">
        {s.employees_used}
        <span className="text-base font-normal text-muted-foreground">
          {" "}
          / {s.employee_limit == null ? t("unlimited") : s.employee_limit}
        </span>
      </p>
      <Meter used={s.employees_used} limit={s.employee_limit} />
      <p className="mt-2 text-xs text-muted-foreground">
        {t("Active and suspended members count. People who left do not.")}
      </p>
    </div>
  );
}

function StorageCard({ s }: { s: CompanyPlanSummary }) {
  const t = useT("admin");
  const st = s.storage;
  const allowanceBytes = st.allowance_gb * BYTES_PER_GB;
  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <div className="flex items-center gap-2 text-sm font-medium text-foreground">
        <HardDrive className="h-4 w-4 text-primary" /> {t("Storage")}
      </div>
      <p className="mt-3 text-2xl font-semibold tabular-nums text-foreground">
        {formatBytes(st.used_bytes)}
        <span className="text-base font-normal text-muted-foreground">
          {" "}
          / {formatGB(st.allowance_gb)}
        </span>
      </p>
      <Meter used={st.used_bytes + (st.reserved_bytes ?? 0)} limit={allowanceBytes || null} />
      {(st.reserved_bytes ?? 0) > 0 && (
        <p className="mt-1 text-xs text-muted-foreground">
          {t("{size} uploading", { size: formatBytes(st.reserved_bytes ?? 0) })}
        </p>
      )}
      <StorageAlert s={s} />

      <dl className="mt-4 grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-sm">
        <dt className="text-muted-foreground">{t("Included with plan")}</dt>
        <dd className="text-right tabular-nums text-foreground">{formatGB(st.included_gb)}</dd>
        <dt className="text-muted-foreground">{t("Add-ons")}</dt>
        <dd className="text-right tabular-nums text-foreground">{formatGB(st.addon_gb)}</dd>
        {st.complimentary_gb > 0 && (
          <>
            <dt className="text-muted-foreground">{t("Complimentary")}</dt>
            <dd className="text-right tabular-nums text-foreground">
              {formatGB(st.complimentary_gb)}
            </dd>
          </>
        )}
        <dt className="border-t border-border pt-1 font-medium text-foreground">
          {t("Total allowance")}
        </dt>
        <dd className="border-t border-border pt-1 text-right font-medium tabular-nums text-foreground">
          {formatGB(st.allowance_gb)}
        </dd>
      </dl>

      {st.by_bucket.length > 0 && (
        <div className="mt-4">
          <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("What uses it")}
          </p>
          <ul className="mt-1 space-y-1 text-sm">
            {st.by_bucket.map((b) => (
              <li key={b.bucket} className="flex justify-between gap-3">
                <span className="text-foreground">
                  {t(BUCKET_LABELS[b.bucket] ?? b.bucket)}
                  <span className="text-muted-foreground">
                    {" "}
                    · {b.files === 1 ? t("1 file") : t("{n} files", { n: b.files })}
                  </span>
                </span>
                <span className="tabular-nums text-foreground">{formatBytes(Number(b.bytes))}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="mt-3 text-xs text-muted-foreground">
        {t("Storage counts uploaded files. Schedules, timecards and other records don't count.")}
      </p>
    </div>
  );
}

/**
 * Warnings at 80%, 90% and full. What "full" means depends on whether the
 * platform admin has switched the limit on for this company.
 */
function StorageAlert({ s }: { s: CompanyPlanSummary }) {
  const t = useT("admin");
  const st = s.storage;
  const allowance = st.allowance_gb * BYTES_PER_GB;
  const enforced = !!st.enforced;
  if (!allowance) {
    return st.used_bytes > 0 ? (
      <p className="mt-2 text-xs text-warning-foreground">
        {t("Your plan includes no storage. Add storage to keep uploading.")}
      </p>
    ) : null;
  }
  const pct = ((st.used_bytes + (st.reserved_bytes ?? 0)) / allowance) * 100;
  if (pct < 80) {
    return enforced ? (
      <p className="mt-2 text-xs text-muted-foreground">
        {t("Uploads stop when storage is full.")}
      </p>
    ) : null;
  }
  const full = pct >= 100;
  // 80% and 90% get the same amber note; full turns red.
  const text = full
    ? enforced
      ? t("Storage is full. New uploads are refused until you delete files or add storage.")
      : t("You're over your storage allowance. Delete files or add storage.")
    : t("Storage is {pct}% full.", { pct: Math.floor(pct) });
  return (
    <p
      className={`mt-2 flex items-start gap-1.5 rounded-md px-2 py-1.5 text-xs ${full ? "bg-destructive/10 text-destructive" : "bg-warning/15 text-warning-foreground"}`}
    >
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      {text}
    </p>
  );
}

function AddonsCard({ s }: { s: CompanyPlanSummary }) {
  const t = useT("admin");
  const qc = useQueryClient();
  const addonsQ = useStorageAddons();
  const [pick, setPick] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const addons = addonsQ.data ?? [];

  const refresh = () => qc.invalidateQueries({ queryKey: ["company-plan-summary"] });

  const request = useMutation({
    mutationFn: async (addonId: string) => {
      const { error } = await supabase.rpc("request_storage_addon", {
        _company: s.company_id,
        _addon: addonId,
        _quantity: 1,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      refresh();
      setErr(null);
      setPick("");
      setSent(true);
      setTimeout(() => setSent(false), 4000);
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  const cancel = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc("set_storage_addon_status", {
        _id: id,
        _status: "canceled",
      });
      if (error) throw error;
    },
    onSuccess: () => {
      refresh();
      setErr(null);
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <h2 className="text-sm font-medium text-foreground">{t("Storage add-ons")}</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        {t(
          "Billed monthly and combinable. We review each request and add it to your next invoice.",
        )}
      </p>

      {s.addons.length > 0 && (
        <ul className="mt-4 divide-y divide-border">
          {s.addons.map((a) => (
            <li
              key={a.id}
              className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm"
            >
              <span className="text-foreground">
                +{formatGB(a.gb * a.quantity)}
                {a.price_cents != null && (
                  <span className="text-muted-foreground">
                    {" "}
                    · {formatMoney(a.price_cents * a.quantity, s.currency)} {t("/month")}
                  </span>
                )}
              </span>
              <span className="flex items-center gap-2">
                <span
                  className={`rounded-full px-2 py-0.5 text-xs font-medium ${a.status === "approved" ? "bg-success/15 text-success" : "bg-warning/20 text-warning-foreground"}`}
                >
                  {a.status === "approved" ? t("Active") : t("Awaiting approval")}
                </span>
                {a.status === "requested" && (
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={cancel.isPending}
                    onClick={() => cancel.mutate(a.id)}
                    aria-label={t("Withdraw request")}
                  >
                    <X className="h-4 w-4" />
                  </Button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}

      <div className="mt-4 flex flex-wrap items-end gap-2">
        <div className="space-y-1.5">
          <Label htmlFor="addon-pick" className="text-xs">
            {t("Add storage")}
          </Label>
          <select
            id="addon-pick"
            className="h-9 min-w-56 rounded-md border border-input bg-transparent px-3 text-sm shadow-sm"
            value={pick}
            onChange={(e) => setPick(e.target.value)}
          >
            <option value="">{t("Choose an amount")}</option>
            {addons.map((a) => {
              const price = addonPrice(a, s.currency);
              return (
                <option key={a.id} value={a.id}>
                  +{formatGB(a.gb)}
                  {price != null
                    ? ` · ${formatMoney(price, s.currency)} ${translate("/month")}`
                    : ""}
                </option>
              );
            })}
          </select>
        </div>
        <Button
          size="sm"
          disabled={!pick || request.isPending}
          onClick={() => request.mutate(pick)}
        >
          {request.isPending ? (
            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
          ) : (
            <Plus className="mr-2 h-4 w-4" />
          )}
          {t("Request")}
        </Button>
        {sent && <span className="text-sm text-success">{t("Request sent.")}</span>}
      </div>
      {err && (
        <p className="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
          {err}
        </p>
      )}
    </div>
  );
}

function PlansCard({ s }: { s: CompanyPlanSummary }) {
  const t = useT("admin");
  const plansQ = useSalePlans();
  const interval = s.subscription?.billing_interval ?? "month";
  const plans = plansQ.data ?? [];

  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-medium text-foreground">{t("Plans")}</h2>
        <Button asChild size="sm" variant="outline">
          <a
            href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(`Plan change: ${s.company_name}`)}`}
          >
            <Mail className="mr-2 h-4 w-4" />
            {t("Ask to change plan")}
          </a>
        </Button>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
        {plans.map((p) => {
          const isCurrent = p.id === s.plan?.id;
          const price = priceFor(p.prices, s.currency, interval);
          return (
            <div
              key={p.id}
              className={`rounded-xl border p-4 ${isCurrent ? "border-primary bg-primary-soft/40" : "border-border"}`}
            >
              <p className="text-sm font-semibold text-foreground">{t(p.name)}</p>
              <p className="mt-1 text-lg font-semibold tabular-nums text-foreground">
                {p.is_custom || price == null ? t("Custom") : formatMoney(price, s.currency)}
              </p>
              {!p.is_custom && price != null && (
                <p className="text-[11px] text-muted-foreground">
                  {interval === "year" ? t("/year") : t("/month")}
                </p>
              )}
              <p className="mt-2 text-xs text-muted-foreground">
                {p.max_employees == null
                  ? t("Employees to fit")
                  : t("Up to {n} employees", { n: p.max_employees })}
              </p>
              <p className="text-xs text-muted-foreground">
                {p.storage_gb == null
                  ? t("Storage to fit")
                  : t("{gb} storage", { gb: formatGB(p.storage_gb) })}
              </p>
              {isCurrent && (
                <p className="mt-2 text-xs font-medium text-primary">{t("Current plan")}</p>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
