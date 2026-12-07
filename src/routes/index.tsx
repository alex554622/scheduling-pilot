import { createFileRoute, Link, redirect } from "@tanstack/react-router";
import {
  Calendar, CheckCircle2, Banknote, CreditCard, Sparkles, Clock, ScanFace,
  FileText, MessageSquare, CalendarOff, KeyRound,
} from "lucide-react";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { planBullets, seatLine } from "@/lib/capabilities";
import { APP_NAME } from "@/components/brand";
import { SUPPORT_EMAIL } from "@/lib/contact";
import { DashboardPreview, Decorations } from "@/components/showcase";
import { MarketingHeader } from "@/components/marketing-header";
import { MarketingFooter } from "@/components/marketing-footer";
import { seo, SITE_URL } from "@/lib/seo";
import { isNativeApp } from "@/lib/native/platform";

const HOME_TITLE = "Scheduling Pilot | Employee Scheduling & Workforce Management Software";
const HOME_DESCRIPTION =
  "Scheduling Pilot helps businesses schedule their team, track time from the phone or a face-recognition time clock, run timecards, and handle time off and shift trades in one easy app.";

// Structured data. Deliberately limited to facts that are true and verifiable
// from the site itself — no ratings, review counts, customer numbers or prices,
// all of which would be fabricated and are exactly what Google penalises.
const SOFTWARE_SCHEMA = {
  "@context": "https://schema.org",
  "@type": "SoftwareApplication",
  name: APP_NAME,
  applicationCategory: "BusinessApplication",
  operatingSystem: "Web, Android, iOS",
  url: `${SITE_URL}/`,
  description: HOME_DESCRIPTION,
  featureList: [
    "Employee scheduling",
    "Shift templates",
    "Employee time clock",
    "Shared clock-in with face recognition or PIN",
    "Dedicated time clock device with face recognition and PIN",
    "Bi-weekly timecards with overtime, holidays and pay codes",
    "Time-off management",
    "Shift trading",
    "Department messages and announcements",
    "Workforce reporting",
  ],
};

const ORGANIZATION_SCHEMA = {
  "@context": "https://schema.org",
  "@type": "Organization",
  name: APP_NAME,
  url: `${SITE_URL}/`,
  logo: `${SITE_URL}/scheduling-pilot-logo.png`,
};

export const Route = createFileRoute("/")({
  // The Android/iOS apps open on the app itself, not on the marketing page: a
  // signed-in person lands on their dashboard, anyone else on sign-in (the
  // dashboard sends them there). Never true on the server or the website.
  beforeLoad: () => {
    if (isNativeApp()) throw redirect({ to: "/dashboard", replace: true });
  },
  head: () => ({
    ...seo({ title: HOME_TITLE, description: HOME_DESCRIPTION, path: "/" }),
    // Rendered, not executed: TanStack treats any script whose type is neither
    // text/javascript nor module as inert data, which is what JSON-LD needs.
    scripts: [
      { type: "application/ld+json", children: JSON.stringify(SOFTWARE_SCHEMA) },
      { type: "application/ld+json", children: JSON.stringify(ORGANIZATION_SCHEMA) },
    ],
  }),
  component: Landing,
});

const HERO_POINTS = [
  { icon: Calendar, title: "Schedule", desc: "Build the week in minutes." },
  { icon: Clock, title: "Clock in", desc: "Phone, face or PIN." },
  { icon: FileText, title: "Timecards", desc: "Hours and overtime, done for you." },
];

// What the app does today. Keep this in step with the product: when a feature
// is removed, take it off this list too.
const FEATURES = [
  { icon: Calendar, title: "Schedule", desc: "One weekly grid with shift templates." },
  { icon: Clock, title: "Time clock", desc: "Clock in and out from the phone." },
  { icon: ScanFace, title: "Shared clock-in", desc: "One tablet for the team. Face or PIN." },
  { icon: FileText, title: "Timecards", desc: "Overtime, holidays and pay codes." },
  { icon: CalendarOff, title: "Time off and trades", desc: "Request, swap and approve in a tap." },
  { icon: MessageSquare, title: "Messages", desc: "Announcements and department boards." },
];

const CLOCK_POINTS = [
  "Face recognition and PIN",
  "Made for Scheduling Pilot only",
  "Punches go straight to the timecard",
];

interface Plan {
  id: string;
  name: string;
  price_cents: number;
  features: string[];
  capabilities: unknown;
  max_employees: number | null;
  featured: boolean;
  sort_order: number;
}

