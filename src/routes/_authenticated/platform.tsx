import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useT, translate } from "@/lib/i18n";
import { BillingRenewalsPanel } from "@/components/billing-renewals-panel";
import { CAPABILITY_LABELS, ALL_CAPABILITIES, NO_CAPABILITIES, normalizeCapabilities, planBullets, seatLine, type Capabilities } from "@/lib/capabilities";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import {
  Building2, Users, CreditCard, Activity, Clock, TrendingUp, Loader2,
  Pencil, Plus, Trash2, Star, AlertTriangle, Gift,
} from "lucide-react";
import { errorMessage } from "@/lib/error-message";
import { formatGB, formatMoney, priceFor, type PlanPrice } from "@/lib/pricing";
import { StorageAddonsPanel } from "@/components/storage-addons-admin";

export const Route = createFileRoute("/_authenticated/platform")({
  component: PlatformPage,
});

type CompanyRow = { id: string; name: string; status: string; plan: string; created_at: string };
type SubRow = { company_id: string; status: string; plan_id: string | null };
type PlanRow = {
  id: string; name: string; price_cents: number; capacity: string;
  features: unknown; featured: boolean; active: boolean; sort_order: number;
  capabilities: unknown; max_employees: number | null;
  code: string | null; storage_gb: number | null; is_legacy: boolean; is_custom: boolean;
  plan_prices: PlanPrice[] | null;
};

