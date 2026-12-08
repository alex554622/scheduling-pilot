import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { localeTag } from "@/lib/i18n";

/**
 * Plans, prices and storage add-ons, as sold.
 *
 * Money is integer cents in a named currency, never a float. A company pays in
 * the currency of its billing country (MX → MXN, anything else → USD); the
 * public page guesses from the visitor's browser and lets them switch. Prices
 * exclude taxes such as IVA, which the invoice adds.
 */

export type Currency = "USD" | "MXN";
export type BillingInterval = "month" | "year";

export const CURRENCIES: Currency[] = ["USD", "MXN"];

export function currencyForCountry(country: string | null | undefined): Currency {
  return (country ?? "").toUpperCase() === "MX" ? "MXN" : "USD";
}

/** "$9.99", "$1,190": whole amounts drop the cents. */
export function formatAmount(cents: number): string {
  const whole = cents % 100 === 0;
  return `$${(cents / 100).toLocaleString(localeTag(), {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: 2,
  })}`;
}

/** "$9.99 USD", "$119 MXN". The code is always shown: both currencies use "$". */
export function formatMoney(cents: number, currency: Currency | string): string {
  return `${formatAmount(cents)} ${currency}`;
}

/** Decimal GB (1 GB = 1,000,000,000 bytes), as storage is sold. */
export const BYTES_PER_GB = 1_000_000_000;

export function formatGB(gb: number): string {
  return `${gb.toLocaleString(localeTag(), { maximumFractionDigits: 2 })} GB`;
}

/** Bytes in the unit that reads best: MB under a gigabyte, GB above. */
export function formatBytes(bytes: number): string {
  if (bytes < 1_000_000)
    return `${(bytes / 1000).toLocaleString(localeTag(), { maximumFractionDigits: 0 })} KB`;
  if (bytes < BYTES_PER_GB)
    return `${(bytes / 1_000_000).toLocaleString(localeTag(), { maximumFractionDigits: 1 })} MB`;
  return `${(bytes / BYTES_PER_GB).toLocaleString(localeTag(), { maximumFractionDigits: 2 })} GB`;
}

/** A first guess for a visitor with no company yet: Mexico by locale or time zone. */
export function guessCurrency(): Currency {
  if (typeof window === "undefined") return "USD";
  try {
    const langs = navigator.languages?.length ? navigator.languages : [navigator.language];
    if (langs.some((l) => /-MX$/i.test(l))) return "MXN";
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone ?? "";
    if (
      /^America\/(Mexico_City|Cancun|Merida|Monterrey|Matamoros|Chihuahua|Ciudad_Juarez|Ojinaga|Mazatlan|Bahia_Banderas|Hermosillo|Tijuana)$/.test(
        tz,
      )
    ) {
      return "MXN";
    }
  } catch {
    /* fall through */
  }
  return "USD";
}

export interface PlanPrice {
  currency: Currency;
  billing_interval: BillingInterval;
  amount_cents: number;
}

export interface SalePlan {
  id: string;
  code: string | null;
  name: string;
  description: string;
  featured: boolean;
  sort_order: number;
  max_employees: number | null;
  storage_gb: number | null;
  is_custom: boolean;
  capabilities: unknown;
  features: unknown;
  prices: PlanPrice[];
}

export interface StorageAddon {
  id: string;
  code: string;
  gb: number;
  prices: { currency: Currency; amount_cents: number }[];
}

export function priceFor(
  prices: PlanPrice[],
  currency: Currency,
  interval: BillingInterval,
): number | null {
  return (
    prices.find((p) => p.currency === currency && p.billing_interval === interval)?.amount_cents ??
    null
  );
}

export function addonPrice(addon: StorageAddon, currency: Currency): number | null {
  return addon.prices.find((p) => p.currency === currency)?.amount_cents ?? null;
}

/** What twelve months would cost minus what the year costs. */
export function annualSavingsCents(prices: PlanPrice[], currency: Currency): number | null {
  const m = priceFor(prices, currency, "month");
  const y = priceFor(prices, currency, "year");
  return m == null || y == null ? null : m * 12 - y;
}

