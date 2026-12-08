import { useEffect, useState } from "react";
import { Link } from "@tanstack/react-router";
import {
  Banknote,
  CheckCircle2,
  CreditCard,
  HardDrive,
  Mail,
  Minus,
  Sparkles,
  Users,
} from "lucide-react";
import { useT } from "@/lib/i18n";
import { CAPABILITY_LABELS, normalizeCapabilities } from "@/lib/capabilities";
import { SUPPORT_EMAIL } from "@/lib/contact";
import {
  addonPrice,
  annualSavingsCents,
  formatAmount,
  formatGB,
  formatMoney,
  guessCurrency,
  priceFor,
  useSalePlans,
  useStorageAddons,
  type BillingInterval,
  type Currency,
} from "@/lib/pricing";

/**
 * The public pricing section: the plans on sale, a monthly / annual switch,
 * USD or MXN, and the storage add-ons. Plans and prices are edited on the
 * Platform page; this only shows them.
 */
export function PricingSection({
  trialDays,
  paymentsEnabled,
}: {
  trialDays: number;
  paymentsEnabled: boolean;
}) {
  const t = useT();
  const plansQ = useSalePlans();
  const addonsQ = useStorageAddons();
  const [interval, setBillingInterval] = useState<BillingInterval>("month");
  // USD on the server, then the visitor's best guess once in the browser.
  const [currency, setCurrency] = useState<Currency>("USD");
  useEffect(() => setCurrency(guessCurrency()), []);

  const plans = plansQ.data ?? [];
  const addons = addonsQ.data ?? [];

  return (
    <section id="pricing" className="border-t border-border bg-secondary/40">
      <div className="mx-auto max-w-7xl px-6 py-20">
        <div className="text-center">
          <h2 className="text-3xl font-semibold text-foreground">{t("Simple pricing")}</h2>
          <p className="mt-2 text-muted-foreground">
            {t("Pick a plan by team size and the features you need.")}
          </p>

          <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
            <Segmented
              label={t("Billing period")}
              value={interval}
              onChange={setBillingInterval}
              options={[
                { value: "month", label: t("Monthly") },
                { value: "year", label: t("Annual · 2 months free") },
              ]}
            />
            <Segmented
              label={t("Currency")}
              value={currency}
              onChange={setCurrency}
              options={[
                { value: "USD", label: "USD" },
                { value: "MXN", label: "MXN" },
              ]}
            />
          </div>

          <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground">
            {paymentsEnabled ? (
              <>
                <CreditCard className="h-3.5 w-3.5 text-primary" /> {t("Card payments enabled")}
              </>
            ) : (
              <>
                <Banknote className="h-3.5 w-3.5 text-primary" />{" "}
                {t("Billed by invoice: bank transfer or cash")}
              </>
            )}
          </div>
        </div>

        <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {plans.map((p) => {
            const price = priceFor(p.prices, currency, interval);
            const savings = interval === "year" ? annualSavingsCents(p.prices, currency) : null;
            return (
              <div
                key={p.id}
                className={`relative flex flex-col rounded-xl border bg-card p-5 ${p.featured ? "border-primary shadow-[var(--shadow-elev)]" : "border-border shadow-[var(--shadow-card)]"}`}
              >
                {p.featured && (
                  <span className="absolute -top-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-primary px-2.5 py-0.5 text-[11px] font-medium text-primary-foreground">
                    {t("Recommended")}
                  </span>
                )}
                <h3 className="text-lg font-semibold text-foreground">{t(p.name)}</h3>
                {p.description && (
                  <p className="mt-1 text-sm text-muted-foreground">{t(p.description)}</p>
                )}

                <div className="mt-4 min-h-[4.5rem]">
                  {p.is_custom || price == null ? (
                    <p className="text-2xl font-semibold text-foreground">{t("Custom")}</p>
                  ) : (
                    <>
                      <p className="flex flex-wrap items-baseline gap-x-1">
                        <span className="text-3xl font-semibold tabular-nums text-foreground">
                          {formatAmount(price)}
                        </span>
                        <span className="text-sm text-muted-foreground">
                          {currency} {interval === "year" ? t("/year") : t("/month")}
                        </span>
                      </p>
                      {savings != null && savings > 0 && (
                        <p className="mt-1 text-xs font-medium text-success">
                          {t("You save {amount}", { amount: formatMoney(savings, currency) })}
                        </p>
                      )}
                    </>
                  )}
                </div>

                <ul className="mt-3 space-y-2 text-sm text-foreground">
                  <li className="flex items-center gap-2">
                    <Users className="h-4 w-4 shrink-0 text-primary" />
                    {p.max_employees == null
                      ? t("Employees to fit")
                      : t("Up to {n} employees", { n: p.max_employees })}
                  </li>
                  <li className="flex items-center gap-2">
                    <HardDrive className="h-4 w-4 shrink-0 text-primary" />
                    {p.storage_gb == null
                      ? t("Storage to fit")
                      : t("{gb} storage", { gb: formatGB(p.storage_gb) })}
                  </li>
                  <FeatureBullets capabilities={p.capabilities} />
                </ul>

                <div className="mt-auto pt-6">
                  {p.is_custom ? (
                    <a
                      href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Custom Enterprise")}`}
                      className="inline-flex w-full items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-accent"
                    >
                      <Mail className="h-4 w-4" /> {t("Contact us")}
                    </a>
                  ) : (
                    <Link
                      to="/login"
                      search={{ mode: "signup", kind: "create" }}
                      className={`inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium ${p.featured ? "bg-primary text-primary-foreground hover:opacity-90" : "border border-primary/40 bg-primary-soft text-primary hover:bg-primary-soft/70"}`}
                    >
                      <Sparkles className="h-4 w-4" />
                      {trialDays > 0
                        ? t("Try free for {n} days", { n: trialDays })
                        : t("Get started")}
                    </Link>
                  )}
                </div>
              </div>
            );
          })}
        </div>

        <p className="mt-4 text-center text-xs text-muted-foreground">
          {t("Prices are before taxes, such as IVA in Mexico, which are added to the invoice.")}
        </p>

        {plans.length > 0 && (
          <div className="mt-10 overflow-x-auto rounded-xl border border-border bg-card p-6 shadow-[var(--shadow-card)]">
            <h3 className="font-semibold text-foreground">{t("Compare features")}</h3>
            <table className="mt-4 w-full min-w-[560px] text-sm">
              <thead>
                <tr className="border-b border-border text-left">
                  <th className="py-2 pr-3 font-medium text-muted-foreground">{t("Feature")}</th>
                  {plans.map((p) => (
                    <th key={p.id} className="px-2 py-2 text-center font-medium text-foreground">
                      {p.name}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {CAPABILITY_LABELS.map((c) => (
                  <tr key={c.key}>
                    <td className="py-2 pr-3 text-foreground">
                      {t(c.label)}
                      <span className="block text-xs text-muted-foreground">{t(c.hint)}</span>
                    </td>
                    {plans.map((p) => (
                      <td key={p.id} className="px-2 py-2 text-center">
                        {normalizeCapabilities(p.capabilities)[c.key] ? (
                          <CheckCircle2
                            className="mx-auto h-4 w-4 text-success"
                            aria-label={t("Included")}
                          />
                        ) : (
                          <Minus
                            className="mx-auto h-4 w-4 text-muted-foreground/50"
                            aria-label={t("Not included")}
                          />
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        <div className="mx-auto mt-6 max-w-xl">
          <div className="rounded-xl border border-border bg-card p-6 shadow-[var(--shadow-card)]">
            <h3 className="font-semibold text-foreground">{t("Need more storage?")}</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {t("Add storage to any plan. Add-ons are billed monthly and can be combined.")}
            </p>
            <table className="mt-4 w-full text-sm">
              <tbody className="divide-y divide-border">
                {addons.map((a) => {
                  const price = addonPrice(a, currency);
                  return (
                    <tr key={a.id}>
                      <td className="py-2 font-medium text-foreground">+{formatGB(a.gb)}</td>
                      <td className="py-2 text-right tabular-nums text-foreground">
                        {price == null ? "—" : `${formatMoney(price, currency)} ${t("/month")}`}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  );
}

function Segmented<V extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: V;
  onChange: (v: V) => void;
  options: { value: V; label: string }[];
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="inline-flex rounded-full border border-border bg-card p-1"
    >
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded-full px-3 py-1 text-sm font-medium transition-colors ${value === o.value ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

/**
 * A card's feature lines: "All features", "All features except …" when only a
 * few are left out, or the short list of what is included.
 */
function FeatureBullets({ capabilities }: { capabilities: unknown }) {
  const t = useT();
  const granted = normalizeCapabilities(capabilities);
  const included = CAPABILITY_LABELS.filter((c) => granted[c.key]);
  const missing = CAPABILITY_LABELS.filter((c) => !granted[c.key]);

  const check = <CheckCircle2 className="h-4 w-4 shrink-0 text-success" />;
  if (missing.length === 0) {
    return (
      <li className="flex items-center gap-2">
        {check}
        {t("All features")}
      </li>
    );
  }
  if (missing.length <= 3) {
    return (
      <>
        <li className="flex items-center gap-2">
          {check}
          {t("All features, except:")}
        </li>
        {missing.map((c) => (
          <li key={c.key} className="flex items-center gap-2 text-muted-foreground">
            <Minus className="h-4 w-4 shrink-0" />
            {t(c.label)}
          </li>
        ))}
      </>
    );
  }
  return (
    <>
      {included.map((c) => (
        <li key={c.key} className="flex items-center gap-2">
          {check}
          {t(c.label)}
        </li>
      ))}
    </>
  );
}