function PlatformPage() {
  const t = useT("admin");
  const { primaryRole, loading } = useAuth();
  const navigate = useNavigate();

  useEffect(() => {
    if (!loading && primaryRole && primaryRole !== "super_admin") navigate({ to: "/dashboard" });
  }, [loading, primaryRole, navigate]);

  const isSuper = primaryRole === "super_admin";

  const companiesQ = useQuery({
    queryKey: ["platform-companies"],
    enabled: isSuper,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("companies").select("id, name, status, plan, created_at");
      if (error) throw error;
      return (data ?? []) as CompanyRow[];
    },
  });

  const subsQ = useQuery({
    queryKey: ["platform-subs"],
    enabled: isSuper,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("company_subscriptions").select("company_id, status, plan_id");
      if (error) throw error;
      return (data ?? []) as SubRow[];
    },
  });

  const plansQ = useQuery({
    queryKey: ["platform-plans"],
    enabled: isSuper,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("pricing_plans")
        .select("id, name, price_cents, capacity, features, featured, active, sort_order, capabilities, max_employees, code, storage_gb, is_legacy, is_custom, plan_prices(currency, billing_interval, amount_cents)")
        .order("sort_order");
      if (error) throw error;
      return (data ?? []) as unknown as PlanRow[];
    },
  });

  const peopleQ = useQuery({
    queryKey: ["platform-people"],
    enabled: isSuper,
    queryFn: async () => {
      const { count, error } = await supabase
        .from("profiles").select("id", { count: "exact", head: true });
      if (error) throw error;
      return count ?? 0;
    },
  });

  const activityQ = useQuery({
    queryKey: ["platform-activity"],
    enabled: isSuper,
    queryFn: async () => {
      const weekAgo = new Date(Date.now() - 7 * 86_400_000).toISOString();
      const [shifts, punches] = await Promise.all([
        supabase.from("shifts").select("id", { count: "exact", head: true }).gte("starts_at", weekAgo),
        supabase.from("time_punches").select("id", { count: "exact", head: true }).gte("at", weekAgo),
      ]);
      if (shifts.error) throw shifts.error;
      if (punches.error) throw punches.error;
      return { shifts: shifts.count ?? 0, punches: punches.count ?? 0 };
    },
  });

  if (loading || !isSuper) return <div className="text-sm text-muted-foreground">{t("Loading…")}</div>;

  const companies = companiesQ.data ?? [];
  const subs = subsQ.data ?? [];
  const plans = plansQ.data ?? [];
  const planPrice = new Map(plans.map((p) => [p.id, p.price_cents]));

  const byStatus = (s: string) => companies.filter((c) => c.status === s).length;
  const billable = subs.filter((s) => s.status === "active" || s.status === "past_due");
  // Only subscriptions pointing at a real plan contribute revenue.
  const mrrCents = billable.reduce((sum, s) => sum + (s.plan_id ? (planPrice.get(s.plan_id) ?? 0) : 0), 0);
  const unbilled = companies.filter((c) => !subs.some((s) => s.company_id === c.id)).length;
  const newThisWeek = companies.filter((c) => Date.now() - new Date(c.created_at).getTime() < 7 * 86_400_000).length;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold text-foreground">{t("Platform")}</h1>
        <p className="text-sm text-muted-foreground">
          {t("Analytics and subscription plans across every company on Scheduling Pilot.")}
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Metric icon={Building2} label={t("Companies")} value={String(companies.length)}
          sub={t("{active} active · {pending} pending", { active: byStatus("active"), pending: byStatus("pending") })} />
        <Metric icon={Users} label={t("People")} value={peopleQ.isLoading ? "…" : String(peopleQ.data ?? 0)}
          sub={t("profiles across all tenants")} tone="muted" />
        <Metric icon={TrendingUp} label={t("Est. MRR")} value={`$${(mrrCents / 100).toLocaleString()}`}
          sub={billable.length === 1 ? t("1 billable subscription") : t("{n} billable subscriptions", { n: billable.length })} tone="success" />
        <Metric icon={AlertTriangle} label={t("Needs attention")}
          value={String(byStatus("pending") + byStatus("past_due") + byStatus("suspended"))}
          sub={t("{n} awaiting approval", { n: byStatus("pending") })} tone="warning" />
      </div>

      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Metric icon={Activity} label={t("Shifts this week")}
          value={activityQ.isLoading ? "…" : String(activityQ.data?.shifts ?? 0)} tone="muted" />
        <Metric icon={Clock} label={t("Punches this week")}
          value={activityQ.isLoading ? "…" : String(activityQ.data?.punches ?? 0)} tone="muted" />
        <Metric icon={Building2} label={t("New this week")} value={String(newThisWeek)} tone="muted" />
        <Metric icon={CreditCard} label={t("No subscription yet")} value={String(unbilled)}
          sub={t("treated as trial")} tone="muted" />
      </div>

      {byStatus("pending") > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-warning/40 bg-warning/15 p-4">
          <p className="text-sm text-warning-foreground">
            <span className="font-medium">{byStatus("pending") === 1 ? t("1 company") : t("{n} companies", { n: byStatus("pending") })}</span>{" "}
            {t("waiting for approval — until approved, nobody there can sign in.")}
          </p>
          <Button asChild size="sm" variant="outline">
            <Link to="/companies">{t("Review companies")}</Link>
          </Button>
        </div>
      )}

      <PlansPanel plans={plans} subs={subs} isLoading={plansQ.isLoading} />

      <StorageAddonsPanel />

      <BillingRenewalsPanel />

      <TrialSettingsPanel plans={plans} />

      <GlobalSettingsPanel />
    </div>
  );
}

