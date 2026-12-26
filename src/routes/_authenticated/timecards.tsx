import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { sortByLastName } from "@/lib/names";
import { z } from "zod";
import { isNativeApp } from "@/lib/native/platform";
import { Fragment, useEffect, useMemo, useState } from "react";
import { useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useMyPosition } from "@/lib/my-position";
import { useAppRules } from "@/lib/app-rules";
import { translateRuleMessage, useMemberRules } from "@/lib/team-rules";
import { useScheduleMarks } from "@/lib/use-lateness";
import { usePayRulesByMember, usePayRulesFor } from "@/lib/use-pay-rules";
import { differentialMs } from "@/lib/pay-rules";
import { LateBadge } from "@/components/late-badge";
import { useStaffVisibility } from "@/lib/staff-visibility";
import { useManagedScope } from "@/lib/supervisor-scope";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  AlertTriangle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CalendarOff,
  CalendarClock,
  Coffee,
  CalendarX,
  ClipboardList,
  Clock,
  Download,
  ExternalLink,
  Eye,
  Loader2,
  MapPin,
  MessageSquarePlus,
  NotebookPen,
  Pencil,
  Printer,
  Tags,
  Trash2,
  Users,
  Utensils,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { PrintableTimecard, type PrintableTimecardProps } from "@/components/printable-timecard";
import {
  TimecardSignaturePanel,
  formatSignedAt,
  useTimecardSignature,
} from "@/components/timecard-signature";
import { TimecardDayEditor, type EditablePunch } from "@/components/timecard-day-editor";
import { splitDay, splitPeriod, overtimeNote } from "@/lib/overtime";
import type { EffectiveRules } from "@/lib/team-rules";
import {
  scheduleOvertimeMs,
  scheduleOvertimeNote,
  splitBySchedule,
} from "@/lib/schedule-overtime";
import type { ScheduledShift } from "@/lib/lateness";
import { useMealAdjustments, type MealAdjustment } from "@/lib/use-meal-adjustments";
import {
  CorrectMealDialog,
  ReportMealDialog,
  type MealDialogTarget,
} from "@/components/meal-break-dialog";
import {
  autoMealMs,
  autoMealRule,
  groupByShiftDay,
  MAX_SHIFT_MS,
  isMealBreak,
  punchesInPeriod,
  readBreak,
  roundPunches,
  halfHourRoundingOn,
  shownAt,
  totalsByPerson,
  type LocationHours,
  type LocationMove,
  type SimplePunch,
} from "@/lib/timecard-totals";
import { fromDayString, toDayString } from "@/lib/day-string";
import { payPeriodStart } from "@/lib/pay-period";
import {
  payCodeTotals,
  usePayCodes,
  withoutCodedHours,
  isOvertimeCode,
  type PayCodeLists,
} from "@/lib/pay-codes";
import { PayCodesDialog } from "@/components/pay-codes-dialog";
import {
  HOLIDAY_OFF_CODE,
  HOLIDAY_WORKED_CODE,
  holidaysFor,
  useHolidays,
  usePersonHolidays,
} from "@/lib/holidays";
import { localeTag, useT } from "@/lib/i18n";

/**
 * `?user=<id>&day=YYYY-MM-DD` opens that person's card on that day's editor —
 * how a manager gets here from a name on the dashboard roster.
 */
const searchSchema = z.object({
  user: z.string().uuid().optional(),
  day: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .optional(),
});

export const Route = createFileRoute("/_authenticated/timecards")({
  validateSearch: (s) => searchSchema.parse(s),
  component: TimecardsPage,
});

type Punch = {
  id: string;
  user_id: string;
  kind: "in" | "out" | "break_start" | "break_end";
  at: string;
  distance_m: number | null;
  within_geofence: boolean;
  break_minutes: number | null;
  latitude: number | null;
  longitude: number | null;
  /** Where the stretch was worked; the clock-in's is the one that counts. */
  location_id: string | null;
  /** On a clock-in: the assignment picked after clocking in. */
  assignment?: string | null;
};

/** Punch kinds as a manager reads them in the location log. */
const KIND_LABEL: Record<Punch["kind"], string> = {
  in: "Clocked in",
  out: "Clocked out",
  break_start: "Break started",
  break_end: "Break ended",
};

type Period = "week" | "biweek";

/**
 * Which card is on screen and on paper. "simple" is the plain weekly or
 * bi-weekly list; "detailed" carries the manager's dated notes for the
 * period and, when it runs two weeks, closes each week with a subtotal.
 */
type CardFormat = "simple" | "detailed";

/**
 * An approved day off on the card: sick, family leave, vacation… These are
 * time_off_requests rows, the same ones the Time off page shows.
 */
type Absence = {
  id: string;
  kind: string;
  start_date: string;
  end_date: string;
  note: string | null;
  /** "pending" while it waits on a supervisor or an admin; only "approved" counts. */
  status: string;
};

/** The kinds an admin can mark from the time card, in the order offered. */
const ABSENCE_KINDS = ["sick", "family_leave", "vacation", "personal", "training", "other"] as const;
/** Stored kinds stay English; these are the words shown for them. */
const ABSENCE_LABEL: Record<string, string> = {
  sick: "Sick",
  family_leave: "Family leave",
  vacation: "Vacation",
  personal: "Personal",
  training: "Training",
  other: "Day off",
};

/** Where the last-picked card format and pay period are remembered. */
const CARD_FORMAT_KEY = "timecards.format";
const CARD_PERIOD_KEY = "timecards.period";

type TimecardNote = {
  id: string;
  note_date: string;
  note: string;
  author_name: string;
  created_at: string;
  /** "day" a comment on that day's line; "note" / "ot_slip" the Notes section. */
  kind: string;
  /** An OT slip's or a pay code's hours; empty for the rest. */
  hours: number | null;
  /** A pay-code note's code, e.g. "Brevmnt=BV"; null otherwise. */
  pay_code?: string | null;
};

/** A day's pay type on the card; `hours` is set only for a day with no punches. */
type DayCode = {
  id: string;
  day: string;
  pay_code: string;
  hours: number | null;
  /** Put there by a preset holiday rather than picked: the holiday's name. */
  holiday?: string;
  /**
   * A second code paid on top, always hours off the clock: worked 4 hours of
   * Holiday Worked and paid another 4 of Holiday. Both set or both null.
   */
  extra_code?: string | null;
  extra_hours?: number | null;
};

/** A day's second code and its hours, or null to take it off. */
type ExtraCode = { code: string; hours: number } | null;

/** What goes in the Notes section at the foot of the card (not a day comment). */
type PeriodNoteKind = "note" | "ot_slip" | "pay_code";
const NOTE_KIND_LABEL: Record<string, string> = { note: "Note", ot_slip: "OT slip" };

interface DefaultLocations {
  /** The company's default location (companies.default_location_id). */
  company: string | null;
  /** Each person's own primary location, for those who have one. */
  people: Record<string, string>;
}

/** Where people normally work, cached for a minute. Unreadable reads as none. */
function defaultLocationsQuery(companyId: string | null | undefined) {
  return {
    queryKey: ["default-locations", companyId],
    staleTime: 60_000,
    queryFn: async (): Promise<DefaultLocations> => {
      const [co, members] = await Promise.all([
        supabase.from("companies").select("default_location_id").eq("id", companyId!).maybeSingle(),
        supabase
          .from("company_members")
          .select("id, location_id")
          .eq("company_id", companyId!)
          .not("location_id", "is", null),
      ]);
      const people: Record<string, string> = {};
      for (const m of members.data ?? []) if (m.id && m.location_id) people[m.id] = m.location_id;
      return { company: co.data?.default_location_id ?? null, people };
    },
  };
}

/** A person's default location: their own primary one, else the company's. */
function defaultLocationFor(
  d: DefaultLocations | undefined,
  userId: string | null | undefined,
): string | null {
  return (userId && d?.people[userId]) || d?.company || null;
}

/**
 * A shift clocked in with no location counts at the person's default location.
 * Only a shift filed at another location, or moved to one, is split out.
 */
function withDefaultLocation<
  P extends { user_id: string; kind: string; location_id?: string | null },
>(punches: P[], defaults: DefaultLocations): P[] {
  return punches.map((p) =>
    p.kind === "in" && !p.location_id
      ? { ...p, location_id: defaultLocationFor(defaults, p.user_id) }
      : p,
  );
}

function addDays(d: Date, n: number) {
  const x = new Date(d);
  x.setDate(x.getDate() + n);
  return x;
}
function fmtDate(d: Date) {
  return d.toLocaleDateString(localeTag(), { weekday: "short", month: "short", day: "numeric" });
}
/** A time as the clock recorded it. Punch rounding never changes what the card shows. */
function fmtTime(s: string) {
  return new Date(s).toLocaleTimeString(localeTag() ?? [], {
    hour: "2-digit",
    minute: "2-digit",
  });
}
/** One punched break on a shift: when it started and ended, and whether it was paid. */
type BreakSpan = { startAt: string; endAt: string; paid: boolean };

/** "12:00 PM – 12:30 PM" for each break of one kind, the way the schedule line reads. */
function breakTimes(spans: BreakSpan[], paid: boolean): string[] {
  return spans
    .filter((b) => b.paid === paid)
    .map((b) => `${fmtTime(b.startAt)} – ${fmtTime(b.endAt)}`);
}

/** 6.00, 29.90 — decimal hours, the unit payroll actually takes. */
function fmtDecimal(ms: number) {
  return (ms / 3600000).toFixed(2);
}

