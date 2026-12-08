import { useEffect, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { HardDrive, Loader2, Plus, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useT } from "@/lib/i18n";
import { errorMessage } from "@/lib/error-message";
import {
  addonPrice,
  formatBytes,
  formatGB,
  formatMoney,
  useCompanyPlanSummary,
  useStorageAddons,
} from "@/lib/pricing";

/**
 * Platform admin, one company: billing country (which sets the currency),
 * billing period, storage it gets on top of its plan, and its add-ons.
 */
export function CompanyPlanAdmin({ companyId }: { companyId: string }) {
  const t = useT("admin");
  const qc = useQueryClient();
  const summaryQ = useCompanyPlanSummary(companyId);
  const addonsQ = useStorageAddons();
  const s = summaryQ.data;

  const [country, setCountry] = useState("");
  const [interval, setBillingInterval] = useState<"month" | "year">("month");
  const [comp, setComp] = useState("0");
  const [storageOverride, setStorageOverride] = useState("");
  const [priceOverride, setPriceOverride] = useState("");
  const [grant, setGrant] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    if (!s) return;
    setCountry(s.billing_country ?? "");
    setBillingInterval(s.subscription?.billing_interval ?? "month");
    setComp(String(Number(s.subscription?.complimentary_storage_gb ?? 0)));
    setStorageOverride(
      s.subscription?.storage_gb_override != null
        ? String(Number(s.subscription.storage_gb_override))
        : "",
    );
    setPriceOverride(
      s.subscription?.price_override_cents != null
        ? String(s.subscription.price_override_cents / 100)
        : "",
    );
  }, [s]);

  const refresh = () => {
    for (const key of [
      "company-plan-summary",
      "storage-addon-requests",
      "company-subscription",
      "billing-overview",
    ]) {
      qc.invalidateQueries({ queryKey: [key] });
    }
  };

  const save = useMutation({
    mutationFn: async () => {
      const num = (v: string) => (v.trim() === "" ? null : Number(v));
      const so = num(storageOverride);
      const po = num(priceOverride);
      if (
        (so != null && !Number.isFinite(so)) ||
        (po != null && !Number.isFinite(po)) ||
        !Number.isFinite(Number(comp))
      ) {
        throw new Error(t("Numbers only, please."));
      }
      const { error } = await supabase.rpc("set_company_billing_profile", {
        _company: companyId,
        _country: country,
        _interval: interval,
        _complimentary_gb: Math.max(0, Number(comp) || 0),
        _storage_override_gb: so,
        _price_override_cents: po == null ? null : Math.round(po * 100),
      });
      if (error) throw error;
    },
    onSuccess: () => {
      refresh();
      setErr(null);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  // A platform admin adding storage directly: request, then approve.
  const grantAddon = useMutation({
    mutationFn: async (addonId: string) => {
      const { data, error } = await supabase.rpc("request_storage_addon", {
        _company: companyId,
        _addon: addonId,
        _quantity: 1,
      });
      if (error) throw error;
      const id = (data as unknown as { id: string }).id;
      const { error: e2 } = await supabase.rpc("set_storage_addon_status", {
        _id: id,
        _status: "approved",
      });
      if (e2) throw e2;
    },
    onSuccess: () => {
      refresh();
      setErr(null);
      setGrant("");
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  const setStatus = useMutation({
    mutationFn: async (v: { id: string; status: "approved" | "rejected" | "canceled" }) => {
      const { error } = await supabase.rpc("set_storage_addon_status", {
        _id: v.id,
        _status: v.status,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      refresh();
      setErr(null);
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  if (summaryQ.isLoading) return <p className="text-sm text-muted-foreground">{t("Loading…")}</p>;
  if (!s) return null;
  const cur = country.trim().toUpperCase() === "MX" ? "MXN" : "USD";

  return (
    <div className="space-y-3">
      <h3 className="flex items-center gap-2 text-sm font-medium text-foreground">
        <HardDrive className="h-4 w-4 text-primary" />
        {t("Pricing & storage")}
      </h3>

      <div className="rounded-lg border border-border bg-muted/30 p-3 text-sm">
        <div className="flex flex-wrap gap-x-6 gap-y-1">
          <span>
            {t("Employees")}: <b className="tabular-nums">{s.employees_used}</b> /{" "}
            {s.employee_limit ?? t("unlimited")}
          </span>
          <span>
            {t("Storage")}: <b className="tabular-nums">{formatBytes(s.storage.used_bytes)}</b> /{" "}
            {formatGB(s.storage.allowance_gb)}
          </span>
          <span>
            {t("Price")}:{" "}
            {s.price_cents != null
              ? `${formatMoney(s.price_cents, s.currency)} ${s.subscription?.billing_interval === "year" ? t("/year") : t("/month")}`
              : "—"}
          </span>
        </div>
      </div>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        <div className="space-y-1.5">
          <Label className="text-xs" htmlFor="cp-country">
            {t("Billing country")}
          </Label>
          <select
            id="cp-country"
            className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-sm"
            value={country}
            onChange={(e) => setCountry(e.target.value)}
          >
            <option value="">{t("Not set (USD)")}</option>
            <option value="MX">{t("Mexico (MXN)")}</option>
            <option value="US">{t("United States (USD)")}</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs" htmlFor="cp-interval">
            {t("Billing period")}
          </Label>
          <select
            id="cp-interval"
            className="h-9 w-full rounded-md border border-input bg-transparent px-3 text-sm shadow-sm"
            value={interval}
            onChange={(e) => setBillingInterval(e.target.value as "month" | "year")}
          >
            <option value="month">{t("Monthly")}</option>
            <option value="year">{t("Annual")}</option>
          </select>
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs" htmlFor="cp-comp">
            {t("Complimentary storage (GB)")}
          </Label>
          <Input
            id="cp-comp"
            type="number"
            min={0}
            step="0.5"
            value={comp}
            onChange={(e) => setComp(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs" htmlFor="cp-so">
            {t("Included storage override (GB)")}
          </Label>
          <Input
            id="cp-so"
            type="number"
            min={0}
            step="0.5"
            value={storageOverride}
            placeholder={t("Plan default")}
            onChange={(e) => setStorageOverride(e.target.value)}
          />
        </div>
        <div className="space-y-1.5">
          <Label className="text-xs" htmlFor="cp-po">
            {t("Price override ({currency} per period)", { currency: cur })}
          </Label>
          <Input
            id="cp-po"
            type="number"
            min={0}
            step="0.01"
            value={priceOverride}
            placeholder={t("Plan price")}
            onChange={(e) => setPriceOverride(e.target.value)}
          />
        </div>
        <div className="flex items-end">
          <Button size="sm" disabled={save.isPending} onClick={() => save.mutate()}>
            {save.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {saved ? t("Saved") : t("Save")}
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">
        {t(
          "Overrides are for Custom Enterprise and one-off deals. Mark paid charges the override, or else the plan price in this company's currency and period.",
        )}
      </p>

      <div className="rounded-lg border border-border p-3">
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          {t("Storage add-ons")}
        </p>
        {s.addons.length === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">{t("None.")}</p>
        ) : (
          <ul className="mt-1 divide-y divide-border">
            {s.addons.map((a) => (
              <li
                key={a.id}
                className="flex flex-wrap items-center justify-between gap-2 py-1.5 text-sm"
              >
                <span>
                  +{formatGB(a.gb * a.quantity)}
                  {a.price_cents != null && (
                    <span className="text-muted-foreground">
                      {" "}
                      · {formatMoney(a.price_cents * a.quantity, s.currency)} {t("/month")}
                    </span>
                  )}
                  <span
                    className={`ml-2 rounded-full px-2 py-0.5 text-[11px] font-medium ${a.status === "approved" ? "bg-success/15 text-success" : "bg-warning/20 text-warning-foreground"}`}
                  >
                    {a.status === "approved" ? t("Active") : t("Awaiting approval")}
                  </span>
                </span>
                <span className="flex gap-1">
                  {a.status === "requested" && (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={setStatus.isPending}
                      onClick={() => setStatus.mutate({ id: a.id, status: "approved" })}
                    >
                      {t("Approve")}
                    </Button>
                  )}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={setStatus.isPending}
                    aria-label={a.status === "requested" ? t("Reject") : t("Remove add-on")}
                    onClick={() =>
                      setStatus.mutate({
                        id: a.id,
                        status: a.status === "requested" ? "rejected" : "canceled",
                      })
                    }
                  >
                    <X className="h-4 w-4" />
                  </Button>
                </span>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <select
            className="h-8 rounded-md border border-input bg-transparent px-2 text-sm shadow-sm"
            value={grant}
            onChange={(e) => setGrant(e.target.value)}
            aria-label={t("Add storage")}
          >
            <option value="">{t("Add storage…")}</option>
            {(addonsQ.data ?? []).map((a) => {
              const price = addonPrice(a, s.currency);
              return (
                <option key={a.id} value={a.id}>
                  +{formatGB(a.gb)}
                  {price != null ? ` · ${formatMoney(price, s.currency)}` : ""}
                </option>
              );
            })}
          </select>
          <Button
            size="sm"
            variant="outline"
            disabled={!grant || grantAddon.isPending}
            onClick={() => grantAddon.mutate(grant)}
          >
            <Plus className="mr-1.5 h-3.5 w-3.5" />
            {t("Add")}
          </Button>
        </div>
      </div>

      {err && (
        <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>
      )}
    </div>
  );
}
