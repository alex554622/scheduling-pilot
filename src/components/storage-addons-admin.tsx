import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check, HardDrive, Loader2, X } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useT, localeTag } from "@/lib/i18n";
import { errorMessage } from "@/lib/error-message";
import { formatGB, formatMoney } from "@/lib/pricing";

interface AddonRow {
  id: string;
  code: string;
  gb: number;
  active: boolean;
  sort_order: number;
  storage_addon_prices: { currency: "USD" | "MXN"; amount_cents: number }[] | null;
}

interface RequestRow {
  id: string;
  company_id: string;
  quantity: number;
  requested_at: string;
  companies: { name: string; billing_country: string | null } | null;
  storage_addons: {
    gb: number;
    storage_addon_prices: { currency: string; amount_cents: number }[] | null;
  } | null;
}

function invalidateAll(qc: ReturnType<typeof useQueryClient>) {
  for (const key of [
    "storage-addon-requests",
    "storage-addons-admin",
    "storage-addons",
    "company-plan-summary",
  ]) {
    qc.invalidateQueries({ queryKey: [key] });
  }
}

/**
 * Platform: storage add-on requests waiting for approval, and the add-on
 * catalogue with its USD and MXN monthly prices.
 */
export function StorageAddonsPanel() {
  const t = useT("admin");
  const qc = useQueryClient();
  const [err, setErr] = useState<string | null>(null);

  const requestsQ = useQuery({
    queryKey: ["storage-addon-requests"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("company_storage_addons")
        .select(
          "id, company_id, quantity, requested_at, companies(name, billing_country), storage_addons(gb, storage_addon_prices(currency, amount_cents))",
        )
        .eq("status", "requested")
        .order("requested_at");
      if (error) throw error;
      return (data ?? []) as unknown as RequestRow[];
    },
  });

  const addonsQ = useQuery({
    queryKey: ["storage-addons-admin"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("storage_addons")
        .select("id, code, gb, active, sort_order, storage_addon_prices(currency, amount_cents)")
        .order("sort_order");
      if (error) throw error;
      return (data ?? []) as unknown as AddonRow[];
    },
  });

  const decide = useMutation({
    mutationFn: async (v: { id: string; status: "approved" | "rejected" }) => {
      const { error } = await supabase.rpc("set_storage_addon_status", {
        _id: v.id,
        _status: v.status,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      invalidateAll(qc);
      setErr(null);
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  const requests = requestsQ.data ?? [];

  return (
    <div className="rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex items-start gap-3 border-b border-border px-5 py-4">
        <div className="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary-soft text-primary">
          <HardDrive className="h-4 w-4" />
        </div>
        <div>
          <h2 className="text-sm font-semibold text-foreground">{t("Storage add-ons")}</h2>
          <p className="text-xs text-muted-foreground">
            {t(
              "Companies ask for more storage from their Subscription & Storage page. Approved add-ons count toward their allowance and should go on their next invoice.",
            )}
          </p>
        </div>
      </div>

      <div className="space-y-6 p-5">
        <div>
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("Waiting for approval")}
          </h3>
          {requestsQ.isLoading ? (
            <p className="py-3 text-sm text-muted-foreground">{t("Loading…")}</p>
          ) : requests.length === 0 ? (
            <p className="py-3 text-sm text-muted-foreground">{t("No requests.")}</p>
          ) : (
            <ul className="mt-2 divide-y divide-border">
              {requests.map((r) => {
                const cur =
                  (r.companies?.billing_country ?? "").toUpperCase() === "MX" ? "MXN" : "USD";
                const price = r.storage_addons?.storage_addon_prices?.find(
                  (p) => p.currency === cur,
                )?.amount_cents;
                return (
                  <li
                    key={r.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-2 text-sm"
                  >
                    <div className="min-w-0">
                      <Link
                        to="/companies"
                        search={{ company: r.company_id }}
                        className="font-medium text-foreground hover:underline"
                      >
                        {r.companies?.name ?? r.company_id}
                      </Link>
                      <p className="text-xs text-muted-foreground">
                        +{formatGB(Number(r.storage_addons?.gb ?? 0) * r.quantity)}
                        {price != null &&
                          ` · ${formatMoney(price * r.quantity, cur)} ${t("/month")}`}
                        {" · "}
                        {new Date(r.requested_at).toLocaleDateString(localeTag())}
                      </p>
                    </div>
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        disabled={decide.isPending}
                        onClick={() => decide.mutate({ id: r.id, status: "approved" })}
                      >
                        <Check className="mr-1.5 h-3.5 w-3.5" />
                        {t("Approve")}
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        disabled={decide.isPending}
                        onClick={() => decide.mutate({ id: r.id, status: "rejected" })}
                      >
                        <X className="mr-1.5 h-3.5 w-3.5" />
                        {t("Reject")}
                      </Button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div>
          <h3 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
            {t("Add-on prices (per month, before tax)")}
          </h3>
          <div className="mt-2 overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-muted-foreground">
                  <th className="py-1 pr-3 font-medium">{t("Storage")}</th>
                  <th className="py-1 pr-3 font-medium">USD</th>
                  <th className="py-1 pr-3 font-medium">MXN</th>
                  <th className="py-1 pr-3 font-medium">{t("On sale")}</th>
                  <th />
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {(addonsQ.data ?? []).map((a) => (
                  <AddonPriceRow key={a.id} addon={a} onError={setErr} />
                ))}
              </tbody>
            </table>
          </div>
        </div>
        {err && (
          <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">{err}</p>
        )}
      </div>
    </div>
  );
}

function AddonPriceRow({
  addon,
  onError,
}: {
  addon: AddonRow;
  onError: (e: string | null) => void;
}) {
  const t = useT("admin");
  const qc = useQueryClient();
  const cents = (c: "USD" | "MXN") =>
    addon.storage_addon_prices?.find((p) => p.currency === c)?.amount_cents;
  const [usd, setUsd] = useState("");
  const [mxn, setMxn] = useState("");
  const [active, setActive] = useState(addon.active);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    const u = cents("USD");
    const m = cents("MXN");
    setUsd(u == null ? "" : String(u / 100));
    setMxn(m == null ? "" : String(m / 100));
    setActive(addon.active);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addon]);

  const save = useMutation({
    mutationFn: async () => {
      const rows = (
        [
          ["USD", usd],
          ["MXN", mxn],
        ] as const
      )
        .filter(([, v]) => v.trim() !== "" && Number.isFinite(Number(v)))
        .map(([currency, v]) => ({
          addon_id: addon.id,
          currency,
          amount_cents: Math.max(0, Math.round(Number(v) * 100)),
          updated_at: new Date().toISOString(),
        }));
      if (rows.length) {
        const { error } = await supabase
          .from("storage_addon_prices")
          .upsert(rows, { onConflict: "addon_id,currency" });
        if (error) throw error;
      }
      if (active !== addon.active) {
        const { error } = await supabase
          .from("storage_addons")
          .update({ active })
          .eq("id", addon.id);
        if (error) throw error;
      }
    },
    onSuccess: () => {
      invalidateAll(qc);
      onError(null);
      setSaved(true);
      setTimeout(() => setSaved(false), 1500);
    },
    onError: (e: unknown) => onError(errorMessage(e)),
  });

  return (
    <tr>
      <td className="py-2 pr-3 font-medium text-foreground">+{formatGB(Number(addon.gb))}</td>
      <td className="py-2 pr-3">
        <Input
          className="h-8 w-24"
          type="number"
          min={0}
          step="0.01"
          value={usd}
          onChange={(e) => setUsd(e.target.value)}
        />
      </td>
      <td className="py-2 pr-3">
        <Input
          className="h-8 w-24"
          type="number"
          min={0}
          step="0.01"
          value={mxn}
          onChange={(e) => setMxn(e.target.value)}
        />
      </td>
      <td className="py-2 pr-3">
        <input
          type="checkbox"
          className="h-4 w-4"
          checked={active}
          onChange={(e) => setActive(e.target.checked)}
          aria-label={t("On sale")}
        />
      </td>
      <td className="py-2 text-right">
        <Button size="sm" variant="outline" disabled={save.isPending} onClick={() => save.mutate()}>
          {save.isPending && <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />}
          {saved ? t("Saved") : t("Save")}
        </Button>
      </td>
    </tr>
  );
}