/** `Sat Sep 5`, for the day rows under a person. */
function fmtDayShort(d: Date) {
  return d.toLocaleDateString(localeTag() ?? [], {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/** AP, DG — the initials shown in the avatar circle. */
function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  return (parts[0][0] + (parts[1]?.[0] ?? "")).toUpperCase();
}

function fmtHours(ms: number) {
  const h = Math.floor(ms / 3600000);
  const m = Math.round((ms % 3600000) / 60000);
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

function TimecardsPage() {
  const t = useT("timecards");
  const qc = useQueryClient();
  const { user, profile, company, primaryRole, loading } = useAuth();
  const myPosition = useMyPosition();
  // Company-wide settings (the week start). Hours, rounding and overtime are
  // per person: their team's rules over these, through rulesFor().
  const rules = useAppRules();
  const { rulesFor } = useMemberRules();
  const staff = useStaffVisibility();
  const isSuperAdmin = primaryRole === "super_admin";
  // A supervisor reviews the cards of the people in their departments (and
  // their own); whether they may change them is a company rule, below.
  const scope = useManagedScope();
  const isManager = primaryRole === "company_admin" || isSuperAdmin || scope.isSupervisor;
  const [period, setPeriod] = useState<Period>("week");
  const [format, setFormat] = useState<CardFormat>("simple");
  // The card someone last picked opens again next time, until they pick
  // another. Kept in this browser only. Read after mount, not in the state
  // initialiser: the server render has no localStorage, and the two renders
  // must agree. `prefsLoaded` stops the save below from writing the defaults
  // over the saved choice before it has been read.
  const [prefsLoaded, setPrefsLoaded] = useState(false);
  useEffect(() => {
    try {
      const f = localStorage.getItem(CARD_FORMAT_KEY);
      const p = localStorage.getItem(CARD_PERIOD_KEY);
      if (f === "simple" || f === "detailed") setFormat(f);
      if (p === "week" || p === "biweek") setPeriod(p);
    } catch {
      // Private window or blocked storage: the defaults stand.
    }
    setPrefsLoaded(true);
  }, []);
  useEffect(() => {
    if (!prefsLoaded) return;
    try {
      localStorage.setItem(CARD_FORMAT_KEY, format);
      localStorage.setItem(CARD_PERIOD_KEY, period);
    } catch {
      // Not remembered this time; nothing else depends on it.
    }
  }, [prefsLoaded, format, period]);
  const detailed = format === "detailed";
  // Either card runs one week or two. One week needs no subtotal: it would
  // only repeat the period total right beneath it.
  const showWeekTotals = detailed && period === "biweek";
  /** The paper card, drawn on screen in a window — Print without the printer. */
  const [previewOpen, setPreviewOpen] = useState(false);
  const [noteDay, setNoteDay] = useState("");
  const [noteText, setNoteText] = useState("");
  // Pay codes go on each day's line now; the Notes form writes notes and OT slips.
  const [noteKind, setNoteKind] = useState<"note" | "ot_slip">("note");
  const [noteHours, setNoteHours] = useState("");
  // The day-comment window keeps its own text, apart from the Notes form.
  const [commentText, setCommentText] = useState("");
  const [noteErr, setNoteErr] = useState<string | null>(null);
  // The day the card is built around; the period starts on the week-start day
  // on or before it. Kept as a day, not a week start, so the company's week
  // start arriving after the first render (it loads with the App rules) puts
  // today's week on screen. Re-aligning a Sunday anchor to a Monday rule used
  // to step back to the Monday before it — the week before this one.
  const [focusDay, setFocusDay] = useState<Date>(() => new Date());
  // A bi-weekly card starts on the company's week 1 (Company rules → Pay
  // periods), so "Week 1" and "Week 2" on the card are the payroll's.
  const anchor = useMemo(
    () => payPeriodStart(focusDay, rules.week_start_day, period === "biweek", rules.pay_period_week1),
    [focusDay, rules.week_start_day, rules.pay_period_week1, period],
  );
  const [selectedUser, setSelectedUser] = useState<string | "me">("me");
  const [editingDay, setEditingDay] = useState<Date | null>(null);
  const [savingPdf, setSavingPdf] = useState(false);
  // Clearing a whole period is easy to regret, so it takes a tick and a click.
  const [wipeOpen, setWipeOpen] = useState(false);
  const [wipeUnderstood, setWipeUnderstood] = useState(false);
  const [wipeError, setWipeError] = useState<string | null>(null);
  const [wipeWho, setWipeWho] = useState<"one" | "all">("one");
  const [wipeScope, setWipeScope] = useState<"day" | "period" | "month">("period");
  const [wipeDay, setWipeDay] = useState(() => toDayString(new Date()));
  const [wipeReason, setWipeReason] = useState("");
  const [wipeDone, setWipeDone] = useState<number | null>(null);

  // Arriving from a name on the dashboard: show that person's card for the week
  // holding the day, then open the day's editor once its punches are in.
  const search = Route.useSearch();
  const navigate = useNavigate();
  const [openDayOnLoad, setOpenDayOnLoad] = useState<Date | null>(null);
  useEffect(() => {
    if (!isManager || !search.user || !search.day) return;
    const day = fromDayString(search.day);
    setSelectedUser(search.user);
    setFocusDay(day);
    setOpenDayOnLoad(day);
    // Spent once read, so a refresh or the back button doesn't reopen it.
    void navigate({ to: "/timecards", search: {}, replace: true });
  }, [isManager, search.user, search.day, navigate]);

  // Live refresh: any insert/update/delete on time_punches for this company refetches the timecard.
  useEffect(() => {
    if (!company?.id) return;
    const ch = supabase
      .channel(`timecards:${company.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "time_punches",
          filter: `company_id=eq.${company.id}`,
        },
        () => {
          qc.invalidateQueries({ queryKey: ["timecards"] });
        },
      )
      .subscribe();
    return () => {
      supabase.removeChannel(ch);
    };
  }, [company?.id, qc]);

  const days = period === "week" ? 7 : 14;
  const rangeStart = anchor;
  const rangeEnd = addDays(anchor, days);
  // A shift counts on the day it was clocked in, so the fetch reaches past both
  // ends of the period: after it for the clock-out of a shift started on its
  // last night, before it to recognise the tail of one from the period before.
  // punchesInPeriod then keeps exactly this period's shifts.
  const fetchFrom = new Date(rangeStart.getTime() - MAX_SHIFT_MS).toISOString();
  const fetchTo = new Date(rangeEnd.getTime() + MAX_SHIFT_MS).toISOString();

  // Roster (managers only). A super admin belongs to no company but RLS lets
  // them read every profile and punch, so they get the whole platform rather
  // than an empty list — this page used to refuse them outright.
  const rosterQ = useQuery({
    queryKey: ["timecard-roster", isSuperAdmin ? "all" : company?.id],
    enabled: isManager && (isSuperAdmin || !!company?.id),
    queryFn: async () => {
      let q = supabase.from("company_members").select("id, full_name, position, company_id");
      q = isSuperAdmin ? q.not("company_id", "is", null) : q.eq("company_id", company!.id);
      const { data, error } = await q.order("full_name");
      if (error) throw error;
      return sortByLastName(data ?? [], (m) => m.full_name);
    },
  });

  /**
   * The roster this screen works from, with the company's "keep the office off
   * the rosters" rule applied. Everything below reads this rather than the
   * query: the person picker, the roster-wide table, and which card opens by
   * default. A name hidden from the list but still reachable from the picker is
   * not hidden, it is just harder to find.
   */
  const roster = useMemo(
    () =>
      staff
        .visible(rosterQ.data ?? [], (m) => m.id, "timecards")
        .filter((m) => !scope.isSupervisor || m.id === user?.id || scope.manages(m.id)),
    [rosterQ.data, staff, scope, user?.id],
  );
  /** Each roster member's position pay rules, for the roster-wide totals. */
  const rulesOf = usePayRulesByMember();

  // Company names for the roster and the printed header. A company admin only
  // ever sees their own; a super admin spans several.
  const companiesQ = useQuery({
    queryKey: ["timecard-companies"],
    enabled: isSuperAdmin,
    queryFn: async () => {
      const { data, error } = await supabase.from("companies").select("id, name").order("name");
      if (error) throw error;
      return data ?? [];
    },
  });

  // Location names, for splitting hours by where they were worked. A company
  // with no locations gets no split at all: every hour would read "No location".
  const locationsQ = useQuery({
    queryKey: ["locations", isSuperAdmin ? "all" : company?.id, "names"],
    enabled: isSuperAdmin || !!company?.id,
    queryFn: async () => {
      let q = supabase.from("locations").select("id, name, company_id");
      if (!isSuperAdmin) q = q.eq("company_id", company!.id);
      const { data, error } = await q.order("name");
      if (error) throw error;
      return data ?? [];
    },
  });
  const locations = locationsQ.data ?? [];
  const hasLocations = locations.length > 0;
  const locationName = (id: string | null) =>
    (id && locations.find((l) => l.id === id)?.name) || t("No location");
  const byLocationText = (lines: LocationHours[]) =>
    lines.map((l) => `${locationName(l.locationId)} ${fmtDecimal(l.workedMs)}`).join(" · ");

  // A manager moving one stretch to another location. The database moves its
  // breaks and clock-out with it.
  const [locationErr, setLocationErr] = useState<string | null>(null);
  const moveLocation = useMutation({
    mutationFn: async ({ punchId, locationId }: { punchId: string; locationId: string | null }) => {
      const { error } = await supabase.rpc("set_punch_location", {
        _punch: punchId,
        _location: locationId,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setLocationErr(null);
      void qc.invalidateQueries({ queryKey: ["timecards"] });
      void qc.invalidateQueries({ queryKey: ["timecards-all"] });
    },
    onError: (e: Error) => setLocationErr(e.message),
  });

  // "Me" is meaningless for a super admin — they have no punches of their own —
  // so fall back to the first person on the roster.
  /** The whole roster at once, rather than one card at a time. */
  const viewingAll = isManager && selectedUser === "all";
  // Which people are expanded to show their individual time cards.
  const [expanded, setExpanded] = useState<string[]>([]);

  const targetUserId = viewingAll
    ? undefined
    : !isManager || (selectedUser === "me" && !isSuperAdmin)
      ? user?.id
      : selectedUser === "me"
        ? roster[0]?.id
        : selectedUser;
  /** The company this card belongs to: its pay codes, and where its notes are filed. */
  const cardCompanyId =
    roster.find((m) => m.id === targetUserId)?.company_id ?? company?.id ?? null;
  // A timecard names a location only when someone worked away from their
  // default one; time at the default is the normal case and goes unmentioned.
  const defaultLocationsCompany = viewingAll ? company?.id : cardCompanyId;
  const defaultLocationsQ = useQuery({
    ...defaultLocationsQuery(defaultLocationsCompany),
    enabled: !!defaultLocationsCompany,
  });
  const awayFromDefault = (userId: string | null | undefined, lines: LocationHours[]) => {
    const usual = defaultLocationFor(defaultLocationsQ.data, userId);
    return hasLocations ? lines.filter((l) => l.locationId !== usual) : [];
  };
  /** Where one shift was worked away from the default: the place, with hours if it moved. */
  const shiftPlaces = (userId: string | null | undefined, split: LocationHours[] | undefined) => {
    const away = awayFromDefault(userId, split ?? []);
    if (away.length === 0) return null;
    return split!.length > 1 ? byLocationText(away) : locationName(away[0].locationId);
  };
  const payCodes = usePayCodes(cardCompanyId);
  const [payCodesOpen, setPayCodesOpen] = useState(false);
  /** The rules this card is worked out by: the person's team's, else the company's. */
  const cardRules = rulesFor(targetUserId);
  /** The position's automatic meal break, or null when it is off. */
  const cardMeal = useMemo(
    () => autoMealRule(cardRules),
    [cardRules.auto_meal_minutes, cardRules.auto_meal_after_hours],
  );
  /** The shift whose meal break is being reported or corrected. */
  const [mealReport, setMealReport] = useState<MealDialogTarget | null>(null);
  const [mealCorrect, setMealCorrect] = useState<MealDialogTarget | null>(null);

  /**
   * Whether the edit controls show. An admin edits any card. A supervisor
   * edits only their own people's — never their own card — and only while the
   * company lets supervisors edit timecards. The punch RPCs and the notes
   * policy refuse anything else regardless.
   */
  const canEditCard =
    isManager &&
    (!scope.isSupervisor ||
      (scope.canEditTimecards &&
        (viewingAll || (!!targetUserId && targetUserId !== user?.id && scope.manages(targetUserId)))));

  /**
   * Whether the absence button shows. A supervisor records absences only for
   * their own people, and only while the company lets supervisors handle time
   * off. manager_record_absence refuses anything else regardless. A
   * supervisor's absence waits on an admin's final approval
   * (20261206130000_supervisor_absences_need_admin.sql); an admin's counts at once.
   */
  const canMarkAbsence =
    isManager &&
    (!scope.isSupervisor ||
      (scope.canApproveTimeOff &&
        !!targetUserId &&
        targetUserId !== user?.id &&
        scope.manages(targetUserId)));
  const showDayActions = canEditCard || canMarkAbsence;

  /** The employee's e-signature on this card for this period, if they signed it. */
  const signatureQ = useTimecardSignature(
    viewingAll ? null : targetUserId,
    rangeStart,
    addDays(rangeEnd, -1),
  );
  const employeeSignature = signatureQ.data
    ? { image: signatureQ.data.image, signedAt: formatSignedAt(signatureQ.data.signed_at) }
    : null;

  const punchesQ = useQuery<Punch[]>({
    // Keyed and filtered by company: someone in two companies has a separate
    // card in each, and a super admin's reads are not limited to one company.
    queryKey: ["timecards", cardCompanyId, targetUserId, rangeStart.toISOString(), rangeEnd.toISOString()],
    enabled: !!targetUserId && !!cardCompanyId,
    queryFn: async () => {
      const [{ data, error }, defaultLoc] = await Promise.all([
        supabase
          .from("time_punches")
          .select(
            "id, user_id, kind, at, distance_m, within_geofence, break_minutes, latitude, longitude, location_id, assignment",
          )
          .eq("company_id", cardCompanyId!)
          .eq("user_id", targetUserId!)
          .gte("at", fetchFrom)
          .lt("at", fetchTo)
          .order("at", { ascending: true }),
        qc.fetchQuery(defaultLocationsQuery(cardCompanyId)),
      ]);
      if (error) throw error;
      return punchesInPeriod(
        withDefaultLocation((data ?? []) as Punch[], defaultLoc),
        rangeStart,
        rangeEnd,
      );
    },
  });

  // Late clock-ins, and clock-ins on no shift, read against the published
  // schedule. Both empty unless the company has connected the schedule to
  // time cards.
  // The pay rules on this person's position (paid lunch, a shift
  // differential), or null for the company's App rules — see `@/lib/pay-rules`.
  const payRules = usePayRulesFor(targetUserId, cardCompanyId);
  const paidMeals = payRules?.paid_meal_breaks ?? false;
  const diffRule = payRules?.diff_enabled ? payRules : null;
  const {
    late: lateness,
    unscheduled,
    shifts: scheduledShifts,
  } = useScheduleMarks(targetUserId, punchesQ.data, { from: rangeStart, to: rangeEnd });
  /**
   * The detailed card puts each day's published schedule beside its punches,
   * "Scheduled 9:00 AM – 5:00 PM", by the day each shift starts. Empty on the
   * simple card, and whenever the company has the schedule link off.
   */
  const scheduledByDay = useMemo(() => {
    const m = new Map<string, string>();
    if (!detailed) return m;
    const sorted = [...scheduledShifts].sort((a, b) => a.starts_at.localeCompare(b.starts_at));
    for (const s of sorted) {
      const key = toDayString(new Date(s.starts_at));
      const span = `${fmtTime(s.starts_at)} – ${fmtTime(s.ends_at)}`;
      m.set(key, m.has(key) ? `${m.get(key)}, ${span}` : span);
    }
    for (const [k, v] of m) m.set(k, t("Scheduled {times}", { times: v }));
    return m;
  }, [detailed, scheduledShifts, t]);
  /**
   * The days the person had a published shift, by the day it starts, whatever
   * the lateness rules. A day with no punches and no shift is a day off, not a
   * missing punch.
   */
  const shiftDaysQ = useQuery({
    queryKey: ["timecard-shift-days", targetUserId, rangeStart.toISOString(), rangeEnd.toISOString()],
    enabled: !!targetUserId,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("shifts")
        .select("starts_at")
        .eq("employee_id", targetUserId!)
        .eq("published", true)
        .gte("starts_at", rangeStart.toISOString())
        .lt("starts_at", rangeEnd.toISOString());
      if (error) throw error;
      return new Set((data ?? []).map((s) => toDayString(new Date(s.starts_at))));
    },
  });
  /** The note for a day with no punches: the absence, "No punches" or "Off". */
  const noPunchNote = (date: Date) => {
    const key = toDayString(date);
    const off = absenceByDay.get(key);
    if (off) return absenceLabel(off);
    // Until the schedule has loaded, don't call a working day a day off.
    if (shiftDaysQ.data && !shiftDaysQ.data.has(key)) return t("Off · not scheduled");
    return t("No punches");
  };
  /** "Late 12m" or "Not scheduled" for a printed or exported line; null otherwise. */
  const lateText = (punchId: string) => {
    if (unscheduled.has(punchId)) return t("Not scheduled");
    const l = lateness.get(punchId);
    return l?.late ? t("Late {n}m", { n: l.minutesLate }) : null;
  };

  // Mid-shift location moves over the same stretch, so hours split by place.
  // Under the "timecards" key, so whatever refreshes the punches refreshes these.
  const movesQ = useQuery<LocationMove[]>({
    queryKey: [
      "timecards",
      "moves",
      cardCompanyId,
      targetUserId,
      rangeStart.toISOString(),
      rangeEnd.toISOString(),
    ],
    enabled: !!targetUserId && !!cardCompanyId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("location_moves")
        .select("user_id, at, location_id")
        .eq("company_id", cardCompanyId!)
        .eq("user_id", targetUserId!)
        .gte("at", fetchFrom)
        .lt("at", fetchTo)
        .order("at", { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
  });

  // The detailed card's notes for this person and period. Asked for only when
  // that card is on screen; a database without the table yet reads as an
  // error in the Notes panel, not a broken page.
  const periodFirstDay = toDayString(rangeStart);
  const periodLastDay = toDayString(addDays(rangeEnd, -1));
  const notesQ = useQuery<TimecardNote[]>({
    queryKey: ["timecard-notes", targetUserId, periodFirstDay, periodLastDay],
    enabled: !!targetUserId,
    retry: false,
    queryFn: async () => {
      const ask = (columns: string) =>
        supabase
          .from("timecard_notes")
          .select(columns)
          .eq("user_id", targetUserId!)
          .gte("note_date", periodFirstDay)
          .lte("note_date", periodLastDay)
          .order("note_date", { ascending: true })
          .order("created_at", { ascending: true });
      const base = "id, note_date, note, author_name, created_at, kind, hours";
      let { data, error } = await ask(`${base}, pay_code`);
      // Before 20261217120000_timecard_pay_codes.sql is applied there is no
      // pay_code column; the notes still load, just without codes.
      if (error && /pay_code/i.test(error.message)) ({ data, error } = await ask(base));
      if (error) throw error;
      return (data ?? []) as unknown as TimecardNote[];
    },
  });
  const allNotes = notesQ.data;

  // Each day's pay type: the code its hours count under. A missing table
  // (20261220120000_timecard_day_pay_codes.sql not applied yet) reads as no
  // codes, and `dayCodesMissing` says why the picker can't save.
  const dayCodesQ = useQuery({
    queryKey: ["timecard-day-codes", targetUserId, periodFirstDay, periodLastDay],
    enabled: !!targetUserId,
    retry: false,
    queryFn: async () => {
      const read = (cols: string) =>
        supabase
          .from("timecard_day_codes" as never)
          .select(cols)
          .eq("user_id", targetUserId!)
          .gte("day", periodFirstDay)
          .lte("day", periodLastDay);
      let extrasMissing = false;
      let { data, error } = await read("id, day, pay_code, hours, extra_code, extra_hours");
      // Second codes need 20261227120000_timecard_day_second_code.sql; before
      // it, read the one code a day as before.
      if (error && /extra_code|extra_hours/i.test(error.message)) {
        extrasMissing = true;
        ({ data, error } = await read("id, day, pay_code, hours"));
      }
      if (error) {
        if (/timecard_day_codes|schema cache/i.test(error.message)) return null;
        throw error;
      }
      return { rows: (data ?? []) as unknown as DayCode[], extrasMissing };
    },
  });
  const dayCodesMissing = dayCodesQ.data === null;
  const extraCodesMissing = !!dayCodesQ.data?.extrasMissing;
  const storedDayCodes = useMemo(
    () => new Map((dayCodesQ.data?.rows ?? []).map((c) => [c.day, c])),
    [dayCodesQ.data],
  );

  // Preset holidays (Company rules / Employee position rules) for this card's
  // person, and their scheduled hours on those days whatever the schedule-link
  // rules, so a holiday with no clock-in still counts the shift.
  const cardHolidays = usePersonHolidays(targetUserId, cardCompanyId, periodFirstDay, periodLastDay);
  const holidayShiftsQ = useQuery({
    queryKey: ["holiday-shifts", targetUserId, periodFirstDay, periodLastDay],
    enabled: !!targetUserId && cardHolidays.size > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("shifts")
        .select("starts_at, ends_at")
        .eq("employee_id", targetUserId!)
        .eq("published", true)
        .gte("starts_at", rangeStart.toISOString())
        .lt("starts_at", rangeEnd.toISOString());
      if (error) throw error;
      return data ?? [];
    },
  });
  /** Scheduled hours on each holiday, by the day the shift starts. */
  const holidayScheduledHours = useMemo(() => {
    const m = new Map<string, number>();
    for (const sh of holidayShiftsQ.data ?? []) {
      const day = toDayString(new Date(sh.starts_at));
      if (!cardHolidays.has(day)) continue;
      const h = (new Date(sh.ends_at).getTime() - new Date(sh.starts_at).getTime()) / 3_600_000;
      if (h > 0) m.set(day, (m.get(day) ?? 0) + h);
    }
    return m;
  }, [holidayShiftsQ.data, cardHolidays]);
  const [dayCodeErr, setDayCodeErr] = useState<string | null>(null);
  /**
   * Pick, change or clear a day's pay type; `hours` only for a day with no
   * punches. `extra` sets or clears the day's second code; left out, it stays
   * as it is. Clearing the main code clears the day, second code and all.
   */
  const setDayCode = useMutation({
    mutationFn: async (v: {
      day: string;
      code: string | null;
      hours?: number | null;
      extra?: ExtraCode;
    }) => {
      if (!targetUserId || !cardCompanyId) throw new Error(t("Pick an employee first."));
      const table = supabase.from("timecard_day_codes" as never);
      if (!v.code) {
        const { error } = await table.delete().eq("user_id", targetUserId).eq("day", v.day);
        if (error) throw error;
        return;
      }
      const { error } = await table.upsert(
        {
          company_id: cardCompanyId,
          user_id: targetUserId,
          day: v.day,
          pay_code: v.code,
          hours: v.hours ?? null,
          ...(v.extra !== undefined && {
            extra_code: v.extra?.code ?? null,
            extra_hours: v.extra?.hours ?? null,
          }),
          set_by: user?.id ?? null,
          updated_at: new Date().toISOString(),
        } as never,
        { onConflict: "user_id,day" },
      );
      if (error) throw error;
    },
    onSuccess: () => {
      setDayCodeErr(null);
      void qc.invalidateQueries({ queryKey: ["timecard-day-codes"] });
    },
    onError: (e: Error) =>
      setDayCodeErr(
        /timecard_day_codes|schema cache/i.test(e.message)
          ? t(
              "Day pay types aren't set up on the server yet. Ask your administrator to apply the timecard day pay codes update.",
            )
          : e.message,
      ),
  });
  /** The Notes section at the foot of the card: period notes and OT slips. */
  const notes = useMemo(() => (allNotes ?? []).filter((n) => n.kind !== "day"), [allNotes]);
  /**
   * A supervisor's comments on each day, by "YYYY-MM-DD". They print on their
   * own day's line, on either card, and never in the Notes section.
   */
  const commentsByDay = useMemo(() => {
    const m = new Map<string, TimecardNote[]>();
    for (const n of allNotes ?? [])
      if (n.kind === "day") m.set(n.note_date, [...(m.get(n.note_date) ?? []), n]);
    return m;
  }, [allNotes]);
  // A pay code prints as itself: "Brevmnt=BV" is what payroll looks for.
  const noteKindLabel = (n: TimecardNote) =>
    n.kind === "pay_code" && n.pay_code ? n.pay_code : t(NOTE_KIND_LABEL[n.kind] ?? "Note");
  /** "8.00 hrs" for an OT slip or a pay code; empty otherwise. */
  const noteHoursText = (n: TimecardNote) =>
    n.hours != null ? `${Number(n.hours).toFixed(2)} ${t("hrs")}` : "";
  /** A pay code's note text, when it says more than the code it was filed under. */
  const noteBody = (n: TimecardNote) => (n.kind === "pay_code" && n.note === n.pay_code ? "" : n.note);
  /** Comment text as it reads on the card's Notes column. */
  const quoted = (n: TimecardNote) => `“${n.note}”`;
  // The day whose comments window is open.
  const [commentDay, setCommentDay] = useState<string | null>(null);
  function openComments(day: Date) {
    const key = toDayString(day);
    setCommentDay(key);
    setCommentText("");
    setNoteErr(null);
  }

  // Approved days off in the period, whichever way they were entered: asked
  // for on the Time off page and approved, or marked here by an admin.
  const absencesQ = useQuery<Absence[]>({
    queryKey: ["timecard-absences", targetUserId, periodFirstDay, periodLastDay],
    enabled: !!targetUserId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("time_off_requests")
        .select("id, kind, start_date, end_date, note, status")
        .eq("employee_id", targetUserId!)
        .in("status", ["approved", "pending"])
        .lte("start_date", periodLastDay)
        .gte("end_date", periodFirstDay)
        .order("start_date", { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
  });
  /**
   * Each day of the period that falls in an absence, by its "YYYY-MM-DD".
   * `absenceByDay` holds only approved ones — what the card, its totals and
   * the printout count. `pendingAbsenceByDay` holds time off still waiting on
   * a supervisor or an admin (a supervisor's absence waits on an admin), shown
   * on screen only.
   */
  const [absenceByDay, pendingAbsenceByDay] = useMemo(() => {
    const approved = new Map<string, Absence>();
    const pending = new Map<string, Absence>();
    for (const a of absencesQ.data ?? []) {
      const m = a.status === "approved" ? approved : pending;
      for (let d = fromDayString(a.start_date); toDayString(d) <= a.end_date; d = addDays(d, 1)) {
        const key = toDayString(d);
        if (key >= periodFirstDay && key <= periodLastDay && !m.has(key)) m.set(key, a);
      }
    }
    return [approved, pending] as const;
  }, [absencesQ.data, periodFirstDay, periodLastDay]);
  const absenceLabel = (a: Absence) => t(ABSENCE_LABEL[a.kind] ?? "Day off");
  /** "Sick 1 day · Vacation 2 days" — the period's days off, by kind. */
  const absenceSummary = useMemo(() => {
    const count = new Map<string, number>();
    for (const a of absenceByDay.values()) count.set(a.kind, (count.get(a.kind) ?? 0) + 1);
    // The usual kinds in their usual order, then anything else on file.
    const order: string[] = [...ABSENCE_KINDS, ...count.keys()];
    return [...new Set(order)]
      .filter((k) => count.has(k))
      .map((k) => ({ label: t(ABSENCE_LABEL[k] ?? "Day off"), days: count.get(k)! }));
  }, [absenceByDay, t]);
  const daysText = (n: number) => (n === 1 ? t("1 day") : t("{n} days", { n }));

  // The "Mark absence" window, opened from a day's row.
  const [absenceDay, setAbsenceDay] = useState<string | null>(null);
  const [absenceKind, setAbsenceKind] = useState<string>("sick");
  const [absenceEnd, setAbsenceEnd] = useState("");
  const [absenceNote, setAbsenceNote] = useState("");
  const [absenceErr, setAbsenceErr] = useState<string | null>(null);
  function openAbsence(day: Date) {
    const key = toDayString(day);
    setAbsenceDay(key);
    setAbsenceKind("sick");
    setAbsenceEnd(key);
    setAbsenceNote("");
    setAbsenceErr(null);
  }
  const recordAbsence = useMutation({
    mutationFn: async () => {
      if (!targetUserId || !absenceDay) throw new Error(t("Pick an employee first."));
      const { error } = await supabase.rpc("manager_record_absence", {
        _employee: targetUserId,
        _kind: absenceKind,
        _start: absenceDay,
        _end: absenceEnd && absenceEnd >= absenceDay ? absenceEnd : absenceDay,
        _note: absenceNote.trim() || null,
      });
      if (error) throw error;
    },
    onSuccess: () => {
      setAbsenceDay(null);
      void qc.invalidateQueries({ queryKey: ["timecard-absences"] });
    },
    onError: (e: Error) => setAbsenceErr(translateRuleMessage(e.message) ?? e.message),
  });
  const removeAbsence = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.rpc("manager_remove_absence", { _request: id });
      if (error) throw error;
    },
    onSuccess: () => {
      setAbsenceDay(null);
      void qc.invalidateQueries({ queryKey: ["timecard-absences"] });
    },
    onError: (e: Error) => setAbsenceErr(translateRuleMessage(e.message) ?? e.message),
  });

  const addNote = useMutation({
    mutationFn: async (v: {
      kind: "day" | PeriodNoteKind;
      day: string;
      text: string;
      hours?: string;
      payCode?: string | null;
    }) => {
      const noteCompany = cardCompanyId;
      if (!targetUserId || !noteCompany) throw new Error(t("Pick an employee first."));
      const coded = v.kind === "pay_code";
      if (coded && !(Number(v.hours) > 0 && Number(v.hours) <= 24))
        throw new Error(t("Enter the hours for this code, from 0.25 to 24."));
      const { error } = await supabase.from("timecard_notes").insert({
        company_id: noteCompany,
        user_id: targetUserId,
        note_date:
          v.day && v.day >= periodFirstDay && v.day <= periodLastDay ? v.day : periodFirstDay,
        // A code needs no words of its own; the note column does, so it gets the code.
        note: v.text.trim() || (coded ? (v.payCode ?? "") : ""),
        kind: v.kind,
        hours: (v.kind === "ot_slip" || coded) && v.hours ? Number(v.hours) : null,
        ...(coded ? { pay_code: v.payCode } : {}),
        author_name: profile?.full_name || user?.email || "",
      } as never);
      if (error) {
        if (/pay_code|timecard_notes_kind_check/i.test(error.message))
          throw new Error(
            t(
              "Pay codes aren't set up on the server yet. Ask your administrator to apply the timecard pay codes update.",
            ),
          );
        throw error;
      }
    },
    onSuccess: (_, v) => {
      if (v.kind === "day") setCommentText("");
      else {
        setNoteText("");
        setNoteHours("");
      }
      setNoteErr(null);
      void qc.invalidateQueries({ queryKey: ["timecard-notes"] });
    },
    onError: (e: Error) => setNoteErr(e.message),
  });

  const deleteNote = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("timecard_notes").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      setNoteErr(null);
      void qc.invalidateQueries({ queryKey: ["timecard-notes"] });
    },
    onError: (e: Error) => setNoteErr(e.message),
  });

  // Everyone's punches for the period, for the roster-wide view. Only a
  // manager can read another person's punches, so this stays off for employees
  // rather than returning their own rows and reading as "nobody worked".
  const allQ = useQuery({
    queryKey: ["timecards-all", company?.id, rangeStart.toISOString(), rangeEnd.toISOString()],
    enabled: viewingAll && !!company?.id,
    queryFn: async () => {
      const [{ data, error }, defaultLoc] = await Promise.all([
        supabase
          .from("time_punches")
          .select("id, user_id, kind, at, break_minutes, location_id")
          .eq("company_id", company!.id)
          .gte("at", fetchFrom)
          .lt("at", fetchTo)
          .order("at", { ascending: true }),
        qc.fetchQuery(defaultLocationsQuery(company!.id)),
      ]);
      if (error) throw error;
      return punchesInPeriod(
        withDefaultLocation((data ?? []) as SimplePunch[], defaultLoc),
        rangeStart,
        rangeEnd,
      );
    },
  });

  const allMovesQ = useQuery<LocationMove[]>({
    queryKey: ["timecards-all", "moves", company?.id, rangeStart.toISOString(), rangeEnd.toISOString()],
    enabled: viewingAll && !!company?.id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("location_moves")
        .select("user_id, at, location_id")
        .eq("company_id", company!.id)
        .gte("at", fetchFrom)
        .lt("at", fetchTo)
        .order("at", { ascending: true });
      if (error) throw error;
      return data ?? [];
    },
  });

  // Published shifts for everyone, only when someone on the roster has a
  // position that counts overtime by the schedule. Widened a day each side so
  // a clock-in near the edge of the period still finds its shift.
  const anyScheduleOT = viewingAll && roster.some((m) => rulesFor(m.id).schedule_overtime);
  const allShiftsQ = useQuery<ScheduledShift[]>({
    queryKey: ["timecards-all", "shifts", company?.id, rangeStart.toISOString(), rangeEnd.toISOString()],
    enabled: anyScheduleOT && !!company?.id,
    staleTime: 30_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("shifts")
        .select("id, employee_id, starts_at, ends_at, published")
        .eq("company_id", company!.id)
        .eq("published", true)
        .lt("starts_at", addDays(rangeEnd, 1).toISOString())
        .gt("ends_at", addDays(rangeStart, -1).toISOString());
      if (error) throw error;
      return data ?? [];
    },
  });

  // Meal-break reports and corrections for every shift on screen, by clock-in.
  const mealPunchIds = useMemo(
    () =>
      [...(viewingAll ? (allQ.data ?? []) : (punchesQ.data ?? []))]
        .filter((p) => p.kind === "in" && p.id)
        .map((p) => p.id!),
    [viewingAll, allQ.data, punchesQ.data],
  );
  const mealAdj = useMealAdjustments(mealPunchIds);
  const mealOverride = useMemo(
    () => (id: string) => mealAdj.get(id)?.deduct_minutes ?? null,
    [mealAdj],
  );

  // Everyone's day pay types in the period, so the roster's Regular column
  // leaves coded days out the way each card does. No table yet: no codes.
  const allDayCodesQ = useQuery({
    queryKey: ["timecard-day-codes", "all", periodFirstDay, periodLastDay],
    enabled: viewingAll,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("timecard_day_codes" as never)
        .select("user_id, day, pay_code")
        .gte("day", periodFirstDay)
        .lte("day", periodLastDay);
      if (error) return [];
      return (data ?? []) as unknown as { user_id: string; day: string; pay_code: string }[];
    },
  });
  // Preset holidays for the roster: a worked holiday counts as Holiday
  // Worked, out of regular, the same as on each person's card.
  const rosterHolidayList = useHolidays(
    viewingAll ? company?.id : null,
    periodFirstDay,
    periodLastDay,
  ).holidays;
  const rosterPositionsQ = useQuery({
    queryKey: ["roster-positions", company?.id],
    enabled: viewingAll && !!company?.id && rosterHolidayList.length > 0,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("employee_positions")
        .select("employee_id, position_id")
        .eq("company_id", company!.id);
      if (error) return new Map<string, string[]>();
      const m = new Map<string, string[]>();
      for (const r of data ?? []) m.set(r.employee_id, [...(m.get(r.employee_id) ?? []), r.position_id]);
      return m;
    },
  });
  /** Each person's pay-coded days: "YYYY-MM-DD" → code. */
  const codedDaysBy = useMemo(() => {
    const m = new Map<string, Map<string, string>>();
    for (const c of allDayCodesQ.data ?? []) {
      const days = m.get(c.user_id) ?? new Map<string, string>();
      days.set(c.day, c.pay_code);
      m.set(c.user_id, days);
    }
    return m;
  }, [allDayCodesQ.data]);

  /** One line per person: their days, breaks, hours and overtime split. */
  const everyone = useMemo(() => {
    if (!viewingAll) return [];
    const punchesBy = new Map<string, SimplePunch[]>();
    for (const p of allQ.data ?? []) {
      const list = punchesBy.get(p.user_id);
      if (list) list.push(p);
      else punchesBy.set(p.user_id, [p]);
    }
    return roster
      .map((m) => {
        const own = rulesFor(m.id);
        const tot = totalsByPerson(
          punchesBy.get(m.id) ?? [],
          own.punch_round_minutes,
          own.cap_break_to_length,
          (allMovesQ.data ?? []).filter((mv) => mv.user_id === m.id),
          (id) => rulesOf(id)?.paid_meal_breaks ?? false,
          () => autoMealRule(own),
          mealOverride,
        ).get(m.id) ?? {
          grossMs: 0,
          workedMs: 0,
          unpaidMs: 0,
          paidMs: 0,
          autoMealMs: 0,
          dayTotals: [],
          days: [],
          incompleteBreaks: 0,
          overBreakMs: 0,
          byLocation: [],
        };
        let split = splitPeriod(tot.dayTotals, own, period === "week");
        if (own.schedule_overtime) {
          // Same reading as the person's own card: every finished shift in the
          // period judged against their published schedule at once.
          const spans = tot.days.flatMap((d) => d.spans).filter((sp) => sp.outAt);
          const ot = scheduleOvertimeMs(
            spans.map((sp) => ({
              inMs: new Date(sp.inAt).getTime(),
              outMs: new Date(sp.outAt!).getTime(),
              workedMs: sp.workedMs,
            })),
            allShiftsQ.data ?? [],
            m.id,
            own.schedule_ot_threshold_minutes,
          );
          const otMs = ot.reduce((n, x) => n + x, 0);
          split = splitBySchedule([tot.workedMs], [otMs]);
        }
        // Hours on their pay-coded days count under the code, not as regular.
        const coded = new Map(codedDaysBy.get(m.id) ?? []);
        if (rosterHolidayList.length > 0) {
          const theirs = holidaysFor(rosterHolidayList, rosterPositionsQ.data?.get(m.id) ?? []);
          for (const d of tot.days) {
            const k = toDayString(d.date);
            if (theirs.has(k) && d.workedMs > 0 && !coded.has(k)) coded.set(k, HOLIDAY_WORKED_CODE);
          }
        }
        if (coded.size) {
          const codedMs = tot.days
            .filter((d) => coded.has(toDayString(d.date)))
            .reduce((n, d) => n + d.workedMs, 0);
          // ...except the plain overtime code, which counts as overtime.
          const otCodedMs = tot.days
            .filter((d) => isOvertimeCode(coded.get(toDayString(d.date)) ?? ""))
            .reduce((n, d) => n + d.workedMs, 0);
          split = withoutCodedHours(split, codedMs);
          split = { ...split, overtimeMs: split.overtimeMs + otCodedMs };
        }
        return {
          id: m.id,
          name: m.full_name || t("Unnamed"),
          position: m.position ?? null,
          daysWorked: tot.dayTotals.filter((ms) => ms > 0).length,
          // One time card per clock-in, which is what the count column means.
          cardCount: tot.days.reduce((n, d) => n + d.spans.length, 0),
          ...tot,
          ...split,
        };
      })
      .sort((a, b) => b.workedMs - a.workedMs || a.name.localeCompare(b.name));
  }, [
    viewingAll,
    allQ.data,
    allMovesQ.data,
    allShiftsQ.data,
    roster,
    rulesFor,
    period,
    t,
    rulesOf,
    mealOverride,
    codedDaysBy,
    rosterHolidayList,
    rosterPositionsQ.data,
  ]);

  /** Everyone's paid time per location, for the foot of the roster-wide table. */
  const everyoneByLocation = useMemo(() => {
    const sum = new Map<string | null, number>();
    for (const r of everyone)
      for (const l of r.byLocation)
        sum.set(l.locationId, (sum.get(l.locationId) ?? 0) + l.workedMs);
    return [...sum]
      .map(([locationId, workedMs]) => ({ locationId, workedMs }))
      .sort((a, b) => b.workedMs - a.workedMs);
  }, [everyone]);

  /** Every punch on screen for this person, deleted in one go. */
  /** Whose punches are being cleared — a super admin has no company of their own. */
  const wipeCompanyId =
    company?.id ?? roster.find((m) => m.id === targetUserId)?.company_id ?? null;

  /** Start and end of whatever the delete dialog is pointed at. */
  const wipeRange = useMemo(() => {
    if (wipeScope === "day") {
      const from = fromDayString(wipeDay);
      return { from, to: addDays(from, 1) };
    }
    if (wipeScope === "month") {
      const from = new Date(anchor.getFullYear(), anchor.getMonth(), 1);
      return { from, to: new Date(anchor.getFullYear(), anchor.getMonth() + 1, 1) };
    }
    return { from: rangeStart, to: rangeEnd };
  }, [wipeScope, wipeDay, anchor, rangeStart, rangeEnd]);

  // How many punches that range holds, so nobody deletes blind.
  const wipeCountQ = useQuery({
    queryKey: [
      "timecards-wipe-count",
      wipeCompanyId,
      wipeWho === "one" ? targetUserId : "all",
      wipeRange.from.toISOString(),
      wipeRange.to.toISOString(),
    ],
    enabled: wipeOpen && !!wipeCompanyId,
    queryFn: async () => {
      let q = supabase
        .from("time_punches")
        .select("id", { count: "exact", head: true })
        .eq("company_id", wipeCompanyId!)
        .gte("at", wipeRange.from.toISOString())
        .lt("at", wipeRange.to.toISOString());
      if (wipeWho === "one" && targetUserId) q = q.eq("user_id", targetUserId);
      const { count, error } = await q;
      if (error) throw error;
      return count ?? 0;
    },
  });

  /**
   * Deleting goes through manager_delete_punch_range: `authenticated` may only
   * read and insert punches, and every removal is recorded with a reason.
   */
  const wipePeriod = useMutation({
    mutationFn: async () => {
      const { data, error } = await supabase.rpc("manager_delete_punch_range", {
        _company: wipeCompanyId!,
        _user: wipeWho === "one" ? (targetUserId ?? null) : null,
        _from: wipeRange.from.toISOString(),
        _to: wipeRange.to.toISOString(),
        _reason: wipeReason.trim(),
      });
      if (error) throw error;
      return (data as unknown as number) ?? 0;
    },
    onSuccess: (n) => {
      setWipeDone(n);
      setWipeUnderstood(false);
      void qc.invalidateQueries({ queryKey: ["timecards"] });
      void qc.invalidateQueries({ queryKey: ["timecards-all"] });
      void qc.invalidateQueries({ queryKey: ["timecards-wipe-count"] });
    },
    onError: (e: Error) => setWipeError(translateRuleMessage(e.message) ?? e.message),
  });

  const grouped = useMemo(() => {
    // By the day each shift was clocked in on: one that runs past midnight is
    // counted whole on its first day, clock-out and all.
    const byDay = groupByShiftDay(punchesQ.data ?? []);
    type Pair = {
      in: Punch;
      out?: Punch;
      unpaidBreakMs: number;
      paidBreakMs: number;
      /** Breaks they came back from early — the shift is flagged, not docked. */
      incompleteBreaks: number;
      /** Break time run past the picked length, which the shift was not charged. */
      overBreakMs: number;
      /** Hours worked inside the position's differential window. */
      diffMs: number;
      /** The automatic meal break taken off this shift — not in unpaidBreakMs. */
      autoMealMs: number;
      /** What the position's rule alone would take off, before any correction. */
      ruleMealMs: number;
      /** Schedule-based overtime in this shift; 0 unless the position counts it that way. */
      overtimeMs: number;
      /** Each punched break's start and end, as the card prints them. */
      breakSpans: BreakSpan[];
    };
    const rows: {
      date: Date;
      punches: Punch[];
      pairs: Pair[];
      totalMs: number;
      unpaidBreakMs: number;
      paidBreakMs: number;
      autoMealMs: number;
      incompleteBreaks: number;
      overBreakMs: number;
      diffMs: number;
      /** Schedule-based overtime for the day; see `@/lib/schedule-overtime`. */
      overtimeMs: number;
    }[] = [];
    let weekTotal = 0;
    let periodDiff = 0;
    let weekUnpaid = 0;
    let weekPaid = 0;
    for (let i = 0; i < days; i++) {
      const d = addDays(rangeStart, i);
      const list = byDay.get(d.toDateString()) ?? [];
      // The hours are counted from the rounded reading of the day, so the
      // times printed on the card are the times that were paid. `list` stays
      // raw: it is what the day editor opens, and a manager correcting a punch
      // must see what the clock recorded.
      const counted = roundPunches(list, cardRules.punch_round_minutes);
      const pairs: Pair[] = [];
      let totalMs = 0;
      let dayUnpaidMs = 0;
      let dayPaidMs = 0;
      let openIn: Punch | null = null;
      let openBreak: Punch | null = null;
      let currentUnpaid = 0;
      let currentPaid = 0;
      let currentShort = 0;
      let currentOver = 0;
      let dayShort = 0;
      let dayOver = 0;
      let dayDiff = 0;
      let dayMeal = 0;
      // A 30 or 60 punched during the shift: no automatic meal break on top.
      let mealPunched = false;
      // Unpaid breaks as charged, for taking them out of the differential.
      let currentBreaks: { startMs: number; ms: number }[] = [];
      let currentSpans: BreakSpan[] = [];
      const openPair = (i: Punch, o?: Punch, diffMs = 0, auto = 0, ruleMeal = 0): Pair => ({
        in: i,
        out: o,
        unpaidBreakMs: currentUnpaid,
        paidBreakMs: currentPaid,
        incompleteBreaks: currentShort,
        overBreakMs: currentOver,
        diffMs,
        autoMealMs: auto,
        ruleMealMs: ruleMeal,
        overtimeMs: 0,
        breakSpans: currentSpans,
      });
      for (const p of counted) {
        if (p.kind === "in") {
          if (openIn) pairs.push(openPair(openIn));
          openIn = p;
          currentUnpaid = 0;
          currentPaid = 0;
          currentShort = 0;
          currentOver = 0;
          currentBreaks = [];
          currentSpans = [];
          openBreak = null;
          mealPunched = false;
        } else if (p.kind === "out") {
          if (openIn) {
            const inMs = new Date(openIn.at).getTime();
            const outMs = new Date(p.at).getTime();
            const gross = outMs - inMs;
            // Same rule as the roster-wide totals (`autoMealMs`).
            const ruleMeal = autoMealMs(gross, currentUnpaid, mealPunched, cardMeal);
            const auto = autoMealMs(
              gross,
              currentUnpaid,
              mealPunched,
              cardMeal,
              mealOverride(openIn.id),
            );
            const net = Math.max(0, gross - currentUnpaid - auto);
            // Placed mid-shift, so it comes out of the differential too.
            const breaks =
              auto > 0 ? [...currentBreaks, { startMs: (inMs + outMs) / 2, ms: auto }] : currentBreaks;
            const diff = diffRule
              ? differentialMs(
                  { inMs, outMs, unpaidBreaks: breaks },
                  diffRule.diff_start,
                  diffRule.diff_end,
                )
              : 0;
            pairs.push(openPair(openIn, p, diff, auto, ruleMeal));
            totalMs += net;
            dayDiff += diff;
            dayMeal += auto;
            currentBreaks = [];
            currentSpans = [];
            dayUnpaidMs += currentUnpaid;
            dayPaidMs += currentPaid;
            dayShort += currentShort;
            dayOver += currentOver;
            openIn = null;
            currentUnpaid = 0;
            currentPaid = 0;
            currentShort = 0;
            currentOver = 0;
            openBreak = null;
          }
        } else if (p.kind === "break_start") {
          if (openIn && !openBreak) {
            openBreak = p;
            if (isMealBreak(p.break_minutes, null)) mealPunched = true;
          }
        } else if (p.kind === "break_end") {
          if (openBreak) {
            const elapsed = new Date(p.at).getTime() - new Date(openBreak.at).getTime();
            if (isMealBreak(openBreak.break_minutes, elapsed)) mealPunched = true;
            // One rule, one place: the same reading the roster-wide totals use.
            const read = readBreak(
              elapsed,
              openBreak.break_minutes,
              cardRules.cap_break_to_length,
              paidMeals,
            );
            if (read.paid) currentPaid += read.countedMs;
            else {
              currentUnpaid += read.countedMs;
              currentBreaks.push({ startMs: new Date(openBreak.at).getTime(), ms: read.countedMs });
            }
            if (read.incomplete) currentShort += 1;
            currentOver += read.overMs;
            currentSpans.push({ startAt: openBreak.at, endAt: p.at, paid: read.paid });
            openBreak = null;
          }
        }
      }
      if (openIn) {
        pairs.push(openPair(openIn));
        dayShort += currentShort;
        dayOver += currentOver;
      }
      rows.push({
        date: d,
        punches: list,
        pairs,
        incompleteBreaks: dayShort,
        overBreakMs: dayOver,
        totalMs,
        unpaidBreakMs: dayUnpaidMs,
        paidBreakMs: dayPaidMs,
        autoMealMs: dayMeal,
        diffMs: dayDiff,
        overtimeMs: 0,
      });
      weekTotal += totalMs;
      periodDiff += dayDiff;
      // The period's unpaid time includes the automatic meal breaks.
      weekUnpaid += dayUnpaidMs + dayMeal;
      weekPaid += dayPaidMs;
    }
    // Schedule-based overtime, over the whole period at once so every clock-in
    // of a shift is judged together. Finished shifts only.
    if (cardRules.schedule_overtime && targetUserId) {
      const done = rows.flatMap((r) => r.pairs.filter((p) => p.out).map((p) => ({ r, p })));
      const ot = scheduleOvertimeMs(
        done.map(({ p }) => {
          const inMs = new Date(p.in.at).getTime();
          const outMs = new Date(p.out!.at).getTime();
          return { inMs, outMs, workedMs: outMs - inMs - p.unpaidBreakMs - p.autoMealMs };
        }),
        scheduledShifts,
        targetUserId,
        cardRules.schedule_ot_threshold_minutes,
      );
      done.forEach(({ r, p }, i) => {
        p.overtimeMs = ot[i];
        r.overtimeMs += ot[i];
      });
    }
    // Paid time per location, by the same rules as the roster-wide view: each
    // shift split at the moves made during it. `splits` is each shift's own
    // split, keyed by its (rounded) clock-in, which is how the pairs read it.
    const person = targetUserId
      ? totalsByPerson(
          punchesQ.data ?? [],
          cardRules.punch_round_minutes,
          cardRules.cap_break_to_length,
          movesQ.data ?? [],
          () => paidMeals,
          () => cardMeal,
          mealOverride,
        ).get(targetUserId)
      : undefined;
    // The same card counted from the real punch times, so the hours actually
    // worked stay on record beside the rounded ones (payroll compliance).
    const rounding = halfHourRoundingOn(cardRules.punch_round_minutes);
    const unrounded =
      rounding && targetUserId
        ? totalsByPerson(
            punchesQ.data ?? [],
            0,
            cardRules.cap_break_to_length,
            movesQ.data ?? [],
            () => paidMeals,
            () => cardMeal,
            mealOverride,
          ).get(targetUserId)
        : undefined;
    const actualWorkedMs =
      weekTotal + (unrounded && person ? unrounded.workedMs - person.workedMs : 0);
    const byLocation = person?.byLocation ?? [];
    const splits = new Map(
      (person?.days ?? []).flatMap((d) => d.spans).map((sp) => [sp.inAt, sp.byLocation] as const),
    );
    // Seven days at a time, for the detailed card's per-week subtotals.
    const weeks: {
      workedMs: number;
      unpaidBreakMs: number;
      paidBreakMs: number;
      diffMs: number;
    }[] = [];
    for (let w = 0; w * 7 < rows.length; w++) {
      const slice = rows.slice(w * 7, w * 7 + 7);
      weeks.push({
        workedMs: slice.reduce((n, r) => n + r.totalMs, 0),
        unpaidBreakMs: slice.reduce((n, r) => n + r.unpaidBreakMs + r.autoMealMs, 0),
        paidBreakMs: slice.reduce((n, r) => n + r.paidBreakMs, 0),
        diffMs: slice.reduce((n, r) => n + r.diffMs, 0),
      });
    }
    return {
      rows,
      weekTotal,
      actualWorkedMs,
      rounding,
      weekUnpaid,
      weekPaid,
      periodDiff,
      byLocation,
      splits,
      weeks,
    };
  }, [
    punchesQ.data,
    movesQ.data,
    targetUserId,
    rangeStart,
    days,
    cardRules.punch_round_minutes,
    cardRules.cap_break_to_length,
    paidMeals,
    diffRule,
    cardMeal,
    mealOverride,
    cardRules.schedule_overtime,
    cardRules.schedule_ot_threshold_minutes,
    scheduledShifts,
  ]);
  /** The period's hours worked away from this person's default location. */
  const awayLocations = awayFromDefault(targetUserId, grouped.byLocation);

  /** The Notes form's day, kept inside the period on screen. */
  const noteFormDay =
    noteDay && noteDay >= periodFirstDay && noteDay <= periodLastDay ? noteDay : periodFirstDay;
  /** Hours worked on each day of the card, by "YYYY-MM-DD". */
  const workedByDay = useMemo(() => {
    const m = new Map<string, number>();
    for (const r of grouped.rows) {
      const k = toDayString(r.date);
      m.set(k, (m.get(k) ?? 0) + r.totalMs);
    }
    return m;
  }, [grouped.rows]);
  /**
   * Each day's pay type: the one picked, else a holiday's — Holiday Worked
   * when they clocked in, Holiday for the scheduled hours when they didn't.
   * A holiday with no shift and no clock-in counts nothing.
   */
  const dayCodes = useMemo(() => {
    const m = new Map(storedDayCodes);
    for (const [day, h] of cardHolidays) {
      if (m.has(day)) continue;
      const worked = (workedByDay.get(day) ?? 0) > 0;
      const scheduled = holidayScheduledHours.get(day) ?? 0;
      if (worked) {
        m.set(day, { id: `holiday:${day}`, day, pay_code: HOLIDAY_WORKED_CODE, hours: null, holiday: h.name });
      } else if (scheduled > 0) {
        m.set(day, {
          id: `holiday:${day}`,
          day,
          pay_code: HOLIDAY_OFF_CODE,
          hours: Math.round(scheduled * 100) / 100,
          holiday: h.name,
        });
      }
    }
    return m;
  }, [storedDayCodes, cardHolidays, workedByDay, holidayScheduledHours]);
  /** The hours a day's pay type counts: what was worked, or what was typed for a day off. */
  const dayCodeHours = (c: DayCode) =>
    c.hours != null ? Number(c.hours) : (workedByDay.get(c.day) ?? 0) / 3_600_000;
  /**
   * Hours per pay code over the period, for the foot of the card: every day's
   * pay type, plus any pay-code notes filed before codes went on the day.
   */
  const codeTotals = useMemo(() => {
    const fromDays = [...dayCodes.values()].flatMap((c) => [
      { kind: "pay_code", pay_code: c.pay_code, hours: dayCodeHours(c) },
      ...(c.extra_code && c.extra_hours != null
        ? [{ kind: "pay_code", pay_code: c.extra_code, hours: Number(c.extra_hours) }]
        : []),
    ]);
    return payCodeTotals([...fromDays, ...notes]).filter((c) => c.hours > 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dayCodes, notes, workedByDay]);
  /**
   * Pay-code hours that are not clock time: hours typed for a day off
   * (Holiday 9.00 hrs) and pay-code notes on days nobody clocked in. Hours
   * coded on a worked day are already in the worked total, so never twice.
   */
  const codedOffMs = useMemo(() => {
    let ms = 0;
    for (const c of dayCodes.values()) {
      if (c.hours != null && !((workedByDay.get(c.day) ?? 0) > 0)) ms += Number(c.hours) * 3_600_000;
      // A second code is always paid on top of whatever was worked.
      if (c.extra_code && c.extra_hours != null) ms += Number(c.extra_hours) * 3_600_000;
    }
    for (const n of notes)
      if (
        n.kind === "pay_code" &&
        n.pay_code &&
        !dayCodes.has(n.note_date) &&
        !((workedByDay.get(n.note_date) ?? 0) > 0)
      )
        ms += Number(n.hours ?? 0) * 3_600_000;
    return ms;
  }, [dayCodes, notes, workedByDay]);
  /** The card's total hours: everything worked plus every pay-coded hour off the clock. */
  const periodTotalMs = grouped.weekTotal + codedOffMs;
  /** A day's pay type as the printed line reads it: "Brevmnt=BV", or "Sick 8.00 hrs" on a day off. */
  const dayCodeText = (day: Date): string | null => {
    const c = dayCodes.get(toDayString(day));
    if (!c) return null;
    const main =
      c.hours != null ? `${c.pay_code} ${Number(c.hours).toFixed(2)} ${t("hrs")}` : c.pay_code;
    return c.extra_code && c.extra_hours != null
      ? `${main} + ${c.extra_code} ${Number(c.extra_hours).toFixed(2)} ${t("hrs")}`
      : main;
  };
  /** Hours under the plain overtime code: reported as Overtime, not on their own line. */
  const overtimeCodedMs = codeTotals
    .filter((c) => isOvertimeCode(c.code))
    .reduce((n, c) => n + c.hours * 3_600_000, 0);
  const codeTotalsText = codeTotals.filter((c) => !isOvertimeCode(c.code)).map((c) => ({
    code: c.code,
    hours: `${c.hours.toFixed(2)} ${t("hrs")}`,
  }));

  /**
   * The period's regular / overtime / double-time split for this card: by the
   * schedule when the position counts overtime that way, otherwise by the
   * daily and weekly hour rules. Never both.
   */
  const periodSplit = useMemo(
    () =>
      cardRules.schedule_overtime
        ? splitBySchedule(
            grouped.rows.map((r) => r.totalMs),
            grouped.rows.map((r) => r.overtimeMs),
          )
        : splitPeriod(
            grouped.rows.map((r) => r.totalMs),
            cardRules,
            period === "week",
          ),
    [grouped.rows, cardRules, period],
  );
  /**
   * What the card reports as regular / overtime / double time: the split
   * above less the hours worked on days with a pay type, which count under
   * their code instead. Regular is only hours worked with no pay type; the
   * total worked still counts every hour.
   */
  const codedWorkedMs = useMemo(
    () => [...dayCodes.keys()].reduce((n, day) => n + (workedByDay.get(day) ?? 0), 0),
    [dayCodes, workedByDay],
  );
  const paySplit = useMemo(() => {
    const s = withoutCodedHours(periodSplit, codedWorkedMs);
    return { ...s, overtimeMs: s.overtimeMs + overtimeCodedMs };
  }, [periodSplit, codedWorkedMs, overtimeCodedMs]);
  const cardOvertimeNote = cardRules.schedule_overtime
    ? scheduleOvertimeNote(cardRules.schedule_ot_threshold_minutes)
    : overtimeNote(cardRules, period === "week");

  // The day asked for from the dashboard, opened once that card has loaded —
  // before then the editor would show the day as having no punches.
  useEffect(() => {
    if (!openDayOnLoad || targetUserId !== selectedUser) return;
    if (!punchesQ.isSuccess || punchesQ.isFetching) return;
    setEditingDay(openDayOnLoad);
    setOpenDayOnLoad(null);
  }, [openDayOnLoad, targetUserId, selectedUser, punchesQ.isSuccess, punchesQ.isFetching]);

  // Managers only: every punch in view that carries coordinates, newest first.
  const locationRows = useMemo(
    () =>
      (punchesQ.data ?? [])
        .filter((p) => p.latitude != null && p.longitude != null)
        .slice()
        .reverse(),
    [punchesQ.data],
  );

  function nav(dir: -1 | 1) {
    setFocusDay((d) => addDays(d, dir * days));
  }

  /**
   * Flattens the same day/shift structure the printed document renders: the
   * date and the day's total sit on the day's first row, extra shifts hang
   * beneath. Kept next to the PDF call so the two can't drift.
   */
  /**
   * "Auto meal break 30m", "Meal break removed" or "Meal break corrected to
   * 15m" for a shift, so a printed card says why its unpaid time is what it
   * is. Null when the shift had nothing automatic.
   */
  function mealNote(p: { in: Punch; autoMealMs: number; ruleMealMs: number }): string | null {
    const corrected = mealAdj.get(p.in.id)?.deduct_minutes;
    if (corrected != null) {
      if (corrected === 0) return p.ruleMealMs > 0 ? t("Meal break removed") : null;
      return t("Meal break corrected to {time}", { time: fmtHours(p.autoMealMs) });
    }
    return p.autoMealMs > 0 ? t("Auto meal break {time}", { time: fmtHours(p.autoMealMs) }) : null;
  }

  /**
   * "Assignment: Patrol · 6h 00m": what the shift was worked on (picked after
   * clocking in) and the hours it came to. Null when none was picked.
   */
  function assignmentText(p: {
    in: Punch;
    out?: Punch;
    unpaidBreakMs: number;
    autoMealMs: number;
  }): string | null {
    const name = p.in.assignment?.trim();
    if (!name) return null;
    if (!p.out) return t("Assignment: {name} (still clocked in)", { name });
    const ms =
      new Date(p.out.at).getTime() -
      new Date(p.in.at).getTime() -
      p.unpaidBreakMs -
      p.autoMealMs;
    return t("Assignment: {name} · {hours}", { name, hours: fmtHours(Math.max(0, ms)) });
  }

  function buildTimecardPdfData() {
    const HOUR = 3_600_000;
    const dec = (ms: number) => (ms / HOUR).toFixed(2);
    /** The detailed card closes each week with a subtotal line. */
    const weekRow = (dayIndex: number) => {
      if (!showWeekTotals || (dayIndex + 1) % 7 !== 0) return [];
      const w = grouped.weeks[Math.floor(dayIndex / 7)];
      if (!w) return [];
      return [
        {
          date: t("Week {n} total", { n: Math.floor(dayIndex / 7) + 1 }),
          clockIn: "",
          clockOut: "",
          unpaid: fmtHours(w.unpaidBreakMs),
          paid: fmtHours(w.paidBreakMs),
          hours: fmtHours(w.workedMs),
          notes: `${dec(w.workedMs)} ${t("hrs")}`,
          subtotal: true,
        },
      ];
    };
    const dayRows = (r: (typeof grouped.rows)[number]) => {
      if (r.pairs.length === 0) {
        return [
          {
            date: fmtDate(r.date),
            clockIn: "—",
            clockOut: "—",
            unpaid: "—",
            paid: "—",
            hours: "0h 00m",
            scheduled: scheduledByDay.get(toDayString(r.date)) ?? undefined,
            notes: [
              dayCodeText(r.date),
              noPunchNote(r.date),
              ...(commentsByDay.get(toDayString(r.date)) ?? []).map(quoted),
            ]
              .filter(Boolean)
              .join(" · "),
          },
        ];
      }
      const off = absenceByDay.get(toDayString(r.date));
      return r.pairs.map((p, i) => ({
        date: i === 0 ? fmtDate(r.date) : "",
        scheduled: i === 0 ? (scheduledByDay.get(toDayString(r.date)) ?? undefined) : undefined,
        clockIn: fmtTime(shownAt(p.in)),
        clockOut: p.out ? fmtTime(shownAt(p.out)) : "—",
        unpaid:
          p.unpaidBreakMs + p.autoMealMs > 0 ? fmtHours(p.unpaidBreakMs + p.autoMealMs) : "—",
        paid: p.paidBreakMs > 0 ? fmtHours(p.paidBreakMs) : "—",
        unpaidTimes: detailed
          ? breakTimes(p.breakSpans, false).join("\n") || undefined
          : undefined,
        paidTimes: detailed
          ? breakTimes(p.breakSpans, true).join("\n") || undefined
          : undefined,
        hours: i === 0 ? fmtHours(r.totalMs) : "",
        notes: [
          i === 0 ? dayCodeText(r.date) : null,
          i === 0 && off ? absenceLabel(off) : null,
          assignmentText(p),
          mealNote(p),
          ...(i === 0 ? (commentsByDay.get(toDayString(r.date)) ?? []).map(quoted) : []),
          // Location is not repeated per shift: the card's foot totals it.
          lateText(p.in.id),
          diffRule && p.diffMs > 0 ? `${diffRule.diff_label} ${fmtHours(p.diffMs)}` : null,
          !p.out ? t("Still clocked in") : null,
          // Where someone punched from is a manager's business; an employee's
          // own timecard is about their hours.
          isManager && (!p.in.within_geofence || (p.out && !p.out.within_geofence))
            ? t("Off-site punch")
            : null,
        ]
          .filter(Boolean)
          .join(" · "),
      }));
    };
    const rows = grouped.rows.flatMap((r, dayIndex) => [...dayRows(r), ...weekRow(dayIndex)]);

    const { regularMs, overtimeMs, doubleTimeMs } = paySplit;
    const lastDay = addDays(rangeEnd, -1);

    return {
      companyName: employeeCompanyName,
      employeeName,
      position: employeePosition,
      periodLabel: period === "week" ? t("Weekly") : t("Bi-weekly"),
      title: detailed ? t("Detailed time card") : t("Employee timecard"),
      notes: detailed
        ? notes.map((n) => ({
            date: fmtDate(fromDayString(n.note_date)),
            type: noteKindLabel(n),
            hours: noteHoursText(n),
            note: noteBody(n),
            author: n.author_name || "—",
            created: new Date(n.created_at).toLocaleString(localeTag(), {
              month: "short",
              day: "numeric",
              year: "numeric",
              hour: "numeric",
              minute: "2-digit",
            }),
          }))
        : null,
      codeTotals: codeTotalsText,
      rangeLabel: `${rangeStart.toLocaleDateString(localeTag(), { month: "long", day: "numeric", year: "numeric" })} – ${lastDay.toLocaleDateString(localeTag(), { month: "long", day: "numeric", year: "numeric" })}`,
      daysWorked: grouped.rows.filter((r) => r.pairs.length > 0).length,
      rows,
      totals: {
        unpaid: fmtHours(grouped.weekUnpaid),
        paid: fmtHours(grouped.weekPaid),
        worked: fmtHours(periodTotalMs),
        workedDecimal: dec(periodTotalMs),
      },
      regular: fmtHours(regularMs),
      regularDecimal: dec(regularMs),
      overtime: overtimeMs > 0 ? fmtHours(overtimeMs) : null,
      overtimeDecimal: overtimeMs > 0 ? dec(overtimeMs) : null,
      doubleTime: doubleTimeMs > 0 ? fmtHours(doubleTimeMs) : null,
      doubleTimeDecimal: doubleTimeMs > 0 ? dec(doubleTimeMs) : null,
      differential:
        diffRule && grouped.periodDiff > 0
          ? {
              label: diffRule.diff_label,
              hours: fmtHours(grouped.periodDiff),
              decimal: dec(grouped.periodDiff),
            }
          : null,
      byLocation: awayLocations.map((l) => ({
        name: locationName(l.locationId),
        hours: fmtHours(l.workedMs),
        decimal: dec(l.workedMs),
      })),
      overtimeNote: cardOvertimeNote,
      absences: absenceSummary.map((a) => ({ label: a.label, days: daysText(a.days) })),
      roundNote: `${grouped.rounding ? t("Punch times shown as recorded. Hours count clock-in and clock-out rounded to the half hour; actual hours worked: {hours}.", { hours: dec(grouped.actualWorkedMs) }) : t("Punch times shown as recorded.")} ${t("Unpaid break time is deducted from hours worked; paid break time is not.")}`,
      filename: `${detailed ? "detailed-timecard" : "timecard"}-${employeeName.replace(/[^\w.-]+/g, "-").replace(/^-|-$/g, "")}-${rangeStart.toISOString().slice(0, 10)}.pdf`,
      employeeSignature,
    };
  }

  async function downloadTimecard() {
    setSavingPdf(true);
    try {
      const { downloadTimecardPdf } = await import("@/lib/pdf");
      await downloadTimecardPdf(buildTimecardPdfData());
    } finally {
      setSavingPdf(false);
    }
  }

  if (loading) return <div className="text-sm text-muted-foreground">{t("Loading…")}</div>;
  // A super admin has no company of their own but can read every timecard.
  if (!company && !isSuperAdmin)
    return (
      <div className="text-sm text-muted-foreground">{t("Join a company to view timecards.")}</div>
    );

  // Whose card is on screen — the roster row when a manager has picked someone,
  // otherwise the signed-in user's own profile.
  const viewing = roster.find((m) => m.id === targetUserId);
  const isSelf = targetUserId === user?.id;
  const employeeName =
    (isSelf ? profile?.full_name : viewing?.full_name) ||
    viewing?.full_name ||
    user?.email ||
    t("Employee");
  const employeePosition = isSelf ? (myPosition ?? viewing?.position) : viewing?.position;
  // The printed header names the employee's company, which for a super admin is
  // whichever company the person they picked belongs to — not their own.
  const employeeCompanyName =
    (isSelf
      ? company?.name
      : (companiesQ.data ?? []).find((c) => c.id === viewing?.company_id)?.name) ??
    company?.name ??
    "Scheduling Pilot";

  /** The paper card, once: what the printer gets and what Preview shows. */
  const printableProps: PrintableTimecardProps = {
    format,
    weekTotals: showWeekTotals ? grouped.weeks : [],
    notes: notes.map((n) => ({
      day: n.note_date,
      type: noteKindLabel(n),
      hours: noteHoursText(n),
      note: noteBody(n),
      author: n.author_name,
      createdAt: n.created_at,
    })),
    codeTotals: codeTotalsText,
    companyName: employeeCompanyName,
    employeeName,
    position: employeePosition,
    periodLabel: period === "week" ? t("Weekly") : t("Bi-weekly"),
    rangeStart,
    rangeEnd,
    absences: absenceSummary.map((a) => ({ label: a.label, days: daysText(a.days) })),
    days: grouped.rows.map((r) => ({
      date: r.date,
      totalMs: r.totalMs,
      absence: absenceByDay.has(toDayString(r.date))
        ? absenceLabel(absenceByDay.get(toDayString(r.date))!)
        : null,
      // The day's pay type leads the line, then the supervisor's comments.
      comments: [
        ...(dayCodeText(r.date) ? [dayCodeText(r.date)!] : []),
        ...r.pairs.map(assignmentText).filter((x): x is string => !!x),
        ...(commentsByDay.get(toDayString(r.date)) ?? []).map(quoted),
      ],
      emptyNote: r.pairs.length === 0 ? noPunchNote(r.date) : null,
      scheduled: scheduledByDay.get(toDayString(r.date)) ?? null,
      pairs: r.pairs.map((p) => ({
        inAt: shownAt(p.in),
        outAt: p.out ? shownAt(p.out) : null,
        unpaidBreakMs: p.unpaidBreakMs + p.autoMealMs,
        paidBreakMs: p.paidBreakMs,
        unpaidBreakTimes: detailed
          ? breakTimes(p.breakSpans, false)
          : [],
        paidBreakTimes: detailed ? breakTimes(p.breakSpans, true) : [],
        offSite: isManager && (!p.in.within_geofence || (!!p.out && !p.out.within_geofence)),
        late: lateText(p.in.id),
        diff: diffRule && p.diffMs > 0 ? `${diffRule.diff_label} ${fmtHours(p.diffMs)}` : null,
        meal: mealNote(p),
      })),
    })),
    totals: {
      workedMs: periodTotalMs,
      unpaidBreakMs: grouped.weekUnpaid,
      paidBreakMs: grouped.weekPaid,
    },
    split: paySplit,
    differential:
      diffRule && grouped.periodDiff > 0
        ? { label: diffRule.diff_label, ms: grouped.periodDiff }
        : null,
    byLocation: awayLocations.map((l) => ({ name: locationName(l.locationId), ms: l.workedMs })),
    overtimeNote: cardOvertimeNote,
    roundedActualMs: grouped.rounding ? grouped.actualWorkedMs : null,
    formatTime: (iso) => fmtTime(iso),
    formatHours: fmtHours,
    employeeSignature,
  };

  return (
    <>
      <PrintableTimecard {...printableProps} />

      {/* The same page the printer gets, on screen. Hidden from print itself so
          printing with it open still yields one copy. */}
      <Dialog open={!!commentDay} onOpenChange={(o) => !o && setCommentDay(null)}>
        <DialogContent data-print-hide className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Comments")}</DialogTitle>
            <DialogDescription>
              {employeeName}
              {commentDay ? ` · ${fmtDate(fromDayString(commentDay))}` : ""}
            </DialogDescription>
          </DialogHeader>
          {commentDay && (commentsByDay.get(commentDay) ?? []).length > 0 && (
            <ul className="divide-y divide-border rounded-md border border-border text-sm">
              {(commentsByDay.get(commentDay) ?? []).map((n) => (
                <li key={n.id} className="flex items-start gap-2 px-3 py-2">
                  <div className="min-w-0 flex-1">
                    <p className="whitespace-pre-wrap break-words text-foreground">{n.note}</p>
                    <p className="mt-0.5 text-xs text-muted-foreground">
                      {n.author_name || "—"} ·{" "}
                      {new Date(n.created_at).toLocaleString(localeTag(), {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                    </p>
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-muted-foreground hover:text-destructive"
                    disabled={deleteNote.isPending}
                    onClick={() => deleteNote.mutate(n.id)}
                    aria-label={t("Delete note")}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              if (commentText.trim() && commentDay)
                addNote.mutate({ kind: "day", day: commentDay, text: commentText });
            }}
          >
            <Label htmlFor="day-comment" className="text-xs">
              {t("Add a comment")}
            </Label>
            <Textarea
              id="day-comment"
              rows={3}
              maxLength={1000}
              placeholder={t("e.g. Covered the downtown route; left early with approval")}
              value={commentText}
              onChange={(e) => setCommentText(e.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {t(
                "Comments show on this day of the time card, on screen and printed. The employee can read them.",
              )}
            </p>
            {noteErr && <p className="text-xs text-destructive">{noteErr}</p>}
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setCommentDay(null)}>
                {t("Close")}
              </Button>
              <Button type="submit" disabled={!commentText.trim() || addNote.isPending}>
                {addNote.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                {t("Add comment")}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={!!absenceDay} onOpenChange={(o) => !o && setAbsenceDay(null)}>
        <DialogContent data-print-hide className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("Mark an absence")}</DialogTitle>
            <DialogDescription>
              {employeeName}
              {absenceDay ? ` · ${fmtDate(fromDayString(absenceDay))}` : ""}
            </DialogDescription>
          </DialogHeader>
          {absenceDay &&
          (absenceByDay.has(absenceDay) || pendingAbsenceByDay.has(absenceDay)) ? (
            (() => {
              const a = absenceByDay.get(absenceDay) ?? pendingAbsenceByDay.get(absenceDay)!;
              const pending = a.status !== "approved";
              const adminViewer = primaryRole === "company_admin" || isSuperAdmin;
              // A supervisor can withdraw a pending one they marked (the
              // server checks it was theirs); approved time off is an admin's.
              const canRemove = adminViewer || pending;
              return (
                <div className="space-y-3 text-sm">
                  <p>
                    <span className="font-medium">{absenceLabel(a)}</span>{" "}
                    <span className="text-muted-foreground">
                      {a.start_date === a.end_date
                        ? fmtDate(fromDayString(a.start_date))
                        : `${fmtDate(fromDayString(a.start_date))} – ${fmtDate(fromDayString(a.end_date))}`}
                    </span>
                  </p>
                  {a.note && <p className="text-muted-foreground">{a.note}</p>}
                  {pending && (
                    <p className="rounded-md bg-amber-50 px-3 py-2 text-xs text-amber-900 dark:bg-amber-500/10 dark:text-amber-200">
                      {t(
                        "Waiting for final approval. It doesn't count on the time card, and no shifts are opened, until an admin approves it.",
                      )}
                    </p>
                  )}
                  <p className="text-xs text-muted-foreground">
                    {!canRemove
                      ? t("Only an admin can remove time off that has been approved.")
                      : pending
                        ? t("Withdrawing it takes it out of the approval queue.")
                        : t(
                            "Removing it takes every day of it off the time card. Shifts it opened stay open.",
                          )}
                  </p>
                  {absenceErr && <p className="text-xs text-destructive">{absenceErr}</p>}
                  <DialogFooter>
                    <Button variant="outline" onClick={() => setAbsenceDay(null)}>
                      {t("Close")}
                    </Button>
                    {canRemove && (
                      <Button
                        variant="destructive"
                        disabled={removeAbsence.isPending}
                        onClick={() => removeAbsence.mutate(a.id)}
                      >
                        {removeAbsence.isPending && (
                          <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        )}
                        {pending ? t("Withdraw") : t("Remove absence")}
                      </Button>
                    )}
                  </DialogFooter>
                </div>
              );
            })()
          ) : (
            <form
              className="space-y-3"
              onSubmit={(e) => {
                e.preventDefault();
                recordAbsence.mutate();
              }}
            >
              <div className="space-y-1">
                <Label htmlFor="absence-kind">{t("Type")}</Label>
                <select
                  id="absence-kind"
                  className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm"
                  value={absenceKind}
                  onChange={(e) => setAbsenceKind(e.target.value)}
                >
                  {ABSENCE_KINDS.map((k) => (
                    <option key={k} value={k}>
                      {t(ABSENCE_LABEL[k])}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor="absence-end">{t("Through")}</Label>
                <Input
                  id="absence-end"
                  type="date"
                  min={absenceDay ?? undefined}
                  value={absenceEnd}
                  onChange={(e) => setAbsenceEnd(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">
                  {t("Leave it on the same day for a single day off.")}
                </p>
              </div>
              <div className="space-y-1">
                <Label htmlFor="absence-note">{t("Note (optional)")}</Label>
                <Textarea
                  id="absence-note"
                  rows={2}
                  maxLength={500}
                  placeholder={t("e.g. Called in sick at 7am")}
                  value={absenceNote}
                  onChange={(e) => setAbsenceNote(e.target.value)}
                />
              </div>
              <p className="text-xs text-muted-foreground">
                {t(
                  "It is approved right away and shows on the Time off page too. Any upcoming shifts on these days become open shifts.",
                )}
              </p>
              {absenceErr && <p className="text-xs text-destructive">{absenceErr}</p>}
              <DialogFooter>
                <Button type="button" variant="outline" onClick={() => setAbsenceDay(null)}>
                  {t("Cancel")}
                </Button>
                <Button type="submit" disabled={recordAbsence.isPending}>
                  {recordAbsence.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  {t("Save")}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={previewOpen} onOpenChange={setPreviewOpen}>
        {/* The header stays put and only the page scrolls, so the window's
            close button (drawn over the header) never scrolls away. */}
        <DialogContent
          data-print-hide
          className="flex max-h-[92vh] max-w-[8.5in] flex-col gap-0 overflow-hidden p-0"
        >
          <DialogHeader className="flex shrink-0 flex-row items-center justify-between gap-2 space-y-0 border-b border-border bg-background px-4 py-3 pr-12">
            <div>
              <DialogTitle>{t("Preview")}</DialogTitle>
              <DialogDescription>
                {detailed ? t("Detailed time card") : t("Simple time card")} ·{" "}
                {period === "week" ? t("Weekly") : t("Bi-weekly")}
              </DialogDescription>
            </div>
            {!isNativeApp() && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  // Close first: the browser prints what is on the page, and
                  // the window would otherwise sit over the card.
                  setPreviewOpen(false);
                  setTimeout(() => window.print(), 150);
                }}
              >
                <Printer className="mr-2 h-4 w-4" />
                {t("Print")}
              </Button>
            )}
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto bg-neutral-200 p-3 sm:p-6">
            <div className="mx-auto bg-white p-4 shadow-md sm:p-[0.5in]">
              <PrintableTimecard {...printableProps} onScreen />
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <div data-print-hide className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold text-foreground">{t("Timecards")}</h1>
            <p className="text-sm text-muted-foreground">
              {period === "week" ? t("Weekly totals") : t("Bi-weekly totals")} ·{" "}
              {fmtDate(rangeStart)} – {fmtDate(addDays(rangeEnd, -1))}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <Link to="/timeclock">
                <Clock className="mr-2 h-4 w-4" />
                {t("Time clock")}
              </Link>
            </Button>
            {/* Both produce the same document — see PrintableTimecard. Print goes
              through the browser dialog (where Save as PDF lives); Download
              saves the same page as a self-contained file. */}
            {/* The apps' web view cannot print; their Download PDF opens the share
              sheet, which has Print in it. */}
            <Button
              variant="outline"
              size="sm"
              onClick={() => setPreviewOpen(true)}
              title={t("See the time card as it will print")}
            >
              <Eye className="mr-2 h-4 w-4" />
              {t("Preview")}
            </Button>
            {!isNativeApp() && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => window.print()}
                title={t("Send to a printer, or choose “Save as PDF”")}
              >
                <Printer className="mr-2 h-4 w-4" />
                {t("Print")}
              </Button>
            )}
            {canEditCard && (
              <Button
                variant="outline"
                size="sm"
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={() => {
                  setWipeError(null);
                  setWipeUnderstood(false);
                  setWipeDone(null);
                  setWipeReason("");
                  setWipeWho(viewingAll ? "all" : "one");
                  setWipeScope("period");
                  setWipeOpen(true);
                }}
                title={t("Delete timecards for a day, this period, or the whole month")}
              >
                <Trash2 className="mr-2 h-4 w-4" />
                {t("Delete timecards")}
              </Button>
            )}
            <Button
              size="sm"
              onClick={downloadTimecard}
              disabled={savingPdf}
              title={t("Saves a PDF straight to your downloads")}
            >
              {savingPdf ? (
                <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              ) : (
                <Download className="mr-2 h-4 w-4" />
              )}
              {t("Download PDF")}
            </Button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3">
          <div
            className="inline-flex rounded-md border border-border p-0.5"
            role="group"
            aria-label={t("Time card format")}
          >
            <button
              className={`px-3 py-1 text-xs font-medium rounded ${!detailed ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
              onClick={() => setFormat("simple")}
              aria-pressed={!detailed}
              title={t("Weekly or bi-weekly hours, as a plain list")}
            >
              {t("Simple time card")}
            </button>
            <button
              className={`px-3 py-1 text-xs font-medium rounded ${detailed ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
              onClick={() => setFormat("detailed")}
              aria-pressed={detailed}
              title={t("Adds a notes section, and a total for each week on a bi-weekly card")}
            >
              {t("Detailed time card")}
            </button>
          </div>
          <div className="inline-flex rounded-md border border-border p-0.5">
            <button
              className={`px-3 py-1 text-xs font-medium rounded ${period === "week" ? "bg-primary text-primary-foreground" : "text-muted-foreground"} disabled:opacity-40`}
              onClick={() => setPeriod("week")}
            >
              {t("Weekly")}
            </button>
            <button
              className={`px-3 py-1 text-xs font-medium rounded ${period === "biweek" ? "bg-primary text-primary-foreground" : "text-muted-foreground"}`}
              onClick={() => setPeriod("biweek")}
            >
              {t("Bi-weekly")}
            </button>
          </div>
          <div className="ml-auto flex items-center gap-2">
            <Button
              variant="outline"
              size="icon"
              onClick={() => nav(-1)}
              aria-label={t("Previous")}
            >
              <ChevronLeft className="h-4 w-4" />
            </Button>
            <Button variant="outline" size="sm" onClick={() => setFocusDay(new Date())}>
              {period === "week" ? t("This week") : t("This 2-week")}
            </Button>
            <Button variant="outline" size="icon" onClick={() => nav(1)} aria-label={t("Next")}>
              <ChevronRight className="h-4 w-4" />
            </Button>
          </div>
          {isManager && (
            <div className="flex w-full items-center gap-2 border-t border-border pt-3 sm:w-auto sm:border-0 sm:pt-0">
              <Users className="h-4 w-4 shrink-0 text-muted-foreground" />
              <label
                htmlFor="timecard-employee"
                className="shrink-0 text-sm font-medium text-foreground"
              >
                {t("Employee")}
              </label>
              <select
                id="timecard-employee"
                className="min-w-[12rem] flex-1 rounded-md border border-border bg-background px-2 py-1.5 text-sm"
                value={selectedUser}
                onChange={(e) => setSelectedUser(e.target.value)}
              >
                <option value="all">{t("All employees")}</option>
                {!isSuperAdmin && (
                  <option value="me">
                    {t("Me ({name})", { name: profile?.full_name || user?.email || "" })}
                  </option>
                )}
                {roster
                  .filter((m) => m.id !== user?.id)
                  .map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.full_name || t("Unnamed")}
                    </option>
                  ))}
              </select>
            </div>
          )}
        </div>

        {/* A failed query used to render as an ordinary empty timecard, which is
          indistinguishable from an employee who simply didn't work. Say so. */}
        {(rosterQ.error || punchesQ.error) && (
          <div className="flex items-start gap-3 rounded-xl border border-destructive/40 bg-destructive/10 p-4 text-sm text-destructive">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <div>
              <p className="font-medium">{t("Couldn't load this timecard")}</p>
              <p className="mt-0.5">{((rosterQ.error ?? punchesQ.error) as Error).message}</p>
            </div>
          </div>
        )}

        {isManager && !rosterQ.isLoading && !rosterQ.error && roster.length <= 1 && (
          <div className="flex items-start gap-3 rounded-xl border border-amber-300 dark:border-amber-500/40 bg-amber-50 dark:bg-amber-500/10 p-4 text-sm text-amber-900 dark:text-amber-200">
            <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0" />
            <p>
              {t(
                "You're the only person on this company's roster, so there are no other timecards to open. Add employees from the",
              )}{" "}
              <Link to="/employees" className="underline">
                {t("Employees")}
              </Link>
              {t(" page.")}
            </p>
          </div>
        )}

        {/* Everyone at once: one line per person for the period on screen. */}
        {viewingAll && (
          <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
              <h2 className="font-semibold text-foreground">
                {t("All employees")} · {fmtDate(rangeStart)} – {fmtDate(addDays(rangeEnd, -1))}
              </h2>
              <div className="flex items-center gap-3">
                {everyone.some((r) => r.cardCount > 0) && (
                  <button
                    type="button"
                    className="text-xs font-medium text-primary hover:underline"
                    onClick={() =>
                      setExpanded((e) =>
                        e.length > 0
                          ? []
                          : everyone.filter((r) => r.cardCount > 0).map((r) => r.id),
                      )
                    }
                  >
                    {expanded.length > 0 ? t("Collapse all") : t("Expand all")}
                  </button>
                )}
                {allQ.isLoading && (
                  <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                )}
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[820px] text-sm">
                <thead>
                  <tr className="bg-muted/30 text-xs uppercase tracking-wide text-muted-foreground">
                    <th className="px-4 py-2 text-left font-medium">{t("Date")}</th>
                    <th className="px-3 py-2 text-left font-medium">{t("Time card")}</th>
                    <th className="px-3 py-2 text-right font-medium">{t("Actual hours")}</th>
                    <th className="px-3 py-2 text-right font-medium">{t("Total paid hours")}</th>
                    <th className="px-3 py-2 text-right font-medium">{t("Regular hours")}</th>
                    <th className="px-3 py-2 text-right font-medium">{t("OT hours")}</th>
                    <th className="px-3 py-2 text-right font-medium">{t("Double time")}</th>
                    <th className="px-3 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {everyone.map((r, rowIndex) => {
                    const open = expanded.includes(r.id);
                    // Every other person is banded, and their expanded time
                    // cards carry the same band, so one person's days never
                    // read as belonging to the name above them. A shadow under
                    // the row cannot do this job: the next row paints its own
                    // background straight over it.
                    const banded = rowIndex % 2 === 1;
                    return (
                      <Fragment key={r.id}>
                        <tr
                          className={`border-t border-border ${banded ? "bg-muted/40" : "bg-card"}`}
                        >
                          <td className="px-4 py-2">
                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                disabled={r.cardCount === 0}
                                onClick={() =>
                                  setExpanded((e) =>
                                    e.includes(r.id) ? e.filter((x) => x !== r.id) : [...e, r.id],
                                  )
                                }
                                aria-expanded={open}
                                aria-label={
                                  open
                                    ? t("Hide {name}'s time cards", { name: r.name })
                                    : t("Show {name}'s time cards", { name: r.name })
                                }
                                className="rounded p-0.5 text-muted-foreground hover:bg-muted disabled:opacity-30"
                              >
                                <ChevronDown
                                  className={`h-4 w-4 transition-transform ${open ? "" : "-rotate-90"}`}
                                />
                              </button>
                              <span className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-primary-soft text-[11px] font-semibold text-primary">
                                {initials(r.name)}
                              </span>
                              <div>
                                <div className="font-medium text-foreground">{r.name}</div>
                                {r.position && (
                                  <div className="text-xs text-muted-foreground">{r.position}</div>
                                )}
                                {awayFromDefault(r.id, r.byLocation).length > 0 && (
                                  <div className="flex items-center gap-1 text-xs text-muted-foreground">
                                    <MapPin className="h-3 w-3 shrink-0" />
                                    {byLocationText(awayFromDefault(r.id, r.byLocation))}
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="px-3 py-2 font-medium text-foreground">
                            {r.cardCount === 0
                              ? "—"
                              : r.cardCount === 1
                                ? t("1 time card")
                                : t("{n} time cards", { n: r.cardCount })}
                          </td>
                          <td className="px-3 py-2 text-right font-medium text-foreground">
                            {fmtDecimal(r.grossMs)}
                          </td>
                          <td className="px-3 py-2 text-right font-medium text-foreground">
                            {fmtDecimal(r.workedMs)}
                          </td>
                          <td className="px-3 py-2 text-right text-foreground">
                            {fmtDecimal(r.regularMs)}
                          </td>
                          <td
                            className={`px-3 py-2 text-right ${r.overtimeMs > 0 ? "font-medium text-amber-700 dark:text-amber-300" : "text-muted-foreground"}`}
                          >
                            {fmtDecimal(r.overtimeMs)}
                          </td>
                          <td
                            className={`px-3 py-2 text-right ${r.doubleTimeMs > 0 ? "font-medium text-destructive" : "text-muted-foreground"}`}
                          >
                            {fmtDecimal(r.doubleTimeMs)}
                          </td>
                          <td className="px-3 py-2 text-right">
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setSelectedUser(r.id)}
                            >
                              {t("Open")}
                            </Button>
                          </td>
                        </tr>

                        {open &&
                          r.days.map((d) =>
                            d.spans.map((span, i) => (
                              <tr
                                key={`${d.key}-${span.inAt}`}
                                className={`border-t border-border/50 ${banded ? "bg-muted/60" : "bg-muted/25"}`}
                              >
                                <td className="py-1.5 pl-14 pr-4 text-muted-foreground">
                                  {i === 0 ? fmtDayShort(d.date) : ""}
                                </td>
                                <td className="px-3 py-1.5 text-foreground">
                                  {fmtTime(span.shownInAt)}
                                  {" – "}
                                  {span.outAt ? (
                                    fmtTime(span.shownOutAt!)
                                  ) : (
                                    <span className="text-warning-foreground">
                                      {t("still clocked in")}
                                    </span>
                                  )}
                                  {shiftPlaces(r.id, span.byLocation) && (
                                    <span className="ml-2 text-xs text-muted-foreground">
                                      · {shiftPlaces(r.id, span.byLocation)}
                                    </span>
                                  )}
                                </td>
                                <td className="px-3 py-1.5 text-right text-muted-foreground">
                                  {fmtDecimal(span.grossMs)}
                                </td>
                                <td className="px-3 py-1.5 text-right text-muted-foreground">
                                  {fmtDecimal(span.workedMs)}
                                </td>
                                <td className="px-3 py-1.5" colSpan={4} />
                              </tr>
                            )),
                          )}
                      </Fragment>
                    );
                  })}
                  {everyone.length === 0 && !allQ.isLoading && (
                    <tr>
                      <td colSpan={8} className="px-4 py-6 text-center text-muted-foreground">
                        {t("No punches for this period.")}
                      </td>
                    </tr>
                  )}
                </tbody>
                {everyone.length > 0 && (
                  <tfoot>
                    <tr className="border-t border-border bg-muted/30 font-medium text-foreground">
                      <td className="px-4 py-2">{t("Totals")}</td>
                      <td className="px-3 py-2">
                        {t("{n} time cards", { n: everyone.reduce((n, r) => n + r.cardCount, 0) })}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {fmtDecimal(everyone.reduce((n, r) => n + r.grossMs, 0))}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {fmtDecimal(everyone.reduce((n, r) => n + r.workedMs, 0))}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {fmtDecimal(everyone.reduce((n, r) => n + r.regularMs, 0))}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {fmtDecimal(everyone.reduce((n, r) => n + r.overtimeMs, 0))}
                      </td>
                      <td className="px-3 py-2 text-right">
                        {fmtDecimal(everyone.reduce((n, r) => n + r.doubleTimeMs, 0))}
                      </td>
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
            {everyone.some((r) => awayFromDefault(r.id, r.byLocation).length > 0) && (
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-4 py-2 text-sm">
                <span className="flex items-center gap-1.5 font-medium text-foreground">
                  <MapPin className="h-4 w-4 text-muted-foreground" />
                  {t("Paid hours by location")}
                </span>
                {everyoneByLocation.map((l) => (
                  <span key={l.locationId ?? "none"} className="text-muted-foreground">
                    {locationName(l.locationId)}{" "}
                    <span className="font-medium text-foreground">{fmtDecimal(l.workedMs)}</span>
                  </span>
                ))}
              </div>
            )}
            <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
              {t(
                "Actual hours is time on the clock. Total paid hours is the same less unpaid breaks, and splits into regular, overtime and double time.",
              )}
            </p>
          </div>
        )}

        {!viewingAll && (
          <>
            <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
              <div
                className={`grid ${showDayActions ? "grid-cols-[1fr_2fr_1fr_auto]" : "grid-cols-[1fr_2fr_1fr]"} border-b border-border bg-muted/30 px-4 py-2 text-xs font-medium uppercase tracking-wide text-muted-foreground`}
              >
                <div>{t("Date")}</div>
                <div>{t("Punches")}</div>
                <div className="text-right">{t("Hours")}</div>
                {showDayActions && <div className="w-28 text-right">{t("Edit")}</div>}
              </div>
              {!punchesQ.isLoading && !punchesQ.error && (punchesQ.data ?? []).length === 0 && (
                <div className="border-b border-border px-4 py-6 text-center text-sm text-muted-foreground">
                  {t("No punches for")}{" "}
                  <span className="font-medium text-foreground">{employeeName}</span>{" "}
                  {t("between {from} and {to}.", {
                    from: fmtDate(rangeStart),
                    to: fmtDate(addDays(rangeEnd, -1)),
                  })}
                  {canEditCard && " " + t("Use Edit on a day to add one.")}
                </div>
              )}
              {dayCodeErr && (
                <p className="border-b border-border bg-destructive/10 px-4 py-2 text-sm text-destructive">
                  {dayCodeErr}
                </p>
              )}
              {canEditCard && dayCodesMissing && (
                <p className="border-b border-border bg-muted/30 px-4 py-2 text-xs text-muted-foreground">
                  {t(
                    "Day pay types aren't set up on the server yet. Ask your administrator to apply the timecard day pay codes update.",
                  )}
                </p>
              )}
              {grouped.rows.map((r, dayIndex) => (
                <Fragment key={r.date.toISOString()}>
                  <div
                    className={`grid ${showDayActions ? "grid-cols-[1fr_2fr_1fr_auto]" : "grid-cols-[1fr_2fr_1fr]"} items-start gap-2 border-b border-border px-4 py-3 text-sm last:border-0`}
                  >
                    <div>
                      <div className="font-medium text-foreground">{fmtDate(r.date)}</div>
                      {scheduledByDay.has(toDayString(r.date)) && (
                        <div className="mt-0.5 flex items-start gap-1 text-[11px] text-muted-foreground">
                          <CalendarClock className="mt-px h-3 w-3 shrink-0" />
                          <span>{scheduledByDay.get(toDayString(r.date))}</span>
                        </div>
                      )}
                      <DayPayType
                        day={toDayString(r.date)}
                        dateLabel={fmtDate(r.date)}
                        code={dayCodes.get(toDayString(r.date)) ?? null}
                        worked={r.totalMs > 0}
                        lists={payCodes.lists}
                        canEdit={canEditCard && !dayCodesMissing}
                        canExtra={!extraCodesMissing}
                        suggestExtraHours={
                          cardHolidays.has(toDayString(r.date))
                            ? Math.max(
                                0,
                                (holidayScheduledHours.get(toDayString(r.date)) ?? 0) -
                                  r.totalMs / 3_600_000,
                              )
                            : 0
                        }
                        busy={setDayCode.isPending}
                        onChange={(code, hours) =>
                          setDayCode.mutate({ day: toDayString(r.date), code, hours })
                        }
                        onExtraChange={(extra) => {
                          const c = dayCodes.get(toDayString(r.date));
                          if (!c) return;
                          // A holiday's code isn't saved until now; it goes in with the second code.
                          setDayCode.mutate({
                            day: toDayString(r.date),
                            code: c.pay_code,
                            hours: c.hours ?? null,
                            extra,
                          });
                        }}
                      />
                    </div>
                    <div className="space-y-1">
                      {absenceByDay.has(toDayString(r.date)) && (
                        <AbsenceBadge
                          absence={absenceByDay.get(toDayString(r.date))!}
                          label={absenceLabel(absenceByDay.get(toDayString(r.date))!)}
                        />
                      )}
                      {!absenceByDay.has(toDayString(r.date)) &&
                        pendingAbsenceByDay.has(toDayString(r.date)) && (
                          <AbsenceBadge
                            absence={pendingAbsenceByDay.get(toDayString(r.date))!}
                            label={t("{kind} · awaiting approval", {
                              kind: absenceLabel(pendingAbsenceByDay.get(toDayString(r.date))!),
                            })}
                            pending
                          />
                        )}
                      {r.pairs.length === 0 &&
                        !absenceByDay.has(toDayString(r.date)) &&
                        !pendingAbsenceByDay.has(toDayString(r.date)) && (
                        <span className="text-muted-foreground">—</span>
                      )}
                      {r.pairs.map((p, i) => (
                        <div key={i} className="flex items-center gap-2">
                          {/* The detailed card shows a late clock-in in red: the
                              actual time stays as recorded, only its color says late. */}
                          <span
                            className={`rounded px-1.5 py-0.5 text-xs font-medium ${
                              detailed && lateness.get(p.in.id)?.late
                                ? "bg-red-100 text-red-700 ring-1 ring-red-300 dark:bg-red-500/15 dark:text-red-300 dark:ring-red-500/40"
                                : "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
                            }`}
                          >
                            {t("IN")} {fmtTime(shownAt(p.in))}
                          </span>
                          {p.out ? (
                            <span className="rounded bg-blue-100 dark:bg-blue-500/15 px-1.5 py-0.5 text-xs font-medium text-blue-700 dark:text-blue-300">
                              {t("OUT")} {fmtTime(shownAt(p.out))}
                              {/* Set ahead by a manager: still on the clock until then. */}
                              {new Date(p.out.at).getTime() > Date.now() && ` · ${t("scheduled")}`}
                            </span>
                          ) : (
                            <span className="rounded bg-amber-100 dark:bg-amber-500/15 px-1.5 py-0.5 text-xs font-medium text-amber-700 dark:text-amber-300">
                              {t("Still clocked in")}
                            </span>
                          )}
                          <LateBadge lateness={lateness.get(p.in.id)} />
                          {unscheduled.has(p.in.id) && (
                            <span
                              className="inline-flex items-center gap-0.5 rounded bg-slate-100 px-1.5 py-0.5 text-xs font-medium text-slate-700 dark:bg-slate-500/15 dark:text-slate-300"
                              title={t("Clocked in with no published shift on the schedule")}
                            >
                              <CalendarX className="h-3 w-3" />
                              {t("Not scheduled")}
                            </span>
                          )}
                          {(!p.in.within_geofence || (p.out && !p.out.within_geofence)) && (
                            <span className="text-xs text-destructive">{t("⚠ off-site")}</span>
                          )}
                          {p.out && (p.ruleMealMs > 0 || mealAdj.has(p.in.id)) && (
                            <MealChip
                              autoMs={p.autoMealMs}
                              adjustment={mealAdj.get(p.in.id)}
                              canReport={targetUserId === user?.id && p.ruleMealMs > 0}
                              canCorrect={canEditCard && targetUserId !== user?.id}
                              target={{
                                inPunchId: p.in.id,
                                shiftLabel: `${fmtDate(r.date)} · ${fmtTime(shownAt(p.in))} – ${fmtTime(shownAt(p.out))}`,
                                ruleMinutes: Math.round(p.ruleMealMs / 60_000),
                                deductedMinutes: Math.round(p.autoMealMs / 60_000),
                                adjustment: mealAdj.get(p.in.id),
                              }}
                              onReport={setMealReport}
                              onCorrect={setMealCorrect}
                            />
                          )}
                          {hasLocations &&
                            (canEditCard ? (
                              <select
                                className="max-w-[10rem] truncate rounded border border-border bg-background px-1 py-0.5 text-xs text-muted-foreground"
                                value={p.in.location_id ?? ""}
                                disabled={moveLocation.isPending}
                                onChange={(e) =>
                                  moveLocation.mutate({
                                    punchId: p.in.id,
                                    locationId: e.target.value || null,
                                  })
                                }
                                aria-label={t("Location for the shift starting {time}", {
                                  time: fmtTime(shownAt(p.in)),
                                })}
                              >
                                {/* A shift filed under none already reads as the
                                    company's default location, so "No location"
                                    is only offered when there is no default. */}
                                {!p.in.location_id && <option value="">{t("No location")}</option>}
                                {locations
                                  .filter(
                                    (l) =>
                                      l.company_id === (viewing?.company_id ?? company?.id) ||
                                      l.id === p.in.location_id,
                                  )
                                  .map((l) => (
                                    <option key={l.id} value={l.id}>
                                      {l.name}
                                    </option>
                                  ))}
                              </select>
                            ) : (
                              shiftPlaces(targetUserId, grouped.splits.get(p.in.at)) && (
                                <span className="flex items-center gap-0.5 text-xs text-muted-foreground">
                                  <MapPin className="h-3 w-3" />
                                  {shiftPlaces(targetUserId, grouped.splits.get(p.in.at))}
                                </span>
                              )
                            ))}
                          {hasLocations &&
                            canEditCard &&
                            (grouped.splits.get(p.in.at)?.length ?? 0) > 1 && (
                              <span className="text-xs text-muted-foreground">
                                {shiftPlaces(targetUserId, grouped.splits.get(p.in.at))}
                              </span>
                            )}
                        </div>
                      ))}
                      {r.pairs.map((p) => {
                        const text = assignmentText(p);
                        return text ? (
                          <p
                            key={`assignment-${p.in.id}`}
                            className="flex items-start gap-1.5 text-xs text-muted-foreground"
                          >
                            <ClipboardList className="mt-0.5 h-3 w-3 shrink-0 text-primary" />
                            <span className="font-medium text-foreground">{text}</span>
                          </p>
                        ) : null;
                      })}
                      {(commentsByDay.get(toDayString(r.date)) ?? []).map((n) => (
                        <p
                          key={n.id}
                          className="flex items-start gap-1.5 text-xs text-muted-foreground"
                        >
                          <MessageSquarePlus className="mt-0.5 h-3 w-3 shrink-0" />
                          <span className="min-w-0 whitespace-pre-wrap break-words">
                            <span className="text-foreground">{n.note}</span>
                            {n.author_name && <> · {n.author_name}</>}
                          </span>
                        </p>
                      ))}
                    </div>
                    <div className="text-right font-medium text-foreground">
                      {detailed && r.totalMs > 0 && (
                        <div className="text-[10px] font-normal uppercase tracking-wide text-muted-foreground">
                          {t("Payable")}
                        </div>
                      )}
                      {fmtHours(r.totalMs)}
                      {/* A coded day's hours are all that code's, not regular or overtime. */}
                      {detailed &&
                        r.totalMs > 0 &&
                        (dayCodes.has(toDayString(r.date)) ? (
                          <div className="mt-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-300">
                            {dayCodes.get(toDayString(r.date))!.pay_code} {fmtHours(r.totalMs)}
                          </div>
                        ) : (
                          <DaySplit row={r} rules={cardRules} />
                        ))}
                      {detailed && dayCodes.get(toDayString(r.date))?.extra_code && (
                        <div className="mt-0.5 text-[10px] font-medium text-blue-700 dark:text-blue-300">
                          + {dayCodes.get(toDayString(r.date))!.extra_code}{" "}
                          {fmtHours(Number(dayCodes.get(toDayString(r.date))!.extra_hours ?? 0) * 3_600_000)}
                        </div>
                      )}
                      {(r.unpaidBreakMs > 0 || r.paidBreakMs > 0) && (
                        <div className="text-[10px] font-normal text-muted-foreground">
                          {r.unpaidBreakMs > 0 && (
                            <>
                              {t("unpaid")} {fmtHours(r.unpaidBreakMs)}
                            </>
                          )}
                          {r.unpaidBreakMs > 0 && r.paidBreakMs > 0 && " · "}
                          {r.paidBreakMs > 0 && (
                            <>
                              {t("paid")} {fmtHours(r.paidBreakMs)}
                            </>
                          )}
                        </div>
                      )}
                      {/* The detailed card says when each break was punched,
                        small under its minutes, the way the schedule sits under the date. */}
                      {detailed &&
                        r.pairs
                          .flatMap((p) => p.breakSpans)
                          .map((b) => (
                            <div
                              key={b.startAt}
                              className="text-[10px] font-normal text-muted-foreground"
                            >
                              <Coffee className="mr-0.5 inline h-2.5 w-2.5 align-[-1px]" />
                              {fmtTime(b.startAt)} –{" "}
                              {fmtTime(b.endAt)}{" "}
                              {b.paid ? t("paid") : t("unpaid")}
                            </div>
                          ))}
                      {r.autoMealMs > 0 && (
                        <div className="text-[10px] font-normal text-muted-foreground">
                          {t("auto meal")} {fmtHours(r.autoMealMs)}
                        </div>
                      )}
                      {/* Back on the clock before the break was up. The day is
                        flagged rather than docked — what they took is what
                        came off the shift. */}
                      {r.incompleteBreaks > 0 && (
                        <div className="text-[10px] font-normal text-destructive">
                          ⚠{" "}
                          {r.incompleteBreaks === 1
                            ? t("incomplete break")
                            : t("{n} incomplete breaks", { n: r.incompleteBreaks })}
                        </div>
                      )}
                      {/* Time they ran over and were not charged for. */}
                      {r.overBreakMs > 0 && (
                        <div className="text-[10px] font-normal text-muted-foreground">
                          {t("{time} over, not counted", { time: fmtHours(r.overBreakMs) })}
                        </div>
                      )}
                      {/* The position's differential: hours worked in its window. */}
                      {diffRule && r.diffMs > 0 && (
                        <div className="text-[10px] font-medium text-indigo-700 dark:text-indigo-300">
                          {diffRule.diff_label} {fmtHours(r.diffMs)}
                        </div>
                      )}
                    </div>
                    {showDayActions && (
                      <div className="flex w-28 justify-end">
                        {canEditCard && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2"
                            onClick={() => openComments(r.date)}
                            title={t("Comment on this day")}
                            aria-label={t("Comment on {date}", { date: fmtDate(r.date) })}
                          >
                            <MessageSquarePlus className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {canMarkAbsence && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2"
                            onClick={() => openAbsence(r.date)}
                            title={t("Mark sick, family leave or vacation")}
                            aria-label={t("Mark an absence on {date}", { date: fmtDate(r.date) })}
                          >
                            <CalendarOff className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        {canEditCard && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2"
                            onClick={() => setEditingDay(r.date)}
                            aria-label={t("Edit punches for {date}", { date: fmtDate(r.date) })}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                  {showWeekTotals &&
                    (dayIndex + 1) % 7 === 0 &&
                    grouped.weeks[Math.floor(dayIndex / 7)] && (
                      <WeekSubtotal
                        n={Math.floor(dayIndex / 7) + 1}
                        week={grouped.weeks[Math.floor(dayIndex / 7)]}
                        isManager={showDayActions}
                      />
                    )}
                </Fragment>
              ))}
              {(() => {
                const split = paySplit;
                const isOT = split.overtimeMs > 0 || split.doubleTimeMs > 0;
                return (
                  <div className="grid grid-cols-[1fr_2fr_1fr] bg-muted/30 px-4 py-3 text-sm">
                    <div className="font-semibold text-foreground">{t("Total")}</div>
                    <div className="text-xs text-muted-foreground">
                      {t("Unpaid break:")} {fmtHours(grouped.weekUnpaid)} · {t("Paid break:")}{" "}
                      {fmtHours(grouped.weekPaid)}
                      {split.overtimeMs > 0 && (
                        <span className="ml-2 rounded bg-amber-100 dark:bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-800 dark:text-amber-200">
                          {t("OT")} {fmtHours(split.overtimeMs)}
                        </span>
                      )}
                      {split.doubleTimeMs > 0 && (
                        <span className="ml-2 rounded bg-destructive/10 px-1.5 py-0.5 font-medium text-destructive">
                          2× {fmtHours(split.doubleTimeMs)}
                        </span>
                      )}
                      {diffRule && grouped.periodDiff > 0 && (
                        <span className="ml-2 rounded bg-indigo-100 px-1.5 py-0.5 font-medium text-indigo-800 dark:bg-indigo-500/15 dark:text-indigo-200">
                          {diffRule.diff_label} {fmtHours(grouped.periodDiff)}
                        </span>
                      )}
                      {/* Hours on pay-coded days, out of regular and under their code. */}
                      {codeTotalsText.map((c) => (
                        <span
                          key={c.code}
                          className="ml-2 rounded bg-blue-100 px-1.5 py-0.5 font-medium text-blue-800 dark:bg-blue-500/15 dark:text-blue-200"
                        >
                          {c.code} {c.hours}
                        </span>
                      ))}
                    </div>
                    <div
                      className={`text-right font-semibold ${isOT ? "text-amber-700 dark:text-amber-300" : "text-foreground"}`}
                    >
                      {fmtHours(periodTotalMs)}
                      {/* Rounding on: the hours actually worked, kept beside the rounded total. */}
                      {grouped.rounding && (
                        <div className="text-xs font-normal text-muted-foreground">
                          {t("Actual worked {time}", { time: fmtHours(grouped.actualWorkedMs) })}
                          <br />
                          {t("Rounded to the half hour")}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })()}
              {/* The total again, split by where it was worked. The lines add
                  up to it: a shift still on the clock is in neither. */}
              {absenceSummary.length > 0 && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border px-4 py-3 text-sm">
                  <span className="flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    <CalendarOff className="h-3.5 w-3.5" />
                    {t("Days off")}
                  </span>
                  {absenceSummary.map((a) => (
                    <span key={a.label} className="text-foreground">
                      {a.label} <span className="text-muted-foreground">{daysText(a.days)}</span>
                    </span>
                  ))}
                </div>
              )}
              {awayLocations.length > 0 && (
                <div className="border-t border-border px-4 py-3 text-sm">
                  <div className="mb-1.5 flex items-center gap-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    <MapPin className="h-3.5 w-3.5" />
                    {t("Hours by location")}
                  </div>
                  {awayLocations.map((l) => (
                    <div
                      key={l.locationId ?? "none"}
                      className="grid grid-cols-[1fr_auto] gap-2 py-0.5"
                    >
                      <span className={l.locationId ? "text-foreground" : "text-muted-foreground"}>
                        {locationName(l.locationId)}
                      </span>
                      <span className="text-right font-medium tabular-nums text-foreground">
                        {fmtHours(l.workedMs)}{" "}
                        <span className="font-normal text-muted-foreground">
                          ({fmtDecimal(l.workedMs)})
                        </span>
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {locationErr && (
                <p className="border-t border-border px-4 py-2 text-xs text-destructive">
                  {locationErr}
                </p>
              )}
            </div>

            <TimecardSignaturePanel
              enabled={rules.timecard_signatures}
              userId={targetUserId}
              isSelf={isSelf}
              canClear={canEditCard}
              employeeName={employeeName}
              periodStart={rangeStart}
              periodEnd={addDays(rangeEnd, -1)}
            />

            {detailed && (
              <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
                <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
                  <NotebookPen className="h-4 w-4 text-muted-foreground" />
                  <h2 className="font-semibold text-foreground">{t("Notes")}</h2>
                  <span className="text-xs text-muted-foreground">
                    {employeeName} · {fmtDate(rangeStart)} – {fmtDate(addDays(rangeEnd, -1))}
                  </span>
                  <span className="ml-auto flex items-center gap-2">
                    {notesQ.isFetching && (
                      <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                    )}
                    {/* Admins and supervisors keep the company's list of codes. */}
                    {isManager && (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        className="h-7"
                        onClick={() => setPayCodesOpen(true)}
                      >
                        <Tags className="mr-1.5 h-3.5 w-3.5" />
                        {t("Manage codes")}
                      </Button>
                    )}
                  </span>
                  <PayCodesDialog
                    companyId={cardCompanyId}
                    open={payCodesOpen}
                    onOpenChange={setPayCodesOpen}
                  />
                </div>
                {notesQ.error ? (
                  <p className="px-4 py-4 text-sm text-destructive">
                    {/* The table arrives by a migration applied by hand; until
                        then PostgREST says so in its own words. */}
                    {/timecard_notes|schema cache/i.test((notesQ.error as Error).message)
                      ? t(
                          "Notes aren't set up on the server yet. Ask your administrator to apply the timecard notes update.",
                        )
                      : `${t("Couldn't load the notes:")} ${(notesQ.error as Error).message}`}
                  </p>
                ) : notes.length === 0 ? (
                  <p className="px-4 py-4 text-sm text-muted-foreground">
                    {t("No notes for this period.")}
                    {canEditCard &&
                      " " +
                        t(
                          "Add a note or an OT slip below — it prints at the foot of the detailed time card. Comments on a single day go on that day's line instead.",
                        )}
                  </p>
                ) : (
                  <ul className="divide-y divide-border">
                    {notes.map((n) => (
                      <li key={n.id} className="flex items-start gap-3 px-4 py-3 text-sm">
                        <div className="w-28 shrink-0 font-medium text-foreground">
                          {fmtDate(fromDayString(n.note_date))}
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="whitespace-pre-wrap break-words text-foreground">
                            <span
                              className={`mr-2 inline-block rounded px-1.5 py-0.5 text-[11px] font-medium ${
                                n.kind === "ot_slip"
                                  ? "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-200"
                                  : n.kind === "pay_code"
                                    ? "bg-blue-100 text-blue-800 dark:bg-blue-500/15 dark:text-blue-200"
                                    : "bg-muted text-muted-foreground"
                              }`}
                            >
                              {noteKindLabel(n)}
                              {n.hours != null && ` · ${noteHoursText(n)}`}
                            </span>
                            {noteBody(n)}
                          </p>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {n.author_name || "—"} ·{" "}
                            {new Date(n.created_at).toLocaleString(localeTag(), {
                              month: "short",
                              day: "numeric",
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                          </p>
                        </div>
                        {canEditCard && (
                          <Button
                            variant="ghost"
                            size="sm"
                            className="h-7 px-2 text-muted-foreground hover:text-destructive"
                            disabled={deleteNote.isPending}
                            onClick={() => deleteNote.mutate(n.id)}
                            aria-label={t("Delete note")}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
                {canEditCard && !notesQ.error && (
                  <form
                    className="space-y-2 border-t border-border bg-muted/20 px-4 py-3"
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (noteText.trim())
                        addNote.mutate({
                          kind: noteKind,
                          day: noteDay,
                          text: noteText,
                          hours: noteHours,
                        });
                    }}
                  >
                    <div className="flex flex-wrap items-end gap-2">
                      <div className="space-y-1">
                        <Label htmlFor="timecard-note-kind" className="text-xs">
                          {t("Type")}
                        </Label>
                        <select
                          id="timecard-note-kind"
                          className="h-9 rounded-md border border-border bg-background px-2 text-sm"
                          value={noteKind}
                          onChange={(e) => {
                            setNoteKind(e.target.value as "note" | "ot_slip");
                            setNoteHours("");
                          }}
                        >
                          <option value="note">{t("Note")}</option>
                          <option value="ot_slip">{t("OT slip")}</option>
                        </select>
                      </div>
                      <div className="space-y-1">
                        <Label htmlFor="timecard-note-day" className="text-xs">
                          {t("Date")}
                        </Label>
                        <Input
                          id="timecard-note-day"
                          type="date"
                          className="h-9 w-44"
                          min={periodFirstDay}
                          max={periodLastDay}
                          value={noteFormDay}
                          onChange={(e) => setNoteDay(e.target.value)}
                        />
                      </div>
                      {noteKind === "ot_slip" && (
                        <div className="space-y-1">
                          <Label htmlFor="timecard-note-hours" className="text-xs">
                            {t("OT hours")}
                          </Label>
                          <Input
                            id="timecard-note-hours"
                            type="number"
                            inputMode="decimal"
                            min="0.25"
                            max="24"
                            step="0.25"
                            className="h-9 w-24"
                            placeholder="2.5"
                            value={noteHours}
                            onChange={(e) => setNoteHours(e.target.value)}
                          />
                        </div>
                      )}
                      <div className="min-w-[14rem] flex-1 space-y-1">
                        <Label htmlFor="timecard-note-text" className="text-xs">
                          {t("Note")}
                        </Label>
                        <Textarea
                          id="timecard-note-text"
                          rows={2}
                          maxLength={1000}
                          placeholder={
                            noteKind === "ot_slip"
                              ? t("e.g. Approved by Sgt. Lopez — special event coverage")
                              : t("e.g. Training: annual conference, Nov 2–5")
                          }
                          value={noteText}
                          onChange={(e) => setNoteText(e.target.value)}
                        />
                      </div>
                      <Button
                        type="submit"
                        size="sm"
                        disabled={
                          !noteText.trim() || addNote.isPending
                        }
                      >
                        {addNote.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                        {noteKind === "ot_slip"
                          ? t("Add OT slip")
                          : t("Add note")}
                      </Button>
                    </div>
                    {noteErr && <p className="text-xs text-destructive">{noteErr}</p>}
                  </form>
                )}
              </div>
            )}

            {/* Where each punch was made. Managers only: an employee's own timecard
          is about their hours, not a map of their movements. */}
            {canEditCard && (
              <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
                <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
                  <MapPin className="h-4 w-4 text-muted-foreground" />
                  <h2 className="font-semibold text-foreground">{t("Clock-in locations")}</h2>
                  <span className="text-xs text-muted-foreground">
                    {employeeName} · {period === "week" ? t("this week") : t("this fortnight")}
                  </span>
                </div>
                {locationRows.length === 0 ? (
                  <div className="px-4 py-6 text-center text-sm text-muted-foreground">
                    {t("No locations recorded for this period.")}
                  </div>
                ) : (
                  <div className="divide-y divide-border">
                    {locationRows.map((p) => (
                      <div
                        key={p.id}
                        className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-sm"
                      >
                        <div className="min-w-0">
                          <span className="font-medium text-foreground">
                            {t(KIND_LABEL[p.kind])}
                          </span>{" "}
                          <span className="text-muted-foreground">
                            {new Date(p.at).toLocaleString(localeTag(), {
                              month: "short",
                              day: "numeric",
                              hour: "numeric",
                              minute: "2-digit",
                            })}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          {p.distance_m != null && (
                            <span
                              className={`rounded px-2 py-0.5 text-xs font-medium ${
                                p.within_geofence
                                  ? "bg-secondary text-muted-foreground"
                                  : "bg-destructive/10 text-destructive"
                              }`}
                            >
                              {t("{n} m from worksite", { n: Math.round(p.distance_m) })}
                            </span>
                          )}
                          <a
                            href={`https://www.openstreetmap.org/?mlat=${p.latitude}&mlon=${p.longitude}#map=17/${p.latitude}/${p.longitude}`}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs font-medium text-primary hover:underline"
                          >
                            {t("Map")} <ExternalLink className="h-3 w-3" />
                          </a>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </>
        )}

        {wipeOpen && (
          <Dialog open onOpenChange={(o) => !o && setWipeOpen(false)}>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>{t("Delete timecards")}</DialogTitle>
                <DialogDescription>
                  {t(
                    "Each deleted punch is recorded in the audit log under your name, but the hours themselves are gone. Anything already paid from these timecards will no longer add up.",
                  )}
                </DialogDescription>
              </DialogHeader>

              {wipeDone !== null ? (
                <p className="rounded-md bg-primary-soft px-3 py-2 text-sm text-primary">
                  {wipeDone === 1
                    ? t("Deleted 1 punch.")
                    : t("Deleted {n} punches.", { n: wipeDone })}
                </p>
              ) : (
                <div className="space-y-4">
                  <div className="space-y-1.5">
                    <Label htmlFor="wipe-who">{t("Whose timecards")}</Label>
                    <select
                      id="wipe-who"
                      value={wipeWho}
                      onChange={(e) => setWipeWho(e.target.value as "one" | "all")}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                    >
                      <option value="one" disabled={!targetUserId}>
                        {t("Just {name}", { name: employeeName })}
                      </option>
                      <option value="all">{t("Everyone in the company")}</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="wipe-scope">{t("Which dates")}</Label>
                    <select
                      id="wipe-scope"
                      value={wipeScope}
                      onChange={(e) => setWipeScope(e.target.value as "day" | "period" | "month")}
                      className="h-9 w-full rounded-md border border-input bg-background px-2 text-sm"
                    >
                      <option value="day">{t("One day")}</option>
                      <option value="period">
                        {period === "week" ? t("This week") : t("These two weeks")} (
                        {fmtDate(rangeStart)}
                        {" – "}
                        {fmtDate(addDays(rangeEnd, -1))})
                      </option>
                      <option value="month">
                        {t("The whole of {month}", {
                          month: anchor.toLocaleDateString(localeTag(), {
                            month: "long",
                            year: "numeric",
                          }),
                        })}
                      </option>
                    </select>
                    {wipeScope === "day" && (
                      <Input
                        type="date"
                        value={wipeDay}
                        onChange={(e) => setWipeDay(e.target.value)}
                      />
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <Label htmlFor="wipe-reason">{t("Note (optional)")}</Label>
                    <Input
                      id="wipe-reason"
                      value={wipeReason}
                      onChange={(e) => setWipeReason(e.target.value)}
                      placeholder={t("e.g. punches imported twice by mistake")}
                    />
                  </div>

                  <p className="text-sm text-muted-foreground">
                    {wipeCountQ.isLoading
                      ? t("Counting…")
                      : (wipeCountQ.data ?? 0) === 1
                        ? t("1 punch will be deleted.")
                        : t("{n} punches will be deleted.", { n: wipeCountQ.data ?? 0 })}
                  </p>

                  <label className="flex cursor-pointer items-start gap-2 rounded-md border border-destructive/40 bg-destructive/5 px-3 py-2 text-sm text-foreground">
                    <input
                      type="checkbox"
                      className="mt-0.5 h-4 w-4 rounded border-border accent-destructive"
                      checked={wipeUnderstood}
                      onChange={(e) => setWipeUnderstood(e.target.checked)}
                    />
                    <span>
                      {t(
                        "I have checked the people and the dates, and I understand these punches cannot be brought back.",
                      )}
                    </span>
                  </label>

                  {wipeError && (
                    <p className="rounded-md bg-destructive/10 px-3 py-2 text-sm text-destructive">
                      {wipeError}
                    </p>
                  )}
                </div>
              )}

              <DialogFooter>
                {wipeDone !== null ? (
                  <Button onClick={() => setWipeOpen(false)}>{t("Done")}</Button>
                ) : (
                  <>
                    <Button variant="outline" onClick={() => setWipeOpen(false)}>
                      {t("Keep them")}
                    </Button>
                    <Button
                      variant="destructive"
                      disabled={
                        !wipeUnderstood || (wipeCountQ.data ?? 0) === 0 || wipePeriod.isPending
                      }
                      onClick={() => wipePeriod.mutate()}
                    >
                      {wipePeriod.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                      {t("Delete {n}", { n: wipeCountQ.data ?? 0 })}
                    </Button>
                  </>
                )}
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}

        {canEditCard && editingDay && targetUserId && (
          <TimecardDayEditor
            open
            onOpenChange={(next) => !next && setEditingDay(null)}
            day={editingDay}
            employeeId={targetUserId}
            employeeName={employeeName}
            punches={
              (grouped.rows.find((r) => r.date.toDateString() === editingDay.toDateString())
                ?.punches ?? []) as EditablePunch[]
            }
          />
        )}

        <ReportMealDialog target={mealReport} onClose={() => setMealReport(null)} />
        <CorrectMealDialog
          target={mealCorrect}
          noteRequired={cardRules.require_edit_note}
          onClose={() => setMealCorrect(null)}
        />
      </div>
    </>
  );
}

/**
 * The automatic meal break on one shift, kept apart from a punched break: what
 * came off, whether the employee reported a problem, and whether someone
 * corrected it. The employee can report from here; an admin or supervisor who
 * may edit the card can correct it.
 */
function MealChip({
  autoMs,
  adjustment,
  canReport,
  canCorrect,
  target,
  onReport,
  onCorrect,
}: {
  autoMs: number;
  adjustment: MealAdjustment | undefined;
  canReport: boolean;
  canCorrect: boolean;
  target: MealDialogTarget;
  onReport: (t: MealDialogTarget) => void;
  onCorrect: (t: MealDialogTarget) => void;
}) {
  const t = useT("timecards");
  const corrected = adjustment?.deduct_minutes != null;
  const reported = !!adjustment?.report_kind;
  const pending =
    reported && (!adjustment?.decided_at || adjustment.decided_at < (adjustment.reported_at ?? ""));
  const label = corrected
    ? autoMs > 0
      ? t("Meal break corrected to {time}", { time: fmtHours(autoMs) })
      : t("Meal break removed")
    : autoMs > 0
      ? t("Auto meal break {time}", { time: fmtHours(autoMs) })
      : null;
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {label && (
        <span
          className="inline-flex items-center gap-0.5 rounded border border-dashed border-violet-400 bg-violet-50 px-1.5 py-0.5 text-xs font-medium text-violet-700 dark:border-violet-400/50 dark:bg-violet-500/10 dark:text-violet-300"
          title={
            corrected
              ? (adjustment?.decision_note ?? t("Corrected by an admin or supervisor"))
              : t("Taken off automatically by the position's meal break rule — not punched")
          }
        >
          <Utensils className="h-3 w-3" />
          {label}
        </span>
      )}
      {reported && (
        <span
          className={`rounded px-1.5 py-0.5 text-xs font-medium ${pending ? "bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300" : "bg-slate-100 text-slate-700 dark:bg-slate-500/15 dark:text-slate-300"}`}
          title={adjustment?.report_note ?? undefined}
        >
          {adjustment?.report_kind === "missed"
            ? t("Reported missed")
            : adjustment?.report_kind === "short"
              ? t("Reported short")
              : t("Reported interrupted")}
          {pending ? ` · ${t("to review")}` : ""}
        </span>
      )}
      {canReport && (
        <button
          type="button"
          className="text-xs text-primary underline-offset-2 hover:underline"
          onClick={() => onReport(target)}
        >
          {reported ? t("Edit report") : t("Report meal break")}
        </button>
      )}
      {canCorrect && (
        <button
          type="button"
          className="text-xs text-primary underline-offset-2 hover:underline"
          onClick={() => onCorrect(target)}
        >
          {t("Correct")}
        </button>
      )}
    </span>
  );
}

/**
 * A day's payable hours split into regular and overtime, under the total on
 * the detailed card. By the schedule when the position counts overtime that
 * way; otherwise by the daily hour rules (the weekly rule only shows in the
 * period total, since it can't be pinned to one day).
 */
function DaySplit({
  row,
  rules,
}: {
  row: { totalMs: number; overtimeMs: number };
  rules: EffectiveRules;
}) {
  const t = useT("timecards");
  const s = rules.schedule_overtime
    ? { regularMs: row.totalMs - row.overtimeMs, overtimeMs: row.overtimeMs, doubleTimeMs: 0 }
    : splitDay(row.totalMs, rules);
  return (
    <div className="mt-0.5 space-y-px text-[10px] font-normal">
      <div className="text-muted-foreground">
        {t("Regular")} {fmtHours(s.regularMs)}
      </div>
      {s.overtimeMs > 0 && (
        <div className="font-medium text-amber-700 dark:text-amber-300">
          {t("OT")} {fmtHours(s.overtimeMs)}
        </div>
      )}
      {s.doubleTimeMs > 0 && (
        <div className="font-medium text-destructive">2× {fmtHours(s.doubleTimeMs)}</div>
      )}
    </div>
  );
}

/** One week's line on the detailed (bi-weekly) card, under its seventh day. */
function WeekSubtotal({
  n,
  week,
  isManager,
}: {
  n: number;
  week: { workedMs: number; unpaidBreakMs: number; paidBreakMs: number };
  isManager: boolean;
}) {
  const t = useT("timecards");
  return (
    <div
      className={`grid ${isManager ? "grid-cols-[1fr_2fr_1fr_auto]" : "grid-cols-[1fr_2fr_1fr]"} gap-2 border-b border-border bg-muted/30 px-4 py-2 text-sm`}
    >
      <div className="font-semibold text-foreground">{t("Week {n} total", { n })}</div>
      <div className="text-xs text-muted-foreground">
        {t("Unpaid break:")} {fmtHours(week.unpaidBreakMs)} · {t("Paid break:")}{" "}
        {fmtHours(week.paidBreakMs)}
      </div>
      <div className="text-right font-semibold text-foreground">{fmtHours(week.workedMs)}</div>
      {isManager && <div className="w-28" />}
    </div>
  );
}

/**
 * A day's pay type, under its date: the code the day's hours count under.
 * Admins and supervisors who can edit the card pick it; everyone else sees
 * what was picked. A day with no punches has no worked hours, so picking a
 * code there asks for the hours (a Bereavement or Sick day off).
 */
function DayPayType({
  day,
  dateLabel,
  code,
  worked,
  lists,
  canEdit,
  canExtra,
  suggestExtraHours,
  busy,
  onChange,
  onExtraChange,
}: {
  day: string;
  dateLabel: string;
  code: DayCode | null;
  /** Whether anything was worked that day; then the hours come from the punches. */
  worked: boolean;
  lists: PayCodeLists;
  canEdit: boolean;
  /** False before the second-code migration: the "+ 2nd code" option is hidden. */
  canExtra: boolean;
  /** Hours to start a new second code with (a holiday's scheduled hours not worked); 0 for none. */
  suggestExtraHours: number;
  busy: boolean;
  onChange: (code: string | null, hours: number | null) => void;
  onExtraChange: (extra: ExtraCode) => void;
}) {
  const t = useT("timecards");
  const saved = code?.hours != null ? Number(code.hours).toFixed(2) : "";
  const [hours, setHours] = useState(saved);
  useEffect(() => setHours(saved), [saved, day]);

  const holidayTag = code?.holiday ? (
    <span className="text-[11px] text-muted-foreground" title={t("Set by a preset holiday")}>
      {t("Holiday: {name}", { name: code.holiday })}
    </span>
  ) : null;
  if (!canEdit) {
    if (!code) return null;
    return (
      <div className="mt-1 flex flex-wrap items-center gap-1">
        {holidayTag && <span className="w-full">{holidayTag}</span>}
        <span className="inline-block rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-medium text-blue-800 dark:bg-blue-500/15 dark:text-blue-200">
          {code.pay_code}
          {!worked && code.hours != null && ` · ${saved} ${t("hrs")}`}
        </span>
        {code.extra_code && code.extra_hours != null && (
          <span className="inline-block rounded bg-blue-100 px-1.5 py-0.5 text-[11px] font-medium text-blue-800 dark:bg-blue-500/15 dark:text-blue-200">
            + {code.extra_code} · {Number(code.extra_hours).toFixed(2)} {t("hrs")}
          </span>
        )}
      </div>
    );
  }

  const known = [...lists.time_off, ...lists.pay_category];
  /** Hours typed for a day off, or null when blank or not a number in range. */
  const typed = () => {
    const n = Number(hours);
    return hours.trim() && n > 0 && n <= 24 ? Math.round(n * 100) / 100 : null;
  };
  return (
    <div className="mt-1 flex flex-wrap items-center gap-1">
      {holidayTag && <span className="w-full">{holidayTag}</span>}
      <select
        className={`h-7 max-w-[11rem] truncate rounded border px-1 text-xs ${
          code
            ? "border-blue-300 bg-blue-50 font-medium text-blue-800 dark:border-blue-500/40 dark:bg-blue-500/10 dark:text-blue-200"
            : "border-border bg-background text-muted-foreground"
        }`}
        value={code?.pay_code ?? ""}
        disabled={busy}
        onChange={(e) => onChange(e.target.value || null, worked ? null : typed())}
        aria-label={t("Pay type for {date}", { date: dateLabel })}
      >
        <option value="">{t("Normal pay")}</option>
        {lists.time_off.length > 0 && (
          <optgroup label={t("Time off")}>
            {lists.time_off.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </optgroup>
        )}
        {lists.pay_category.length > 0 && (
          <optgroup label={t("Pay categories")}>
            {lists.pay_category.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </optgroup>
        )}
        {/* A code since taken off the list still shows on the days that have it. */}
        {code && !known.includes(code.pay_code) && (
          <option value={code.pay_code}>{code.pay_code}</option>
        )}
      </select>
      {code && !worked && (
        <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
          <Input
            type="number"
            inputMode="decimal"
            min="0.25"
            max="24"
            step="0.25"
            placeholder="8"
            className={`h-7 w-16 px-1 text-xs ${hours.trim() ? "" : "border-amber-400"}`}
            value={hours}
            disabled={busy}
            onChange={(e) => setHours(e.target.value)}
            onBlur={() => {
              const n = typed();
              if ((n == null ? "" : n.toFixed(2)) !== saved) onChange(code.pay_code, n);
            }}
            aria-label={t("Hours for {code} on {date}", { code: code.pay_code, date: dateLabel })}
          />
          {t("hrs")}
        </label>
      )}
      {code && canExtra && (
        <SecondPayCode
          day={day}
          dateLabel={dateLabel}
          code={code}
          lists={lists}
          suggestHours={suggestExtraHours}
          busy={busy}
          onChange={onExtraChange}
        />
      )}
    </div>
  );
}

/**
 * A day's second pay code: hours paid on top of the day's own code and not
 * worked — 4 hours of Holiday Worked plus 4 of Holiday. Starts on Holiday with
 * the holiday's unworked scheduled hours when there are any.
 */
function SecondPayCode({
  day,
  dateLabel,
  code,
  lists,
  suggestHours,
  busy,
  onChange,
}: {
  day: string;
  dateLabel: string;
  code: DayCode;
  lists: PayCodeLists;
  suggestHours: number;
  busy: boolean;
  onChange: (extra: ExtraCode) => void;
}) {
  const t = useT("timecards");
  const has = !!code.extra_code && code.extra_hours != null;
  const known = [...lists.time_off, ...lists.pay_category];
  const startCode = known.includes(HOLIDAY_OFF_CODE) ? HOLIDAY_OFF_CODE : (known[0] ?? "");
  const savedCode = code.extra_code ?? "";
  const savedHours = code.extra_hours != null ? Number(code.extra_hours).toFixed(2) : "";
  const [adding, setAdding] = useState(false);
  const [pick, setPick] = useState(savedCode);
  const [hours, setHours] = useState(savedHours);
  useEffect(() => {
    setPick(savedCode);
    setHours(savedHours);
    setAdding(false);
  }, [savedCode, savedHours, day]);

  const typed = () => {
    const n = Number(hours);
    return hours.trim() && n > 0 && n <= 24 ? Math.round(n * 100) / 100 : null;
  };

  if (!has && !adding) {
    return (
      <button
        type="button"
        className="h-7 rounded border border-dashed border-border px-1.5 text-[11px] text-muted-foreground hover:border-blue-300 hover:text-blue-700 disabled:opacity-50 dark:hover:text-blue-300"
        disabled={busy}
        onClick={() => {
          setPick(startCode);
          setHours(suggestHours > 0 ? (Math.round(suggestHours * 100) / 100).toFixed(2) : "");
          setAdding(true);
        }}
      >
        + {t("2nd code")}
      </button>
    );
  }

  /** Save what's picked once there are hours; a new one waits for "Add". */
  const commit = (nextCode: string, n: number | null) => {
    if (!nextCode || n == null) return;
    if (nextCode === savedCode && n.toFixed(2) === savedHours) return;
    onChange({ code: nextCode, hours: n });
  };

  return (
    <div className="flex w-full flex-wrap items-center gap-1">
      <span className="text-[11px] text-muted-foreground">+</span>
      <select
        className="h-7 max-w-[9rem] truncate rounded border border-blue-300 bg-blue-50 px-1 text-xs font-medium text-blue-800 dark:border-blue-500/40 dark:bg-blue-500/10 dark:text-blue-200"
        value={pick}
        disabled={busy}
        onChange={(e) => {
          setPick(e.target.value);
          if (has) commit(e.target.value, typed());
        }}
        aria-label={t("Second pay type for {date}", { date: dateLabel })}
      >
        {lists.time_off.length > 0 && (
          <optgroup label={t("Time off")}>
            {lists.time_off.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </optgroup>
        )}
        {lists.pay_category.length > 0 && (
          <optgroup label={t("Pay categories")}>
            {lists.pay_category.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </optgroup>
        )}
        {pick && !known.includes(pick) && <option value={pick}>{pick}</option>}
      </select>
      <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
        <Input
          type="number"
          inputMode="decimal"
          min="0.25"
          max="24"
          step="0.25"
          placeholder="4"
          className={`h-7 w-16 px-1 text-xs ${hours.trim() ? "" : "border-amber-400"}`}
          value={hours}
          disabled={busy}
          onChange={(e) => setHours(e.target.value)}
          onBlur={() => {
            if (has) commit(pick, typed());
          }}
          aria-label={t("Hours for {code} on {date}", { code: pick, date: dateLabel })}
        />
        {t("hrs")}
      </label>
      {!has && (
        <Button
          type="button"
          size="sm"
          className="h-7 px-2 text-xs"
          disabled={busy || !pick || typed() == null}
          onClick={() => commit(pick, typed())}
        >
          {t("Add")}
        </Button>
      )}
      <button
        type="button"
        className="h-7 rounded px-1 text-[11px] text-muted-foreground hover:text-destructive disabled:opacity-50"
        disabled={busy}
        onClick={() => (has ? onChange(null) : setAdding(false))}
        aria-label={t("Remove second pay type for {date}", { date: dateLabel })}
        title={t("Remove")}
      >
        ✕
      </button>
    </div>
  );
}

/** A day off on the card's day row, coloured by kind so a fortnight reads at a glance. */
function AbsenceBadge({
  absence,
  label,
  pending = false,
}: {
  absence: Absence;
  label: string;
  /** Still waiting on approval: drawn dashed, and counted nowhere. */
  pending?: boolean;
}) {
  const tone = pending
    ? "border border-dashed border-amber-400 bg-amber-50 text-amber-800 dark:border-amber-400/50 dark:bg-amber-500/10 dark:text-amber-300"
    : absence.kind === "sick"
      ? "bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300"
      : absence.kind === "vacation"
        ? "bg-sky-100 text-sky-700 dark:bg-sky-500/15 dark:text-sky-300"
        : absence.kind === "family_leave"
          ? "bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300"
          : absence.kind === "training"
            ? "bg-emerald-100 text-emerald-700 dark:bg-emerald-500/15 dark:text-emerald-300"
            : "bg-muted text-muted-foreground";
  return (
    <span
      className={`inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-xs font-medium ${tone}`}
      title={absence.note ?? undefined}
    >
      <CalendarOff className="h-3 w-3" />
      {label}
    </span>
  );
}