function Metric({
  icon: Icon, label, value, sub, tone = "primary",
}: {
  icon: typeof Building2; label: string; value: string; sub?: string;
  tone?: "primary" | "success" | "warning" | "muted";
}) {
  const toneCls = {
    primary: "bg-primary-soft text-primary",
    success: "bg-success/15 text-success",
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

/* ------------------------------ pricing plans ------------------------------ */

function PlansPanel({ plans, subs, isLoading }: { plans: PlanRow[]; subs: SubRow[]; isLoading: boolean }) {
  const t = useT("admin");
  const qc = useQueryClient();
  const [editing, setEditing] = useState<PlanRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showOld, setShowOld] = useState(false);
  const trialQ = useQuery({ queryKey: ["app-settings", "trial"], queryFn: fetchTrialSettings });

  // A plan that a company is on, or that the free trial hands out, can't be
  // deleted: the company would be left with no plan and no features.
  const companiesOn = (id: string) => subs.filter((x) => x.plan_id === id).length;
  const isTrialPlan = (pl: PlanRow) => !!trialQ.data && pl.name.toLowerCase() === trialQ.data.plan.toLowerCase();
  const current = plans.filter((pl) => !pl.is_legacy);
  const old = plans.filter((pl) => pl.is_legacy);

  const invalidate = () => {
    qc.invalidateQueries({ queryKey: ["platform-plans"] });
    qc.invalidateQueries({ queryKey: ["pricing-plans-billing"] });
  };

  const save = useMutation({
    mutationFn: async (v: {
      id?: string; name: string; price_cents: number; capacity: string;
      features: string[]; active: boolean; sort_order: number;
      capabilities: Capabilities; max_employees: number | null;
      storage_gb: number | null; prices: PlanPrice[];
    }) => {
      const payload = {
        name: v.name, price_cents: v.price_cents, capacity: v.capacity,
        features: v.features, active: v.active, sort_order: v.sort_order,
        capabilities: v.capabilities, max_employees: v.max_employees,
        updated_at: new Date().toISOString(),
      };
      let id = v.id;
      if (id) {
        const { error } = await supabase.from("pricing_plans").update({ ...payload, storage_gb: v.storage_gb }).eq("id", id);
        if (error) throw error;
      } else {
        const { data, error } = await supabase.from("pricing_plans").insert({ ...payload, storage_gb: v.storage_gb }).select("id").single();
        if (error) throw error;
        id = data.id;
      }
      // A blank price means "not sold in this currency / period", so remove it.
      const keep = v.prices.filter((p) => p.amount_cents >= 0);
      const drop = (["USD", "MXN"] as const).flatMap((currency) =>
        (["month", "year"] as const).filter((iv) => !keep.some((p) => p.currency === currency && p.billing_interval === iv))
          .map((iv) => ({ currency, iv })));
      if (keep.length) {
        const { error } = await supabase.from("plan_prices").upsert(
          keep.map((p) => ({ plan_id: id!, ...p, updated_at: new Date().toISOString() })),
          { onConflict: "plan_id,currency,billing_interval" },
        );
        if (error) throw error;
      }
      for (const d of drop) {
        const { error } = await supabase.from("plan_prices").delete()
          .eq("plan_id", id!).eq("currency", d.currency).eq("billing_interval", d.iv);
        if (error) throw error;
      }
    },
    onSuccess: () => { invalidate(); setEditing(null); setCreating(false); setErr(null); },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  // Exactly one plan can be featured, so clear the others in the same action.
  const feature = useMutation({
    mutationFn: async (id: string) => {
      const { error: clearErr } = await supabase.from("pricing_plans").update({ featured: false }).neq("id", id);
      if (clearErr) throw clearErr;
      const { error } = await supabase.from("pricing_plans").update({ featured: true }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { invalidate(); setErr(null); },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  const del = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("pricing_plans").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => { invalidate(); setErr(null); },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  return (
    <div className="rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-5 py-4">
        <div>
          <h2 className="text-sm font-semibold text-foreground">{t("Subscription plans")}</h2>
          <p className="text-xs text-muted-foreground">{t("Shown on the public pricing page and used to compute MRR.")}</p>
        </div>
        <Button size="sm" onClick={() => { setErr(null); setCreating(true); }}>
          <Plus className="mr-2 h-4 w-4" />{t("Add plan")}
        </Button>
      </div>

      <div className="p-5">
        {isLoading ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t("Loading…")}</p>
        ) : plans.length === 0 ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{t("No plans defined.")}</p>
        ) : (
          <>
            <ul className="divide-y divide-border">
              {current.map((pl) => (
                <PlanListRow key={pl.id} plan={pl} companies={companiesOn(pl.id)} trial={isTrialPlan(pl)}
                  busy={feature.isPending || del.isPending}
                  onFeature={() => feature.mutate(pl.id)}
                  onEdit={() => { setErr(null); setEditing(pl); }}
                  onDelete={() => {
                    if (window.confirm(t("Delete the {name} plan? This can't be undone.", { name: pl.name }))) del.mutate(pl.id);
                  }} />
              ))}
            </ul>

            {old.length > 0 && (
              <div className="mt-4 rounded-lg border border-border">
                <button type="button" onClick={() => setShowOld((v) => !v)}
                  className="flex w-full items-center justify-between px-3 py-2 text-left text-sm text-muted-foreground hover:bg-accent">
                  <span>{t("Old plans, no longer sold ({n})", { n: old.length })}</span>
                  <span className="text-xs">{showOld ? t("Hide") : t("Show")}</span>
                </button>
                {showOld && (
                  <div className="border-t border-border px-3">
                    <p className="pt-2 text-xs text-muted-foreground">
                      {t("Kept for the companies still on them. Move those companies in the Storage Center, and pick a new trial plan below; then you can delete these.")}
                    </p>
                    <ul className="divide-y divide-border">
                      {old.map((pl) => (
                        <PlanListRow key={pl.id} plan={pl} companies={companiesOn(pl.id)} trial={isTrialPlan(pl)}
                          busy={del.isPending}
                          onEdit={() => { setErr(null); setEditing(pl); }}
                          onDelete={() => {
                            if (window.confirm(t("Delete the {name} plan? This can't be undone.", { name: pl.name }))) del.mutate(pl.id);
                          }} />
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </>
        )}
        {err && <p className="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>}
      </div>

      <PlanDialog
        open={creating || !!editing}
        plan={editing}
        nextSort={(plans[plans.length - 1]?.sort_order ?? 0) + 1}
        pending={save.isPending}
        onCancel={() => { setCreating(false); setEditing(null); }}
        onSave={(v) => save.mutate({ id: editing?.id, ...v })}
      />
    </div>
  );
}

function PlanListRow({
  plan: p, companies, trial, busy, onFeature, onEdit, onDelete,
}: {
  plan: PlanRow; companies: number; trial: boolean; busy: boolean;
  onFeature?: () => void; onEdit: () => void; onDelete: () => void;
}) {
  const t = useT("admin");
  const inUse = companies > 0 || trial;
  const reason = companies > 0
    ? (companies === 1 ? t("1 company is on this plan") : t("{n} companies are on this plan", { n: companies }))
    : trial ? t("The free trial uses this plan") : "";
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-2">
          <p className="truncate text-sm font-medium text-foreground">{p.name}</p>
          {p.featured && (
            <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[11px] font-medium text-primary">{t("Recommended")}</span>
          )}
          {!p.active && !p.is_legacy && (
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{t("Hidden")}</span>
          )}
          {trial && (
            <span className="rounded-full bg-secondary px-2 py-0.5 text-[11px] font-medium text-muted-foreground">{t("Trial plan")}</span>
          )}
        </div>
        <p className="truncate text-xs text-muted-foreground">
          {planPriceLine(p)} · {seatLine(p.max_employees)} · {p.storage_gb == null ? t("no storage set") : formatGB(Number(p.storage_gb))}
          {" · "}{companies === 1 ? t("1 company") : t("{n} companies", { n: companies })}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {onFeature && !p.featured && p.active && (
          <Button variant="ghost" size="sm" title={t("Make this the recommended plan")}
            disabled={busy} onClick={onFeature}>
            <Star className="h-4 w-4" />
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={onEdit}>
          <Pencil className="mr-1.5 h-3.5 w-3.5" />{p.is_legacy ? t("Edit") : t("Edit prices")}
        </Button>
        <Button variant="ghost" size="sm" className="text-destructive hover:bg-destructive/10 hover:text-destructive"
          disabled={busy || inUse} title={inUse ? reason : undefined}
          onClick={onDelete} aria-label={t("Delete {name}", { name: p.name })}>
          <Trash2 className="h-4 w-4" />
        </Button>
      </div>
    </li>
  );
}

async function fetchTrialSettings() {
  const { data, error } = await supabase
    .from("app_settings").select("key, value").in("key", ["trial_days", "trial_plan"]);
  if (error) throw error;
  const byKey = new Map((data ?? []).map((r) => [r.key, r.value]));
  return {
    days: Number(byKey.get("trial_days") ?? 30),
    plan: String(byKey.get("trial_plan") ?? "Enterprise"),
  };
}

const PRICE_SLOTS = [
  { key: "usd_month", currency: "USD", interval: "month", label: "USD per month" },
  { key: "usd_year", currency: "USD", interval: "year", label: "USD per year" },
  { key: "mxn_month", currency: "MXN", interval: "month", label: "MXN per month" },
  { key: "mxn_year", currency: "MXN", interval: "year", label: "MXN per year" },
] as const;

/** "$9.99 USD · $119 MXN /mo" for the plan list. */
function planPriceLine(p: PlanRow): string {
  const prices = p.plan_prices ?? [];
  const usd = priceFor(prices, "USD", "month");
  const mxn = priceFor(prices, "MXN", "month");
  if (usd == null && mxn == null) {
    return p.is_custom ? translate("Custom price") : `${formatMoney(p.price_cents, "USD")} ${translate("/mo")}`;
  }
  return [usd != null ? formatMoney(usd, "USD") : null, mxn != null ? formatMoney(mxn, "MXN") : null]
    .filter(Boolean).join(" · ") + " " + translate("/mo");
}

function PlanDialog({
  open, plan, nextSort, pending, onCancel, onSave,
}: {
  open: boolean; plan: PlanRow | null; nextSort: number; pending: boolean;
  onCancel: () => void;
  onSave: (v: { name: string; price_cents: number; capacity: string; features: string[]; active: boolean; sort_order: number; capabilities: Capabilities; max_employees: number | null; storage_gb: number | null; prices: PlanPrice[] }) => void;
}) {
  const t = useT("admin");
  const [name, setName] = useState("");
  const [price, setPrice] = useState("0");
  const [features, setFeatures] = useState("");
  const [active, setActive] = useState(true);
  const [caps, setCaps] = useState<Capabilities>(NO_CAPABILITIES);
  const [maxEmployees, setMaxEmployees] = useState("");
  const [storage, setStorage] = useState("");
  const [prices, setPrices] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setName(plan?.name ?? "");
    setPrice(plan ? String(plan.price_cents / 100) : "0");
    setFeatures(Array.isArray(plan?.features) ? (plan!.features as string[]).join("\n") : "");
    setActive(plan?.active ?? true);
    setCaps(normalizeCapabilities(plan?.capabilities));
    setMaxEmployees(plan?.max_employees != null ? String(plan.max_employees) : "");
    setStorage(plan?.storage_gb != null ? String(Number(plan.storage_gb)) : "");
    const next: Record<string, string> = {};
    for (const slot of PRICE_SLOTS) {
      const c = priceFor(plan?.plan_prices ?? [], slot.currency, slot.interval);
      next[slot.key] = c == null ? "" : String(c / 100);
    }
    setPrices(next);
  }, [open, plan]);

  const priceList: PlanPrice[] = PRICE_SLOTS.flatMap((slot) => {
    const raw = (prices[slot.key] ?? "").trim();
    if (raw === "" || !Number.isFinite(Number(raw))) return [];
    return [{ currency: slot.currency, billing_interval: slot.interval, amount_cents: Math.max(0, Math.round(Number(raw) * 100)) }];
  });
  const usdMonthly = priceFor(priceList, "USD", "month");
  const storageGb = storage.trim() === "" ? null : Math.max(0, Number(storage));

  const grantedCount = CAPABILITY_LABELS.filter((c) => caps[c.key]).length;
  const seatCap = maxEmployees.trim() === "" ? null : Math.max(1, Math.round(Number(maxEmployees)));
  const previewBullets = planBullets(caps, features.split("\n").map((f) => f.trim()).filter(Boolean));

  return (
    <Dialog open={open} onOpenChange={(o) => { if (!o) onCancel(); }}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader><DialogTitle>{plan ? t("Edit plan") : t("New plan")}</DialogTitle></DialogHeader>
        <div className="space-y-3 py-2">
          <div className="space-y-1.5">
            <Label htmlFor="pl-name">{t("Name")}</Label>
            <Input id="pl-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={t("e.g. Pro")} />
          </div>
          <div className="space-y-1.5 rounded-lg border border-border p-3">
            <Label className="text-sm">{t("Prices (before tax)")}</Label>
            <div className="grid grid-cols-2 gap-3">
              {PRICE_SLOTS.map((slot) => (
                <div key={slot.key} className="space-y-1">
                  <Label htmlFor={"pl-" + slot.key} className="text-xs text-muted-foreground">{t(slot.label)}</Label>
                  <Input id={"pl-" + slot.key} type="number" min={0} step="0.01" value={prices[slot.key] ?? ""}
                    placeholder={t("Not sold")}
                    onChange={(e) => setPrices((p) => ({ ...p, [slot.key]: e.target.value }))} />
                </div>
              ))}
            </div>
            <p className="text-xs text-muted-foreground">{t("Blank means the plan isn’t sold that way. Annual is usually 10 × monthly (2 months free).")}</p>
            {plan && (
              <p className="rounded-md bg-warning/15 px-2 py-1.5 text-xs text-warning-foreground">
                {t("A new price applies to every company on this plan from its next invoice. Our terms promise 30 days' notice before a price goes up, so tell customers first.")}
              </p>
            )}
            {usdMonthly == null && (
              <div className="space-y-1 pt-1">
                <Label htmlFor="pl-price" className="text-xs text-muted-foreground">{t("Fallback price (USD / month), for plans with no prices above")}</Label>
                <Input id="pl-price" type="number" min={0} value={price} onChange={(e) => setPrice(e.target.value)} />
              </div>
            )}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="pl-storage">{t("Included storage (GB)")}</Label>
              <Input id="pl-storage" type="number" min={0} step="0.5" value={storage}
                placeholder={t("None")} onChange={(e) => setStorage(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pl-cap">{t("Capacity label")}</Label>
              {/* Derived from the seat limit rather than typed, so the pricing
                  card can't advertise a headcount the plan doesn't enforce. */}
              <Input id="pl-cap" value={seatLine(seatCap)} readOnly className="bg-muted/40 text-muted-foreground" />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="pl-seats">{t("Employee limit")}</Label>
            <Input
              id="pl-seats"
              type="number"
              min={1}
              placeholder={t("Leave blank for unlimited")}
              value={maxEmployees}
              onChange={(e) => setMaxEmployees(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {t("Approving a join request past this number is refused. Blank means unlimited.")}
            </p>
          </div>

          {/* The real gate. `features` below is only marketing copy for the
              pricing page — these checkboxes are what the app enforces. */}
          <div className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex items-center justify-between">
              <Label className="text-sm">{t("Included features")}</Label>
              <div className="flex items-center gap-2">
                <span className="text-xs text-muted-foreground">{t("{n} of {total}", { n: grantedCount, total: CAPABILITY_LABELS.length })}</span>
                <button
                  type="button"
                  className="text-xs font-medium text-primary hover:underline"
                  onClick={() => setCaps(ALL_CAPABILITIES)}
                >
                  {t("All")}
                </button>
                <button
                  type="button"
                  className="text-xs font-medium text-primary hover:underline"
                  onClick={() => setCaps(NO_CAPABILITIES)}
                >
                  {t("None")}
                </button>
              </div>
            </div>
            <div className="grid max-h-56 grid-cols-1 gap-1.5 overflow-y-auto sm:grid-cols-2">
              {CAPABILITY_LABELS.map((c) => (
                <label key={c.key} className="flex cursor-pointer items-start gap-2 rounded-md p-1.5 hover:bg-accent">
                  <input
                    type="checkbox"
                    className="mt-0.5 h-4 w-4 shrink-0"
                    checked={caps[c.key]}
                    onChange={(e) => setCaps((p) => ({ ...p, [c.key]: e.target.checked }))}
                  />
                  <span className="min-w-0">
                    <span className="block text-sm text-foreground">{t(c.label)}</span>
                    <span className="block text-xs text-muted-foreground">{t(c.hint)}</span>
                  </span>
                </label>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="pl-feat">{t("Extra bullets (one per line)")}</Label>
            <Textarea id="pl-feat" rows={3} value={features} onChange={(e) => setFeatures(e.target.value)}
              placeholder={t("Priority support")} />
            <p className="text-xs text-muted-foreground">
              {t("For things that aren't features above, like support terms. Lines that repeat a ticked feature are dropped.")}
            </p>
          </div>

          {/* What the public pricing card and the Billing page will show. Built
              from the ticks above, so the promise and the product stay in step. */}
          <div className="rounded-lg border border-border bg-secondary/30 p-3">
            <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{t("Pricing card preview")}</p>
            <p className="mt-1.5 text-sm font-semibold text-foreground">{name || t("Untitled plan")}</p>
            <p className="text-xs text-muted-foreground">
              {usdMonthly != null ? `${formatMoney(usdMonthly, "USD")} ${t("/month")}` : t("Custom")} · {seatLine(seatCap)}{storageGb != null ? ` · ${formatGB(storageGb)}` : ""}
            </p>
            <ul className="mt-2 space-y-0.5">
              {previewBullets.length === 0 && (
                <li className="text-xs text-muted-foreground">{t("No features ticked — the card will list nothing.")}</li>
              )}
              {previewBullets.map((b) => (
                <li key={b} className="flex items-center gap-1.5 text-xs text-foreground">
                  <Star className="h-3 w-3 text-success" />{b}
                </li>
              ))}
            </ul>
          </div>
          <label className="flex cursor-pointer items-center gap-2 text-sm">
            <input type="checkbox" className="h-4 w-4" checked={active} onChange={(e) => setActive(e.target.checked)} />
            <span className="text-foreground">{t("Visible on the public pricing page")}</span>
          </label>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onCancel}>{t("Cancel")}</Button>
          <Button
            disabled={!name.trim() || pending}
            onClick={() => onSave({
              name: name.trim(),
              price_cents: usdMonthly ?? Math.max(0, Math.round(Number(price) * 100)),
              storage_gb: storageGb,
              prices: priceList,
              capacity: seatCap == null ? "Unlimited employees" : `Up to ${seatCap} employees`, // stored in English whatever language the admin uses
              features: features.split("\n").map((f) => f.trim()).filter(Boolean),
              active,
              sort_order: plan?.sort_order ?? nextSort,
              capabilities: caps,
              max_employees: seatCap,
            })}
          >
            {pending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}{t("Save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* ----------------------------- global settings ----------------------------- */

function GlobalSettingsPanel() {
  const t = useT("admin");
  const qc = useQueryClient();
  const [err, setErr] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ["app-settings", "payments_enabled"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("app_settings").select("value").eq("key", "payments_enabled").maybeSingle();
      if (error) throw error;
      return data?.value === true;
    },
  });

  const toggle = useMutation({
    mutationFn: async (enabled: boolean) => {
      const { error } = await supabase.from("app_settings").upsert(
        { key: "payments_enabled", value: enabled, updated_at: new Date().toISOString() },
        { onConflict: "key" },
      );
      if (error) throw error;
    },
    onSuccess: () => { qc.invalidateQueries({ queryKey: ["app-settings", "payments_enabled"] }); setErr(null); },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex items-start gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
            <CreditCard className="h-5 w-5" />
          </div>
          <div>
            <h2 className="text-sm font-semibold text-foreground">{t("Card payments")}</h2>
            <p className="text-sm text-muted-foreground">
              {t("While off, the public pricing page says cash / invoice billing. Turn on once Stripe checkout is connected.")}
            </p>
          </div>
        </div>
        <label className="inline-flex cursor-pointer select-none items-center gap-2">
          <span className="text-sm text-muted-foreground">{q.data ? t("On") : t("Off")}</span>
          <input
            type="checkbox"
            className="relative h-5 w-9 appearance-none rounded-full bg-muted transition-colors before:absolute before:left-0.5 before:top-0.5 before:h-4 before:w-4 before:rounded-full before:bg-background before:transition-transform before:content-[''] checked:bg-primary checked:before:translate-x-4"
            checked={!!q.data}
            disabled={q.isLoading || toggle.isPending}
            onChange={(e) => toggle.mutate(e.target.checked)}
          />
        </label>
      </div>
      {err && <p className="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>}
    </div>
  );
}

/* ----------------------------- free trial ----------------------------- */

/**
 * How long a new company gets, and on which plan. The clock starts when the
 * company is approved, so changing the length here only affects trials that
 * haven't started yet.
 */
function TrialSettingsPanel({ plans }: { plans: PlanRow[] }) {
  const t = useT("admin");
  const qc = useQueryClient();
  const [days, setDays] = useState("");
  const [plan, setPlan] = useState("");
  const [saved, setSaved] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const q = useQuery({
    queryKey: ["app-settings", "trial"],
    queryFn: fetchTrialSettings,
  });

  useEffect(() => {
    if (!q.data) return;
    setDays(String(q.data.days));
    setPlan(q.data.plan);
  }, [q.data]);

  const save = useMutation({
    mutationFn: async () => {
      const n = Math.max(0, Math.round(Number(days)));
      if (!Number.isFinite(n)) throw new Error(translate("Trial length must be a number of days."));
      const stamp = new Date().toISOString();
      const { error } = await supabase.from("app_settings").upsert(
        [
          { key: "trial_days", value: n, updated_at: stamp },
          { key: "trial_plan", value: plan, updated_at: stamp },
        ],
        { onConflict: "key" },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["app-settings", "trial"] });
      setErr(null);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  return (
    <div className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <div className="flex items-start gap-3">
        <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
          <Gift className="h-5 w-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-foreground">{t("Free trial")}</h2>
          <p className="text-sm text-muted-foreground">
            {t("Every new company starts on a trial of the plan below. The countdown begins when you approve the company, so nobody loses days waiting for review.")}
          </p>

          <div className="mt-4 flex flex-wrap items-end gap-3">
            <div className="w-32 space-y-1.5">
              <Label htmlFor="trial-days">{t("Length (days)")}</Label>
              <Input id="trial-days" type="number" min={0} value={days} onChange={(e) => setDays(e.target.value)} />
            </div>
            <div className="w-48 space-y-1.5">
              <Label htmlFor="trial-plan">{t("Plan granted")}</Label>
              <select
                id="trial-plan"
                className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm"
                value={plan}
                onChange={(e) => setPlan(e.target.value)}
              >
                {plans.filter((p) => !p.is_legacy || p.name === plan).map((p) => (
                  <option key={p.id} value={p.name}>{p.name}</option>
                ))}
                {/* Keep a saved value visible even if that plan was renamed. */}
                {plan && !plans.some((p) => p.name === plan) && <option value={plan}>{t("{plan} (missing)", { plan })}</option>}
              </select>
            </div>
            <Button size="sm" disabled={q.isLoading || save.isPending} onClick={() => save.mutate()}>
              {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              {saved ? t("Saved") : t("Save")}
            </Button>
          </div>

          <p className="mt-2 text-xs text-muted-foreground">
            {t("Setting the length to 0 gives new companies no trial at all.")}
          </p>
          {err && <p className="mt-3 rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>}
        </div>
      </div>
    </div>
  );
}