/** Plans on sale (active, not legacy), with their prices. Readable signed out. */
export async function fetchSalePlans(): Promise<SalePlan[]> {
  const { data, error } = await supabase
    .from("pricing_plans")
    .select(
      "id, code, name, description, featured, sort_order, max_employees, storage_gb, is_custom, is_legacy, capabilities, features, plan_prices(currency, billing_interval, amount_cents)",
    )
    .eq("active", true)
    .eq("is_legacy", false)
    .order("sort_order");
  if (error) throw error;
  return (data ?? []).map((p) => {
    const row = p as unknown as SalePlan & { plan_prices: PlanPrice[] | null };
    return {
      ...row,
      storage_gb: row.storage_gb == null ? null : Number(row.storage_gb),
      prices: row.plan_prices ?? [],
    };
  });
}

export async function fetchStorageAddons(): Promise<StorageAddon[]> {
  const { data, error } = await supabase
    .from("storage_addons")
    .select("id, code, gb, sort_order, storage_addon_prices(currency, amount_cents)")
    .eq("active", true)
    .order("sort_order");
  if (error) throw error;
  return (data ?? []).map((a) => {
    const row = a as unknown as {
      id: string;
      code: string;
      gb: number;
      storage_addon_prices: StorageAddon["prices"] | null;
    };
    return {
      id: row.id,
      code: row.code,
      gb: Number(row.gb),
      prices: row.storage_addon_prices ?? [],
    };
  });
}

export function useSalePlans() {
  return useQuery({ queryKey: ["sale-plans"], queryFn: fetchSalePlans, staleTime: 5 * 60_000 });
}

export function useStorageAddons() {
  return useQuery({
    queryKey: ["storage-addons"],
    queryFn: fetchStorageAddons,
    staleTime: 5 * 60_000,
  });
}

/** The shape `company_plan_summary` returns. */
export interface CompanyPlanSummary {
  company_id: string;
  company_name: string;
  billing_country: string | null;
  currency: Currency;
  plan: {
    id: string;
    code: string | null;
    name: string;
    is_legacy: boolean;
    is_custom: boolean;
    max_employees: number | null;
    storage_gb: number | null;
  } | null;
  subscription: {
    status: string;
    billing_interval: BillingInterval;
    current_period_end: string | null;
    seats_limit: number | null;
    complimentary_storage_gb: number;
    storage_gb_override: number | null;
    price_override_cents: number | null;
    storage_enforced?: boolean;
  } | null;
  price_cents: number | null;
  monthly_price_cents: number | null;
  legacy_price_usd_cents: number | null;
  employees_used: number;
  employee_limit: number | null;
  storage: {
    included_gb: number;
    addon_gb: number;
    complimentary_gb: number;
    allowance_gb: number;
    used_bytes: number;
    reserved_bytes?: number;
    enforced?: boolean;
    measured_at?: string | null;
    by_bucket: { bucket: string; bytes: number; files: number }[];
  };
  addons: {
    id: string;
    code: string;
    gb: number;
    quantity: number;
    status: "requested" | "approved";
    requested_at: string;
    decided_at: string | null;
    note: string;
    price_cents: number | null;
  }[];
}

export function useCompanyPlanSummary(companyId: string | null | undefined) {
  return useQuery({
    queryKey: ["company-plan-summary", companyId],
    enabled: !!companyId,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("company_plan_summary", { _company: companyId! });
      if (error) throw error;
      const s = data as unknown as CompanyPlanSummary;
      // numeric columns arrive as numbers or strings depending on size; make them numbers.
      const st = s.storage;
      s.storage = {
        ...st,
        included_gb: Number(st.included_gb),
        addon_gb: Number(st.addon_gb),
        complimentary_gb: Number(st.complimentary_gb),
        allowance_gb: Number(st.allowance_gb),
        used_bytes: Number(st.used_bytes),
        reserved_bytes: Number(st.reserved_bytes ?? 0),
      };
      s.addons = s.addons.map((a) => ({ ...a, gb: Number(a.gb) }));
      return s;
    },
  });
}
