import {
  createFileRoute,
  Link,
  Outlet,
  useNavigate,
  useRouter,
  useRouterState,
} from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import {
  Calendar,
  LayoutDashboard,
  Users,
  RefreshCw,
  CalendarOff,
  Building2,
  Settings,
  LogOut,
  Menu,
  BarChart3,
  PanelLeftClose,
  PanelLeftOpen,
  Clock,
  FileClock,
  UserCog,
  CalendarCheck,
  ScrollText,
  CreditCard,
  Gauge,
  Lock,
  Gift,
  Tablet,
  MessageSquare,
  Ghost,
  HardDrive,
} from "lucide-react";
import { useAuth, ROLE_LABEL, type AppRole } from "@/lib/auth";
import { CompanySwitcher } from "@/components/company-switcher";
import { useAppRules } from "@/lib/app-rules";
import { useCapabilities, CAPABILITY_LABELS, type CapabilityKey } from "@/lib/capabilities";
import { useTrialStatus, trialCountdown } from "@/lib/trial";
import { NotificationsBell } from "@/components/notifications-bell";
import { NotificationPrompt } from "@/components/notification-prompt";
import { endGhostPerson, isGhostingPerson, useGhostPerson } from "@/lib/ghost-person";
import { Toaster } from "@/components/ui/sonner";
import { useBreakReminder } from "@/lib/break-reminder";
import { StillWorkingCheck } from "@/components/still-working-check";
import { ensureServiceWorker } from "@/lib/notification-prefs";
import { usePushRegistration } from "@/lib/push-subscription";
import { useThemeController } from "@/lib/theme";
import { useLangController, useLocaleTag, useT } from "@/lib/i18n";
import { useMessageAlerts } from "@/lib/message-alerts";
import { setClockAllowed, useClockOverride } from "@/lib/time-format";
import { unlockSound } from "@/lib/notify-sound";
import { ThemeToggle } from "@/components/theme-toggle";
import { BrandLogo, BrandMark } from "@/components/brand";
import { JoinCompanyGate } from "@/components/join-company-gate";
import { ChangePasswordGate, usePasswordChangeRequired } from "@/components/temp-password";
import { noindexSeo } from "@/lib/seo";

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  // The signed-in application must never appear in search results. This is a
  // crawler directive only — access is still enforced by auth and RLS.
  head: () => noindexSeo("Scheduling Pilot"),
  component: AuthLayout,
});

/** `needs` is the plan capability that unlocks the item; omitted means always. */
type NavItem = {
  to: string;
  label: string;
  icon: typeof LayoutDashboard;
  roles: AppRole[];
  needs?: CapabilityKey;
};