function Landing() {
  const [paymentsEnabled, setPaymentsEnabled] = useState(false);
  // Falls back to 30 for a visitor who can't read app_settings, so the card
  // never advertises a trial length of zero by accident.
  const [trialDays, setTrialDays] = useState(30);
  const [plans, setPlans] = useState<Plan[]>([]);

  const loadPlans = () => {
    supabase.from("pricing_plans")
      .select("id, name, price_cents, features, featured, sort_order, capabilities, max_employees")
      // A public page shows only what a super admin has made visible. Plans are
      // created and edited in Platform → Subscription plans, never here.
      .eq("active", true)
      .order("sort_order", { ascending: true })
      .then(({ data }) => {
        if (data) setPlans(data as unknown as Plan[]);
      });
  };

  useEffect(() => {
    let active = true;
    supabase.from("app_settings").select("key, value").in("key", ["payments_enabled", "trial_days"]).then(({ data }) => {
      if (!active || !data) return;
      const byKey = new Map(data.map((r) => [r.key, r.value]));
      setPaymentsEnabled(byKey.get("payments_enabled") === true);
      const days = Number(byKey.get("trial_days"));
      if (Number.isFinite(days)) setTrialDays(days);
    });
    loadPlans();
    // No live subscription here: this is the public landing page, and a
    // realtime channel per visitor ties up a websocket and database work for
    // every person who merely opens the site. The setting is read on each visit.
    return () => { active = false; };
  }, []);


  return (
    <div className="min-h-screen bg-background">
      <MarketingHeader />

      <main>
      <section className="relative isolate overflow-hidden">
        <Decorations />
        <div className="relative z-10 mx-auto grid max-w-7xl items-center gap-14 px-6 pb-16 pt-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:gap-16">
          <div className="min-w-0">
            <h1 className="text-balance text-5xl font-semibold leading-[1.1] tracking-tight text-foreground sm:text-6xl">
              Employee scheduling
              <br />
              made <span className="text-primary">simple</span>
            </h1>
            <p className="mt-6 max-w-md text-pretty text-lg leading-relaxed text-muted-foreground">
              Schedule your team and track their hours in one easy app.
            </p>

            <div className="mt-8 flex flex-wrap gap-3">
              <Link
                to="/login"
                search={{ mode: "signup", kind: "create" }}
                className="inline-flex items-center gap-2 rounded-lg bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90"
              >
                <Sparkles className="h-4 w-4" />
                Start free
              </Link>
              <a
                href="#features"
                className="inline-flex items-center rounded-lg border border-border bg-card px-5 py-2.5 text-sm font-medium text-foreground hover:bg-accent"
              >
                See features
              </a>
            </div>

            <ul className="mt-10 space-y-5">
              {HERO_POINTS.map((point) => (
                <li key={point.title} className="flex items-center gap-4">
                  <span className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-primary/20 bg-primary-soft/60">
                    <point.icon className="h-5 w-5 text-primary" />
                  </span>
                  <p className="text-foreground">
                    <span className="font-semibold">{point.title}</span>
                    <span className="text-muted-foreground"> — {point.desc}</span>
                  </p>
                </li>
              ))}
            </ul>

          </div>

          <DashboardPreview />
        </div>

        <p className="relative z-10 pb-16 text-center text-lg font-semibold text-muted-foreground">
          Powered by Valladolid NovaTech
        </p>
      </section>

      <section id="features" className="mx-auto max-w-6xl px-6 py-20">
        <div className="text-center">
          <h2 className="text-3xl font-semibold text-foreground">Everything in one place</h2>
        </div>
        <div className="mt-10 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-xl border border-border bg-card p-5 shadow-[var(--shadow-card)]">
              <div className="grid h-10 w-10 place-items-center rounded-lg bg-primary-soft text-primary">
                <f.icon className="h-5 w-5" />
              </div>
              <h3 className="mt-4 font-semibold text-foreground">{f.title}</h3>
              <p className="mt-1 text-sm text-muted-foreground">{f.desc}</p>
            </div>
          ))}
        </div>
      </section>

      <section id="time-clock-device" className="border-t border-border">
        <div className="mx-auto grid max-w-5xl items-center gap-10 px-6 py-20 md:grid-cols-2">
          <div>
            <p className="text-sm font-semibold uppercase tracking-wide text-primary">Time clock device</p>
            <h2 className="mt-2 text-3xl font-semibold text-foreground">Our own wall clock</h2>
            <p className="mt-3 text-muted-foreground">
              We can provide a physical time clock built only for {APP_NAME}. Your team clocks in by face or PIN.
            </p>
            <ul className="mt-6 space-y-2 text-foreground">
              {CLOCK_POINTS.map((point) => (
                <li key={point} className="flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-success" />
                  {point}
                </li>
              ))}
            </ul>
            <a
              href={`mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent("Time clock device")}`}
              className="mt-8 inline-flex items-center rounded-lg border border-border bg-card px-5 py-2.5 text-sm font-medium text-foreground hover:bg-accent"
            >
              Ask about the clock
            </a>
          </div>

          {/* A drawing of the device, not a photo, so it never shows hardware
              that doesn't exist. */}
          <div className="mx-auto w-full max-w-xs rounded-3xl border-8 border-foreground/80 bg-card p-6 text-center shadow-[var(--shadow-elev)]">
            <p className="text-3xl font-semibold tabular-nums text-foreground">8:00 AM</p>
            <div className="mx-auto mt-6 grid h-28 w-28 place-items-center rounded-full border-4 border-primary/40 bg-primary-soft">
              <ScanFace className="h-14 w-14 text-primary" />
            </div>
            <p className="mt-4 text-sm text-muted-foreground">Look at the camera</p>
            <div className="mt-4 flex items-center justify-center gap-2 text-sm text-primary">
              <KeyRound className="h-4 w-4" /> or enter your PIN
            </div>
          </div>
        </div>
      </section>

      <section id="pricing" className="border-t border-border bg-secondary/40">
        <div className="mx-auto max-w-6xl px-6 py-20">
          <div className="text-center">
            <h2 className="text-3xl font-semibold text-foreground">Simple pricing</h2>
            <p className="mt-2 text-muted-foreground">Pay as your team grows.</p>
            <div className="mt-4 inline-flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1 text-xs text-muted-foreground">
              {paymentsEnabled ? (
                <><CreditCard className="h-3.5 w-3.5 text-primary" /> Card payments enabled</>
              ) : (
                <><Banknote className="h-3.5 w-3.5 text-primary" /> Currently cash / invoice billing — card payments coming soon</>
              )}
            </div>
          </div>
          {/* Plans are created and edited in Platform → Subscription plans,
              where capabilities and seat caps live. This page only shows them. */}
          <div className="mt-8 grid gap-4 md:grid-cols-3">
            {plans.map((p) => (
              <div
                key={p.id}
                className={`relative rounded-xl border bg-card p-6 ${p.featured ? "border-primary shadow-[var(--shadow-elev)]" : "border-border shadow-[var(--shadow-card)]"}`}
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-lg font-semibold text-foreground">{p.name}</h3>
                  {p.featured && <span className="rounded-full bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground">Popular</span>}
                </div>
                <div className="mt-3 flex items-baseline gap-1">
                  <span className="text-4xl font-semibold text-foreground">${(p.price_cents / 100).toFixed(0)}</span>
                  <span className="text-sm text-muted-foreground">/month</span>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{seatLine(p.max_employees)}</p>
                <ul className="mt-5 space-y-2 text-sm text-foreground">
                  {planBullets(p.capabilities, p.features).map((feat) => (
                    <li key={feat} className="flex items-start gap-2">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 text-success" />
                      {feat}
                    </li>
                  ))}
                </ul>
                {/* Every plan starts on the same free trial, so this is the real
                    call to action — the payment button below stays secondary
                    until Stripe is wired up. */}
                {trialDays > 0 && (
                  <Link
                    to="/login"
                    search={{ mode: "signup", kind: "create" }}
                    className={`mt-6 inline-flex w-full items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-medium ${p.featured ? "bg-primary text-primary-foreground hover:opacity-90" : "border border-primary/40 bg-primary-soft text-primary hover:bg-primary-soft/70"}`}
                  >
                    <Sparkles className="h-4 w-4" />
                    Try free for {trialDays} days
                  </Link>
                )}
                {paymentsEnabled ? (
                  <button
                    type="button"
                    onClick={() => {
                      // Stripe Checkout entry point — only reachable when Super Admin
                      // has enabled card payments. Until Stripe is wired up, route to login.
                      window.location.href = "/login";
                    }}
                    className="mt-2 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-border bg-card px-4 py-2 text-sm font-medium text-foreground hover:bg-accent"
                  >
                    <CreditCard className="h-4 w-4" /> Subscribe with card
                  </button>
                ) : (
                  <p className="mt-2 flex items-center justify-center gap-1.5 text-xs text-muted-foreground">
                    <Banknote className="h-3.5 w-3.5" /> Then cash or invoice billing
                  </p>
                )}
              </div>
            ))}
          </div>
        </div>
      </section>

      </main>

      <MarketingFooter />
    </div>
  );
}