const NAV: NavItem[] = [
  {
    to: "/dashboard",
    label: "Dashboard",
    icon: LayoutDashboard,
    roles: ["super_admin", "company_admin", "supervisor", "employee"],
  },
  { to: "/platform", label: "Platform", icon: Gauge, roles: ["super_admin"] },
  { to: "/storage-center", label: "Storage", icon: HardDrive, roles: ["super_admin"] },
  { to: "/companies", label: "Companies", icon: Building2, roles: ["super_admin"] },
  { to: "/accounts", label: "Accounts", icon: UserCog, roles: ["super_admin"] },
  {
    to: "/schedule",
    label: "Schedule",
    icon: Calendar,
    roles: ["company_admin", "supervisor", "employee"],
    needs: "schedule_design",
  },
  { to: "/employees", label: "Employees", icon: Users, roles: ["company_admin"] },
  {
    to: "/availability",
    label: "Availability",
    icon: CalendarCheck,
    roles: ["company_admin", "supervisor", "employee"],
    needs: "availability",
  },
  {
    to: "/timeclock",
    label: "Time clock",
    icon: Clock,
    roles: ["company_admin", "supervisor", "employee"],
    needs: "time_clock",
  },
  {
    to: "/timecards",
    label: "Timecards",
    icon: FileClock,
    roles: ["company_admin", "supervisor", "employee"],
    needs: "timecards",
  },
  {
    to: "/shared-clock-in",
    label: "Shared clock-in",
    icon: Tablet,
    roles: ["company_admin"],
    needs: "shared_clock_in",
  },
  // Not behind a plan capability: telling your own staff something is not a
  // premium feature.
  {
    to: "/messages",
    label: "Messages",
    icon: MessageSquare,
    roles: ["company_admin", "supervisor", "employee"],
  },
  {
    to: "/trades",
    label: "Shift trades",
    icon: RefreshCw,
    roles: ["company_admin", "supervisor", "employee"],
    needs: "shift_trades",
  },
  {
    to: "/time-off",
    label: "Time off",
    icon: CalendarOff,
    roles: ["company_admin", "supervisor", "employee"],
    needs: "time_off",
  },
  {
    to: "/reports",
    label: "Reports",
    icon: BarChart3,
    roles: ["company_admin", "supervisor", "super_admin"],
    needs: "reports",
  },
  {
    to: "/audit-log",
    label: "Audit log",
    icon: ScrollText,
    roles: ["super_admin", "company_admin"],
    needs: "audit_log",
  },
  { to: "/billing", label: "Subscription & Storage", icon: CreditCard, roles: ["super_admin", "company_admin"] },
  {
    to: "/settings",
    label: "Settings",
    icon: Settings,
    roles: ["super_admin", "company_admin", "supervisor", "employee"],
  },
];

const COLLAPSE_KEY = "ps-sidebar-collapsed";

/** Shown in place of a page the company's plan doesn't include. */
/**
 * The loading screen, with a way out. Requests time out now, so this should
 * clear by itself, but if a phone still sits here (a stuck browser lock, a tab
 * woken from sleep), offer a reload rather than a dead end.
 */
/**
 * How far this device's clock is from the server's, in seconds, judged by
 * when the sign-in token was issued. Null when there is nothing to judge by.
 */
function clockSkewSeconds(accessToken: string | undefined): number | null {
  if (!accessToken) return null;
  try {
    const part = accessToken.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const { iat } = JSON.parse(atob(part)) as { iat?: number };
    return typeof iat === "number" ? Date.now() / 1000 - iat : null;
  } catch {
    return null;
  }
}

/**
 * A computer whose clock is hours off sees every sign-in token as expired and
 * renews it on every request, which makes the whole app slow. Nothing in the
 * app can fix the clock, so say so plainly.
 */
function ClockWarning() {
  const t = useT("shell");
  const { session } = useAuth();
  const skew = clockSkewSeconds(session?.access_token);
  // A token can be up to an hour old when this renders, so only a gap no
  // fresh-or-hour-old token explains counts as a wrong clock.
  if (skew === null || (skew > -300 && skew < 3600 + 300)) return null;
  return (
    <div
      data-print-hide
      role="alert"
      className="border-b border-destructive/40 bg-destructive/10 px-4 py-2.5 text-center text-sm text-foreground md:px-8"
    >
      {t(
        "This computer's clock or time zone is wrong, which makes the app slow and can stop it loading. Turn on “Set time automatically” and “Set time zone automatically” in your device's date and time settings, then reload.",
      )}
    </div>
  );
}

function LoadingScreen() {
  const t = useT("shell");
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setSlow(true), 20_000);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="grid min-h-screen place-items-center bg-background text-sm text-muted-foreground">
      <div className="fixed inset-x-0 top-0">
        <ClockWarning />
      </div>
      <div className="flex flex-col items-center gap-3 text-center">
        <span>{t("Loading…")}</span>
        {slow && (
          <>
            <span>{t("This is taking longer than usual.")}</span>
            <button
              onClick={() => window.location.reload()}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
            >
              {t("Reload")}
            </button>
          </>
        )}
      </div>
    </div>
  );
}

function PlanLocked({ capability, isAdmin }: { capability: CapabilityKey; isAdmin: boolean }) {
  const t = useT("shell");
  const label = CAPABILITY_LABELS.find((c) => c.key === capability)?.label ?? "This feature";
  return (
    <div className="mx-auto max-w-lg rounded-2xl border border-border bg-card p-8 text-center shadow-[var(--shadow-card)]">
      <Lock className="mx-auto h-9 w-9 text-muted-foreground" />
      <h2 className="mt-4 text-xl font-semibold text-foreground">
        {t("{label} isn't in your plan", { label: t(label) })}
      </h2>
      <p className="mt-2 text-sm text-muted-foreground">
        {isAdmin
          ? t("Upgrade your subscription to switch it on for your company.")
          : t("Ask a company admin to upgrade your subscription.")}
      </p>
      {isAdmin && (
        <Link
          to="/billing"
          className="mt-6 inline-block rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
        >
          {t("See plans")}
        </Link>
      )}
    </div>
  );
}

/**
 * Why a registration was turned down, on the screen that locks the business
 * out — the notifications bell is behind that screen. Read on its own and
 * allowed to fail, so a database without the column still lets people sign in.
 */
function RejectionReason({ companyId }: { companyId: string }) {
  const q = useQuery({
    queryKey: ["company-review-note", companyId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("companies")
        .select("review_note")
        .eq("id", companyId)
        .maybeSingle();
      if (error) return null;
      return (data as { review_note?: string | null } | null)?.review_note ?? null;
    },
  });
  if (!q.data) return null;
  return (
    <p className="mt-4 rounded-lg bg-muted/40 px-4 py-3 text-left text-sm text-foreground">
      {q.data}
    </p>
  );
}

/** On a blocked company's screen: the person's other companies, to go to instead. */
function OtherCompanies({
  currentId,
  memberships,
  onPick,
}: {
  currentId: string;
  memberships: { companyId: string; name: string; status: string; companyStatus: string }[];
  onPick: (companyId: string) => Promise<void>;
}) {
  const t = useT("shell");
  const others = memberships.filter(
    (m) => m.companyId !== currentId && m.status === "active" && m.companyStatus === "active",
  );
  if (others.length === 0) return null;
  return (
    <div className="mt-6 space-y-2 text-left">
      <p className="text-xs font-medium text-muted-foreground">{t("Your other companies")}</p>
      {others.map((m) => (
        <button
          key={m.companyId}
          onClick={() => void onPick(m.companyId)}
          className="block w-full rounded-md border border-border px-3 py-2 text-left text-sm font-medium text-foreground hover:bg-accent"
        >
          {m.name}
        </button>
      ))}
    </div>
  );
}

function AuthLayout() {
  const {
    user,
    loading,
    loadError,
    refresh,
    primaryRole,
    profile,
    company,
    ghost,
    endGhost,
    signOut,
    memberships,
    switchCompany,
  } = useAuth();
  const [leavingGhost, setLeavingGhost] = useState(false);
  const t = useT("shell");
  const localeTag = useLocaleTag();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false); // mobile drawer
  const [collapsed, setCollapsed] = useState(false); // desktop rail
  const path = useRouterState({ select: (s) => s.location.pathname });
  // Must run before any of the early returns below. Called after them, the hook
  // count changes between renders and React throws "Rendered more hooks than
  // during the previous render", taking down the whole authenticated area.
  const rules = useAppRules();
  const { capabilities } = useCapabilities();
  const { trial } = useTrialStatus();
  // Watches the signed-in person's own break wherever they are in the app, so
  // the two-minute warning reaches them off the time clock page too.
  useBreakReminder();
  // Night mode, while inside the app. Taken off again on the way out.
  useThemeController();
  // <html lang>, so screen readers and the browser's own translate offer agree.
  useLangController();
  // 24-hour time is an admin and supervisor choice (Settings > Time format).
  // Anyone else, and every page outside this layout, reads normal time.
  const canPickClock =
    primaryRole === "company_admin" ||
    primaryRole === "super_admin" ||
    primaryRole === "supervisor";
  useLayoutEffect(() => {
    setClockAllowed(canPickClock);
    return () => setClockAllowed(false);
  }, [canPickClock]);
  const clockChoice = useClockOverride();
  // A pop-up and a chime when someone posts on Messages, on any page.
  useMessageAlerts();
  // Keeps this device on the list the server delivers to, so the notifications
  // above still arrive once the app is shut.
  usePushRegistration();
  // Businesses waiting on a platform admin, for the badge on Companies. The
  // notification that announces one can be read and dismissed anywhere; the
  // badge stays until somebody has actually decided.
  const pendingCompaniesQ = useQuery({
    queryKey: ["pending-companies-count"],
    enabled: primaryRole === "super_admin",
    refetchInterval: 60_000,
    queryFn: async () => {
      const { count, error } = await supabase
        .from("companies")
        .select("id", { count: "exact", head: true })
        .eq("status", "pending");
      if (error) throw error;
      return count ?? 0;
    },
  });
  const pendingCompanies = pendingCompaniesQ.data ?? 0;
  // Fetch the code for every page in this person's menu once the shell is up
  // and the device is idle, one at a time, so a tap on the menu renders at
  // once instead of waiting on a download (each page is its own chunk).
  const router = useRouter();
  useEffect(() => {
    if (!user || !primaryRole) return;
    const paths = NAV.filter((n) => n.roles.includes(primaryRole)).map((n) => n.to);
    let cancelled = false;
    const idle = (cb: () => void) =>
      // Older iOS WebViews have no requestIdleCallback.
      typeof window.requestIdleCallback === "function"
        ? window.requestIdleCallback(cb, { timeout: 2000 })
        : globalThis.setTimeout(cb, 200);
    const warm = (i: number) => {
      if (cancelled || i >= paths.length) return;
      idle(() => {
        if (cancelled) return;
        const route = router.routesByPath[paths[i] as keyof typeof router.routesByPath];
        void Promise.resolve(route ? router.loadRouteChunk(route) : undefined)
          .catch(() => {})
          .finally(() => warm(i + 1));
      });
    };
    warm(0);
    return () => {
      cancelled = true;
    };
  }, [router, user, primaryRole]);
  // Browsers only play sound after someone has touched the page; the first
  // click or key press anywhere in the app is what lets the chime be heard.
  useEffect(() => unlockSound(), []);

  // The worker that shows the notifications. Registered on the way in rather
  // than at the moment one is due, because an installed app has no other way
  // to show one and a worker that is still installing shows nothing.
  useEffect(() => {
    void ensureServiceWorker();
  }, []);

  // Restore collapsed preference once on mount.
  useEffect(() => {
    try {
      const v = localStorage.getItem(COLLAPSE_KEY);
      if (v === "1") setCollapsed(true);
    } catch {
      /* ignore */
    }
  }, []);

  const toggleCollapsed = () => {
    setCollapsed((c) => {
      const next = !c;
      try {
        localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  // Wait for the AuthProvider to finish hydrating before redirecting; otherwise
  // a quick flash sends authenticated users to /login on every reload.
  useEffect(() => {
    if (loading || user) return;
    // A ghost session that ended under us (revoked, expired): back to the
    // platform admin's own account rather than a login screen.
    if (isGhostingPerson()) void endGhostPerson();
    else navigate({ to: "/login" });
  }, [loading, user, navigate]);
  const ghostPerson = useGhostPerson();
  const [leavingGhostPerson, setLeavingGhostPerson] = useState(false);

  // Signed in with a temporary password from an admin: they choose their own
  // before anything else (see components/temp-password.tsx).
  const passwordQ = usePasswordChangeRequired();

  // The server didn't answer when we asked who this is. Keep asking — every
  // 10 seconds and the moment the device is back online — so the account
  // appears by itself once the server is up, with no refresh needed.
  useEffect(() => {
    if (!loadError) return;
    const retry = () => void refresh();
    const timer = window.setInterval(retry, 10_000);
    window.addEventListener("online", retry);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("online", retry);
    };
  }, [loadError, refresh]);

  if (loading || !user || passwordQ.isLoading) return <LoadingScreen />;

  // Before any gate below: they all decide from the profile, and with the
  // server unreachable there is no profile to decide from — only the join-code
  // screen, shown to someone who already has a company.
  if (loadError) {
    return (
      <div className="grid min-h-screen place-items-center bg-secondary/30 px-4">
        <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 text-center shadow-[var(--shadow-card)]">
          <h2 className="text-xl font-semibold text-foreground">{t("Can't reach the server")}</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {t(
              "We couldn't load your account. This usually clears up on its own — we'll keep trying.",
            )}
          </p>
          <div className="mt-6 flex justify-center gap-2">
            <button
              onClick={() => void refresh()}
              className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
            >
              {t("Try again")}
            </button>
            <button
              onClick={async () => {
                await signOut();
                navigate({ to: "/login" });
              }}
              className="rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-accent"
            >
              {t("Sign out")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // Not while ghosting: the platform admin would be choosing the person's password.
  if (passwordQ.data && !ghostPerson) {
    return (
      <ChangePasswordGate
        onSignOut={async () => {
          await signOut();
          navigate({ to: "/login" });
        }}
      />
    );
  }

  // Block company members when their company isn't active. Super admins bypass this gate
  // so they can still reach /companies and approve / unsuspend accounts — and so
  // does a super admin ghosting a company, who may be there to fix exactly that.
  if (
    !ghost &&
    primaryRole &&
    primaryRole !== "super_admin" &&
    company &&
    company.status !== "active"
  ) {
    const isPending = company.status === "pending";
    const isRejected = company.status === "rejected";
    return (
      <div className="grid min-h-screen place-items-center bg-secondary/30 px-4">
        <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 text-center shadow-[var(--shadow-card)]">
          <h2 className="text-xl font-semibold text-foreground">
            {isPending
              ? t("Awaiting approval")
              : isRejected
                ? t("Registration not approved")
                : t("Account {status}", { status: t(company.status.replace("_", " ")) })}
          </h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {isPending
              ? t(
                  "{name} is pending review by a platform administrator. You'll get access as soon as it's approved.",
                  { name: company.name },
                )
              : isRejected
                ? t("{name} was not approved. Contact support if you think this is a mistake.", {
                    name: company.name,
                  })
                : t("{name} is currently {status}. Please contact support to restore access.", {
                    name: company.name,
                    status: t(company.status.replace("_", " ")),
                  })}
          </p>
          {isRejected && <RejectionReason companyId={company.id} />}
          <OtherCompanies
            currentId={company.id}
            memberships={memberships}
            onPick={switchCompany}
          />
          <button
            onClick={async () => {
              await signOut();
              navigate({ to: "/login" });
            }}
            className="mt-6 rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-accent"
          >
            {t("Sign out")}
          </button>
        </div>
      </div>
    );
  }

  // User has asked to join a company but a company admin hasn't approved yet.
  if (!company && profile?.pending_company_id) {
    return (
      <div className="grid min-h-screen place-items-center bg-secondary/30 px-4">
        <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 text-center shadow-[var(--shadow-card)]">
          <h2 className="text-xl font-semibold text-foreground">{t("Awaiting admin approval")}</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {t(
              "Your request to join the company has been sent. A company admin needs to approve you before you can access the workspace.",
            )}
          </p>
          <button
            onClick={async () => {
              await signOut();
              navigate({ to: "/login" });
            }}
            className="mt-6 rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-accent"
          >
            {t("Sign out")}
          </button>
        </div>
      </div>
    );
  }

  // No company and nothing pending — an "employee only" signup, a signup whose
  // join code was rejected, or an account whose profile row was never created.
  // Every nav item needs a company, so offer the join code instead of an empty
  // shell. `profile` is optional on purpose: requiring it hid this screen from
  // exactly the accounts stuck without one.
  if (!company && primaryRole !== "super_admin" && memberships.some((m) => m.status === "suspended")) {
    return (
      <div className="grid min-h-screen place-items-center bg-secondary/30 px-4">
        <div className="w-full max-w-md rounded-2xl border border-border bg-card p-8 text-center shadow-[var(--shadow-card)]">
          <h2 className="text-xl font-semibold text-foreground">{t("Access suspended")}</h2>
          <p className="mt-2 text-sm text-muted-foreground">
            {t("Your access to {names} is suspended. Ask one of its admins to reinstate you.", {
              names: memberships
                .filter((m) => m.status === "suspended")
                .map((m) => m.name)
                .join(", "),
            })}
          </p>
          <button
            onClick={async () => {
              await signOut();
              navigate({ to: "/login" });
            }}
            className="mt-6 rounded-md border border-border px-4 py-2 text-sm font-medium text-foreground hover:bg-accent"
          >
            {t("Sign out")}
          </button>
        </div>
      </div>
    );
  }

  if (!company && !profile?.pending_company_id && primaryRole !== "super_admin") {
    return (
      <JoinCompanyGate
        onSignOut={async () => {
          await signOut();
          navigate({ to: "/login" });
        }}
      />
    );
  }

  const items = primaryRole
    ? NAV.filter((n) => n.roles.includes(primaryRole))
        // The plan decides whether the company has the feature at all…
        .filter((n) => !n.needs || capabilities[n.needs])
        // …and the company's own rules decide whether staff may use it.
        .filter((n) => {
          if (n.to === "/trades" && !rules.allow_shift_trades && primaryRole === "employee")
            return false;
          if (n.to === "/time-off" && !rules.allow_time_off_requests && primaryRole === "employee")
            return false;
          return true;
        })
    : [];
  // Hiding the nav item isn't enough — someone can still type the URL, or hold a
  // bookmark from before the plan changed. Resolve the current route against the
  // same table and lock the page itself.
  const currentNav = NAV.find((n) => path === n.to || path.startsWith(`${n.to}/`));
  const lockedCapability =
    currentNav?.needs && !capabilities[currentNav.needs] ? currentNav.needs : null;

  const displayName = profile?.full_name || user.email || t("Account");
  const initials = displayName
    .split(" ")
    .map((p) => p[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();

  const sideWidth = collapsed ? "lg:w-16" : "lg:w-64";

  return (
    <div data-print-root className="flex min-h-screen bg-secondary/30">
      {/* A column, not a box with something pinned to the bottom of it: the nav
          scrolls on its own and the account card sits below it, so a long menu
          can never end up underneath Sign out. Held to the viewport's height on
          desktop so the card stays in sight however long the page is. */}
      <aside
        data-print-hide
        data-app-sidebar
        className={`fixed bottom-0 left-0 top-0 z-30 flex w-64 shrink-0 transform flex-col border-r border-border bg-[var(--sidebar-bg)] transition-[width,transform] duration-200 lg:sticky lg:bottom-auto lg:top-0 lg:h-screen lg:translate-x-0 ${sideWidth} ${open ? "translate-x-0" : "-translate-x-full"}`}
      >
        <div
          className={`flex h-16 shrink-0 items-center border-b border-border ${collapsed ? "justify-center px-2" : "px-5"}`}
        >
          {collapsed ? <BrandMark size={40} /> : <BrandLogo className="h-12" />}
        </div>
        <nav className={`min-h-0 flex-1 overflow-y-auto ${collapsed ? "px-2 py-4" : "px-3 py-4"}`}>
          {items.map((n, i) => {
            const active = path === n.to;
            const badge = n.to === "/companies" ? pendingCompanies : 0;
            return (
              <Link
                key={`${n.label}-${i}`}
                to={n.to}
                onClick={() => setOpen(false)}
                title={
                  collapsed
                    ? badge
                      ? `${t(n.label)} (${t("{n} awaiting approval", { n: badge })})`
                      : t(n.label)
                    : undefined
                }
                className={`relative mb-1 flex items-center gap-3 rounded-lg text-sm font-medium transition-colors ${collapsed ? "justify-center px-2 py-2.5" : "px-3 py-2.5"} ${active ? "bg-primary-soft text-primary" : "text-muted-foreground hover:bg-accent hover:text-foreground"}`}
              >
                <n.icon className="h-4 w-4 shrink-0" />
                {!collapsed && <span className="truncate">{t(n.label)}</span>}
                {badge > 0 &&
                  (collapsed ? (
                    <span className="absolute right-1.5 top-1.5 h-2 w-2 rounded-full bg-warning" />
                  ) : (
                    <span
                      className="ml-auto rounded-full bg-warning px-1.5 text-[11px] font-semibold text-warning-foreground"
                      aria-label={t("{n} awaiting approval", { n: badge })}
                    >
                      {badge}
                    </span>
                  ))}
              </Link>
            );
          })}
        </nav>
        <div
          className={`shrink-0 ${collapsed ? "mx-2 mb-3" : "mx-3 mb-3"} rounded-xl border border-border bg-card p-3`}
        >
          {collapsed ? (
            <div className="flex flex-col items-center gap-2">
              <div
                className="grid h-9 w-9 place-items-center rounded-full bg-primary-soft text-sm font-semibold text-primary"
                title={displayName}
              >
                {initials || "?"}
              </div>
              <button
                onClick={async () => {
                  await signOut();
                  navigate({ to: "/login" });
                }}
                className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                aria-label={t("Sign out")}
                title={t("Sign out")}
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-3">
              <div className="grid h-9 w-9 place-items-center rounded-full bg-primary-soft text-sm font-semibold text-primary">
                {initials || "?"}
              </div>
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium text-foreground">{displayName}</p>
                <p className="truncate text-xs text-muted-foreground">
                  {primaryRole ? t(ROLE_LABEL[primaryRole]) : t("No role yet")}
                </p>
              </div>
              <button
                onClick={async () => {
                  await signOut();
                  navigate({ to: "/login" });
                }}
                className="rounded-md p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                aria-label={t("Sign out")}
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          )}
        </div>
      </aside>

      {open && (
        <div
          data-print-hide
          className="fixed inset-0 z-20 bg-foreground/30 lg:hidden"
          onClick={() => setOpen(false)}
        />
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header
          data-print-hide
          data-app-header
          className="sticky top-0 z-10 flex h-16 items-center justify-between gap-3 border-b border-border bg-card/80 px-4 backdrop-blur md:px-8"
        >
          <div className="flex min-w-0 items-center gap-3">
            <button
              onClick={() => setOpen(true)}
              className="grid h-11 w-11 place-items-center rounded-md text-muted-foreground hover:bg-accent lg:hidden"
              aria-label={t("Open menu")}
            >
              <Menu className="h-5 w-5" />
            </button>
            <button
              onClick={toggleCollapsed}
              className="hidden h-11 w-11 place-items-center rounded-md text-muted-foreground hover:bg-accent lg:grid"
              aria-label={collapsed ? t("Expand sidebar") : t("Collapse sidebar")}
              title={collapsed ? t("Expand sidebar") : t("Collapse sidebar")}
            >
              {collapsed ? (
                <PanelLeftOpen className="h-5 w-5" />
              ) : (
                <PanelLeftClose className="h-5 w-5" />
              )}
            </button>
            <div className="min-w-0">
              <CompanySwitcher primaryRole={primaryRole} fallbackName={t("Platform")} />
            </div>
          </div>
          <div className="flex items-center gap-1">
            <ThemeToggle />
            <NotificationsBell />
          </div>
        </header>
        <ClockWarning />
        {ghostPerson && (
          <div
            data-print-hide
            className="flex flex-wrap items-center justify-between gap-3 border-b border-warning/40 bg-warning/15 px-4 py-2.5 text-sm text-foreground md:px-8"
          >
            <span className="flex items-center gap-2">
              <Ghost className="h-4 w-4 shrink-0" />
              <span>
                <span className="font-medium">{t("Ghost mode")}</span> ·{" "}
                {t(
                  "You are signed in as {name}. Anything you do is saved as them, and your visit is logged.",
                  { name: ghostPerson.target.name },
                )}
              </span>
            </span>
            <button
              disabled={leavingGhostPerson}
              onClick={async () => {
                setLeavingGhostPerson(true);
                try {
                  await endGhostPerson();
                } catch {
                  setLeavingGhostPerson(false);
                }
              }}
              className="shrink-0 rounded-md border border-border bg-card px-3 py-1 font-medium hover:bg-accent disabled:opacity-60"
            >
              {t("Exit ghost mode")}
            </button>
          </div>
        )}
        {ghost && (
          <div
            data-print-hide
            className="flex flex-wrap items-center justify-between gap-3 border-b border-warning/40 bg-warning/15 px-4 py-2.5 text-sm text-foreground md:px-8"
          >
            <span className="flex items-center gap-2">
              <Ghost className="h-4 w-4 shrink-0" />
              <span>
                <span className="font-medium">{t("Ghost mode")}</span> ·{" "}
                {t("You are acting as an admin of {name}. Changes are real and logged.", {
                  name: ghost.companyName,
                })}
              </span>
            </span>
            <button
              disabled={leavingGhost}
              onClick={async () => {
                setLeavingGhost(true);
                try {
                  await endGhost();
                } finally {
                  // A full reload drops every cached query and live channel
                  // that was opened for the ghosted company.
                  window.location.assign("/companies");
                }
              }}
              className="shrink-0 rounded-md border border-border bg-card px-3 py-1 font-medium hover:bg-accent disabled:opacity-60"
            >
              {t("Exit ghost mode")}
            </button>
          </div>
        )}
        {(trial.trialing || trial.expired) && (
          <div
            data-print-hide
            className={`flex flex-wrap items-center justify-between gap-3 border-b px-4 py-2.5 text-sm md:px-8 ${
              trial.expired
                ? "border-destructive/30 bg-destructive/10 text-destructive"
                : "border-primary/25 bg-primary-soft text-primary"
            }`}
          >
            <span className="flex items-center gap-2">
              <Gift className="h-4 w-4 shrink-0" />
              {trial.expired ? (
                <>
                  {t("Your {plan} trial has ended — features are locked until you pick a plan.", {
                    plan: trial.plan ?? t("free"),
                  })}
                </>
              ) : (
                <>
                  <span className="font-medium">
                    {t("{plan} trial", { plan: trial.plan ?? t("Free") })}
                  </span>{" "}
                  ·{" "}
                  {trialCountdown(trial.days_left)}
                  {trial.ends_at && (
                    <>
                      {" "}
                      · {t("ends {date}", { date: new Date(trial.ends_at).toLocaleDateString(localeTag) })}
                    </>
                  )}
                </>
              )}
            </span>
            {primaryRole === "company_admin" && (
              <Link to="/billing" className="shrink-0 font-medium underline underline-offset-2">
                {t("See plans")}
              </Link>
            )}
          </div>
        )}
        <main data-print-root className="min-w-0 flex-1 px-4 py-6 md:px-8 md:py-8">
          {lockedCapability ? (
            <PlanLocked capability={lockedCapability} isAdmin={primaryRole === "company_admin"} />
          ) : (
            // Keyed by company: switching remounts every page, so no state
            // read for one company survives into the next. Also by time
            // format, so every time on the page redraws in the new style. Also by time format,
            // so every time on the page redraws in the new style.
            <Outlet key={`${company?.id ?? "no-company"}:${clockChoice ?? "lang"}`} />
          )}
        </main>
      </div>
      {/* Where the break reminder lands, and where the punch-correction toasts
          have been going all along — nothing was mounted to render them. */}
      {!ghostPerson && <NotificationPrompt />}
      <Toaster position="top-right" richColors closeButton />
      {/* "Are you still working?" after the hours set in Company rules. */}
      <StillWorkingCheck />
    </div>
  );
}
