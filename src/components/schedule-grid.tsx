import { Fragment, useEffect, useMemo, useState } from "react";
import { ClipboardPaste, Maximize2, Minimize2, Plus } from "lucide-react";
import { compareByLastName } from "@/lib/names";
import { useT, useLocaleTag } from "@/lib/i18n";
import { formatHours, scheduledMinutes } from "@/lib/scheduled-hours";
import { sheetLegend, sheetTime, shortName } from "@/lib/sheet-format";

/**
 * The weekly grid: the posted-sheet format a department prints and pins to
 * the wall — everyone down the side, Monday to Sunday across the top, each
 * shift in its day with its time and its post — drawn as frosted glass rather
 * than printed ink.
 *
 * It lists the people who work that week, not the whole company, the way the
 * sheet does: a row for somebody with nothing in it is a row to read past.
 * The person looking at it is pinned to the top and marked, because the first
 * thing anyone does with a posted schedule is find themselves on it.
 */

export interface GridShift {
  id: string;
  employee_id: string | null;
  starts_at: string;
  ends_at: string;
  position: string | null;
  color: string | null;
  published: boolean;
}

/**
 * Glass tints, one per shift colour. Written out in full because Tailwind reads
 * class names from source and cannot see one assembled at runtime. Each is a
 * translucent wash of the colour with a solid bar down its left edge, so shifts
 * stay tellable apart on a blurred background in either theme.
 */
const TINT: Record<string, string> = {
  primary:
    "bg-blue-500/15 border-blue-500 text-blue-950 ring-blue-500/25 dark:bg-blue-400/15 dark:text-blue-50",
  success:
    "bg-emerald-500/15 border-emerald-500 text-emerald-950 ring-emerald-500/25 dark:bg-emerald-400/15 dark:text-emerald-50",
  teal: "bg-teal-500/15 border-teal-500 text-teal-950 ring-teal-500/25 dark:bg-teal-400/15 dark:text-teal-50",
  sky: "bg-sky-500/15 border-sky-500 text-sky-950 ring-sky-500/25 dark:bg-sky-400/15 dark:text-sky-50",
  violet:
    "bg-violet-500/15 border-violet-500 text-violet-950 ring-violet-500/25 dark:bg-violet-400/15 dark:text-violet-50",
  rose: "bg-rose-500/15 border-rose-500 text-rose-950 ring-rose-500/25 dark:bg-rose-400/15 dark:text-rose-50",
  amber:
    "bg-amber-400/25 border-amber-500 text-amber-950 ring-amber-500/30 dark:bg-amber-400/15 dark:text-amber-50",
  slate:
    "bg-slate-500/15 border-slate-500 text-slate-900 ring-slate-500/25 dark:bg-slate-400/15 dark:text-slate-50",
};
const SWATCH: Record<string, string> = {
  primary: "bg-blue-500",
  success: "bg-emerald-500",
  teal: "bg-teal-500",
  sky: "bg-sky-500",
  violet: "bg-violet-500",
  rose: "bg-rose-500",
  amber: "bg-amber-500",
  slate: "bg-slate-500",
};
const tint = (c: string | null) => TINT[c ?? ""] ?? TINT.primary;
const swatch = (c: string | null) => SWATCH[c ?? ""] ?? SWATCH.primary;

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();

/** Approved time off, dates inclusive as YYYY-MM-DD. */
export interface GridTimeOff {
  /** The request's id, on the builder only: lets the cell open it. */
  id?: string;
  employee_id: string;
  start_date: string;
  end_date: string;
  kind: string;
}
const TIME_OFF_LABEL: Record<string, string> = {
  vacation: "Vacation",
  sick: "Sick",
  family_leave: "Family leave",
  personal: "Personal",
  training: "Training",
  other: "Day off",
};

/**
 * What makes the grid the schedule builder rather than a posted sheet: tap a
 * shift to edit (or pick) it, tap an empty day to add a shift or drop a paste,
 * tap a day heading to pick the whole day.
 */
export interface GridEditing {
  /** Select mode: shifts and day headings are picked, empty days do nothing. */
  picking: boolean;
  /** A copied shift or template is waiting to be dropped on an empty day. */
  paste: { pending: boolean } | null;
  isShiftMarked: (s: GridShift) => boolean;
  isDayPicked: (day: Date) => boolean;
  onDayHeader: (day: Date) => void;
  onShift: (personId: string, day: Date, s: GridShift) => void;
  onEmpty: (personId: string, day: Date) => void;
  /** Tap a day of someone's time off to change or remove it. */
  onTimeOff?: (personId: string, day: Date, off: GridTimeOff) => void;
}
const dayKey = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export function ScheduleGrid({
  days,
  shifts,
  nameOf,
  companyName,
  rangeLabel,
  selfId,
  showDrafts = false,
  emptyText = "Nobody is scheduled this week.",
  eyebrow = "Weekly schedule",
  timeOff = [],
  groups,
  people,
  isLoading = false,
  subtitleOf,
  editing,
  showTotals = false,
}: {
  /**
   * Scheduled hours: each person's under their shifts each day, under their
   * name and at the end of each week, and everyone's along the bottom. A
   * manager's view only; the posted
   * schedule employees see does not add up their coworkers' hours.
   */
  showTotals?: boolean;
  /** Shown in place of the rows while the roster is still loading. */
  isLoading?: boolean;
  /** A second line under each name, e.g. their position. */
  subtitleOf?: (id: string) => string | null | undefined;
  /** Present on the builder: the grid becomes where shifts are added and changed. */
  editing?: GridEditing;
  /**
   * Everyone who belongs on the sheet. Each gets a row whether or not they
   * work this week, and a day they don't work reads "Off". Absent: only people
   * with a shift or time off this week are listed.
   */
  people?: string[];
  /**
   * Departments to divide the rows under, in order. Anyone in none of them
   * goes under "No department", open shifts last. Absent: one flat list.
   */
  groups?: { id: string; name: string; memberIds: string[] }[];
  /** The days across the top, Monday first: one week, or two. */
  days: Date[];
  shifts: GridShift[];
  nameOf: (id: string) => string;
  companyName: string;
  rangeLabel: string;
  /** Pinned to the top and marked, if they work this week. */
  selfId?: string;
  /** Show unpublished shifts, marked as drafts — a manager's view only. */
  showDrafts?: boolean;
  emptyText?: string;
  /** The small word above the dates — "This week" for the current one. */
  eyebrow?: string;
  /** Approved time off, drawn in the person's day so nobody books over it. */
  timeOff?: GridTimeOff[];
}) {
  const t = useT("schedule");
  const tag = useLocaleTag();
  const today = new Date();
  // Two weeks across: shorter headings and narrower days.
  const wide = days.length > 7;
  // Each week's total sits after its last day: one such column, or two.
  const endsWeek = (i: number) => showTotals && i % 7 === 6;
  const weekEnding = (i: number) => days.slice(i - 6, i + 1);
  const totalColumns = showTotals ? Math.floor(days.length / 7) : 0;
  const hoursOn = (list: GridShift[], on: Date[]) =>
    formatHours(
      scheduledMinutes(list.filter((s) => on.some((d) => sameDay(new Date(s.starts_at), d)))),
    );
  // Full screen: the sheet covers the whole window, page and menu hidden
  // behind it, until Exit full screen or Esc puts it back in the page.
  const [full, setFull] = useState(false);
  useEffect(() => {
    if (!full) return;
    const onKey = (e: KeyboardEvent) => {
      // Esc inside an open dialog closes the dialog, not the sheet.
      if (e.key === "Escape" && !document.querySelector("[role=dialog]")) setFull(false);
    };
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", onKey);
    return () => {
      document.body.style.overflow = overflow;
      window.removeEventListener("keydown", onKey);
    };
  }, [full]);

  const { rows, legend, sections } = useMemo(() => {
    const inWeek = shifts.filter(
      (s) => (showDrafts || s.published) && days.some((d) => sameDay(new Date(s.starts_at), d)),
    );
    const byPerson = new Map<string, GridShift[]>();
    for (const s of inWeek) {
      const key = s.employee_id ?? "open";
      const list = byPerson.get(key);
      if (list) list.push(s);
      else byPerson.set(key, [s]);
    }
    // Someone away this week gets a row even with no shifts, so the gap reads
    // as "on vacation" rather than as nobody.
    const first = dayKey(days[0]);
    const last = dayKey(days[days.length - 1]);
    for (const t of timeOff) {
      if (t.start_date <= last && t.end_date >= first && !byPerson.has(t.employee_id)) {
        byPerson.set(t.employee_id, []);
      }
    }
    // Everyone on the roster has a row, scheduled or not. Leaving out whoever
    // had no shift yet is what made people look missing from the schedule.
    for (const id of people ?? []) if (!byPerson.has(id)) byPerson.set(id, []);
    const rows = [...byPerson.entries()]
      .map(([id, list]) => ({
        id,
        name: id === "open" ? t("Open shift") : nameOf(id),
        shifts: list.sort((a, b) => a.starts_at.localeCompare(b.starts_at)),
      }))
      .sort((a, b) => {
        // You first, open shifts last, everyone else by last name.
        const rank = (id: string) => (id === selfId ? 0 : id === "open" ? 2 : 1);
        return rank(a.id) - rank(b.id) || compareByLastName(a.name, b.name);
      });

    // A key only when the colours mean posts; see `sheetLegend`.
    const legend = sheetLegend(inWeek).map((l) => ({ position: l.label, color: l.color }));

    // Rows divided under their department, in the departments' order.
    type Row = (typeof rows)[number];
    let sections: { id: string; name: string; rows: Row[] }[] = [{ id: "all", name: "", rows }];
    if (groups) {
      const groupOf = new Map<string, string>();
      for (const g of groups) for (const id of g.memberIds) groupOf.set(id, g.id);
      const bucket = new Map<string, Row[]>();
      const put = (key: string, row: Row) => bucket.set(key, [...(bucket.get(key) ?? []), row]);
      for (const row of rows) {
        put(row.id === "open" ? "__open__" : (groupOf.get(row.id) ?? "__none__"), row);
      }
      sections = [
        ...groups.map((g) => ({ id: g.id, name: g.name, rows: bucket.get(g.id) ?? [] })),
        { id: "__none__", name: t("No department"), rows: bucket.get("__none__") ?? [] },
        { id: "__open__", name: t("Open shifts"), rows: bucket.get("__open__") ?? [] },
      ].filter((s) => s.rows.length > 0);
    }
    return { rows, legend, sections };
  }, [shifts, days, nameOf, selfId, showDrafts, timeOff, groups, people, t]);
  const allShifts = rows.flatMap((r) => r.shifts);

  return (
    <div
      className={
        full
          ? "fixed inset-0 z-40 overflow-hidden bg-background"
          : "relative overflow-hidden rounded-2xl border border-white/60 shadow-[0_10px_40px_-12px_rgba(15,23,42,0.35)] dark:border-white/10"
      }
    >
      {/* What the glass is frosting: two soft pools of the brand colours. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 opacity-70 dark:opacity-40"
        style={{
          backgroundImage:
            "radial-gradient(ellipse at 0% 0%, oklch(0.78 0.12 255 / 0.55), transparent 55%), radial-gradient(ellipse at 100% 100%, oklch(0.82 0.11 190 / 0.5), transparent 55%)",
        }}
      />

      <div
        className={`relative bg-white/55 backdrop-blur-xl dark:bg-slate-950/45${full ? " flex h-full flex-col" : ""}`}
      >
        {/* The sheet's own heading: the week on the left, the company on the right. */}
        <div className="flex flex-wrap items-end justify-between gap-2 px-4 pb-3 pt-4 sm:px-5">
          <div>
            <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-500 dark:text-slate-400">
              {t(eyebrow)}
            </p>
            <p className="text-lg font-semibold text-slate-900 dark:text-white">{rangeLabel}</p>
          </div>
          <div className="flex items-center gap-3">
            <p className="text-sm font-medium text-slate-600 dark:text-slate-300">{companyName}</p>
            <button
              type="button"
              onClick={() => setFull((f) => !f)}
              title={full ? t("Exit full screen") : t("Full screen")}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300/70 bg-white/70 px-2.5 py-1.5 text-xs font-semibold text-slate-700 shadow-sm transition-colors hover:bg-white dark:border-white/15 dark:bg-slate-900/60 dark:text-slate-200 dark:hover:bg-slate-900"
            >
              {full ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
              <span className="hidden sm:inline">
                {full ? t("Exit full screen") : t("Full screen")}
              </span>
            </button>
          </div>
        </div>

        {isLoading || rows.length === 0 ? (
          <p className="border-t border-white/50 px-5 py-10 text-center text-sm text-slate-500 dark:border-white/10 dark:text-slate-400">
            {isLoading ? t("Loading schedule…") : t(emptyText)}
          </p>
        ) : (
          // Scrolls both ways inside its own frame, so the day headings stay
          // on top while you scroll down and the names stay on the left while
          // you scroll across — on a phone or tablet as on a desk.
          <div
            className={
              full
                ? "min-h-0 flex-1 overflow-auto overscroll-contain"
                : "max-h-[calc(100dvh-9rem)] overflow-auto overscroll-contain"
            }
          >
            <table
              className="w-full border-separate border-spacing-0 text-left"
              style={{
                minWidth: `${(wide ? 120 : 150) + days.length * (wide ? 92 : 102) + totalColumns * 76}px`,
              }}
            >
              <thead>
                <tr>
                  <th className="sticky left-0 top-0 z-30 w-28 bg-slate-800/95 sm:w-36 px-3 py-2.5 text-[11px] font-semibold uppercase tracking-wider text-slate-200 backdrop-blur-md">
                    {t("Team")}
                  </th>
                  {days.map((d, i) => {
                    const isToday = sameDay(d, today);
                    const picked = editing?.isDayPicked(d) ?? false;
                    const heading = (
                      <>
                        <span className="block text-[13px] font-semibold">
                          {d.toLocaleDateString(tag ?? [], { weekday: wide ? "short" : "long" })}
                        </span>
                        <span
                          className={`block text-[11px] font-medium ${
                            isToday ? "text-white/85" : "text-slate-300"
                          }`}
                        >
                          {d.toLocaleDateString(
                            tag ?? [],
                            wide
                              ? { month: "2-digit", day: "2-digit" }
                              : { month: "2-digit", day: "2-digit", year: "numeric" },
                          )}
                        </span>
                      </>
                    );
                    return (
                      <Fragment key={d.toDateString()}>
                        <th
                          className={`sticky top-0 z-20 px-2 py-2.5 text-center backdrop-blur-md ${
                            isToday ? "bg-primary text-white" : "bg-slate-800/95 text-white"
                          } ${wide && i === 7 ? "border-l-2 border-primary" : ""} ${
                            picked ? "ring-2 ring-inset ring-amber-300" : ""
                          }`}
                        >
                          {editing?.picking ? (
                            <button
                              type="button"
                              onClick={() => editing.onDayHeader(d)}
                              title={t("Click to pick this whole day")}
                              className="w-full"
                            >
                              {heading}
                            </button>
                          ) : (
                            heading
                          )}
                        </th>
                        {endsWeek(i) && (
                          <th className="sticky top-0 z-20 w-[76px] bg-slate-900/95 px-2 py-2.5 text-center text-white backdrop-blur-md">
                            <span className="block text-[13px] font-semibold">
                              {t("Week total")}
                            </span>
                            <span className="block text-[11px] font-medium text-slate-300">
                              {t("Hours")}
                            </span>
                          </th>
                        )}
                      </Fragment>
                    );
                  })}
                </tr>
              </thead>
              {sections.map((section) => (
                <tbody key={section.id}>
                  {groups && (
                    <tr>
                      <th
                        scope="rowgroup"
                        colSpan={days.length + 1 + totalColumns}
                        className="border-b border-white/50 bg-slate-700/70 px-3 py-1.5 text-left text-[11px] font-semibold uppercase tracking-wider text-white backdrop-blur-md dark:border-white/10"
                      >
                        <span className="sticky left-3">
                          {section.name}
                          <span className="ml-2 font-medium normal-case tracking-normal text-slate-300">
                            {section.rows.length}
                          </span>
                        </span>
                      </th>
                    </tr>
                  )}
                  {section.rows.map((row, i) => {
                    const mine = row.id === selfId;
                    return (
                      <tr key={row.id} className="group">
                        <th
                          scope="row"
                          title={row.name}
                          // Solid, not glass: the shifts slide under this column
                          // when the grid is scrolled across.
                          className={`sticky left-0 z-10 border-b border-r border-slate-200 px-3 py-2 text-sm font-medium dark:border-white/10 ${
                            mine
                              ? "bg-blue-50 text-primary dark:bg-slate-800"
                              : i % 2
                                ? "bg-slate-50 text-slate-800 dark:bg-slate-900 dark:text-slate-100"
                                : "bg-white text-slate-800 dark:bg-slate-950 dark:text-slate-100"
                          }`}
                        >
                          <span className="flex items-center gap-1.5">
                            {row.id === "open" ? row.name : shortName(row.name)}
                            {mine && (
                              <span className="rounded-full bg-primary px-1.5 py-px text-[10px] font-semibold text-primary-foreground">
                                {t("You")}
                              </span>
                            )}
                          </span>
                          {row.id !== "open" && subtitleOf?.(row.id) && (
                            <span className="block max-w-[6.5rem] truncate sm:max-w-[8.5rem] text-[11px] font-normal text-slate-500 dark:text-slate-400">
                              {subtitleOf(row.id)}
                            </span>
                          )}
                          {showTotals && (
                            <span className="block whitespace-nowrap text-[11px] font-semibold tabular-nums text-slate-600 dark:text-slate-300">
                              {t("{n} h", { n: hoursOn(row.shifts, days) })}
                            </span>
                          )}
                        </th>
                        {days.map((d, di) => {
                          const cell = row.shifts.filter((s) => sameDay(new Date(s.starts_at), d));
                          const k = dayKey(d);
                          const off = timeOff.find(
                            (t) => t.employee_id === row.id && t.start_date <= k && t.end_date >= k,
                          );
                          // On the builder: who can be tapped, and what for.
                          const person = !!editing && row.id !== "open";
                          const emptyTap =
                            person &&
                            cell.length === 0 &&
                            !editing!.picking &&
                            !(editing!.paste && (editing!.paste.pending || off));
                          const dayPicked = editing?.isDayPicked(d) ?? false;
                          return (
                            <Fragment key={d.toDateString()}>
                              <td
                                className={`border-b border-l border-white/50 p-1.5 align-top dark:border-white/10 ${
                                  mine ? "bg-primary/5" : ""
                                } ${sameDay(d, today) ? "bg-primary/[0.04]" : ""} ${
                                  wide && di === 7 ? "border-l-2 border-l-primary/40" : ""
                                }`}
                              >
                                <div className="space-y-1">
                                  {off &&
                                    (person && off.id && editing!.onTimeOff && !editing!.picking ? (
                                      <button
                                        type="button"
                                        onClick={() => editing!.onTimeOff!(row.id, d, off)}
                                        title={t("Click to change or remove this time off")}
                                        className="block w-full rounded-lg border border-dashed border-amber-500/70 bg-amber-400/20 px-2 py-1.5 text-center text-[12px] font-semibold leading-tight text-amber-950 transition hover:bg-amber-400/35 active:scale-[0.98] dark:text-amber-50"
                                      >
                                        {t(TIME_OFF_LABEL[off.kind] ?? "Day off")}
                                      </button>
                                    ) : (
                                      <div className="rounded-lg border border-dashed border-amber-500/70 bg-amber-400/20 px-2 py-1.5 text-center text-[12px] font-semibold leading-tight text-amber-950 dark:text-amber-50">
                                        {t(TIME_OFF_LABEL[off.kind] ?? "Day off")}
                                      </div>
                                    ))}
                                  {cell.map((s) => {
                                    const marked =
                                      !!editing && (editing.isShiftMarked(s) || dayPicked);
                                    const Tag = person ? "button" : "div";
                                    return (
                                      <Tag
                                        key={s.id}
                                        {...(person
                                          ? {
                                              type: "button" as const,
                                              onClick: () => editing!.onShift(row.id, d, s),
                                              title: editing!.picking
                                                ? t("Click to pick this shift")
                                                : t("Click to edit this shift"),
                                            }
                                          : {})}
                                        className={`block w-full rounded-lg border-l-[3px] px-2 py-1.5 text-left shadow-sm ring-1 ring-inset backdrop-blur-sm ${tint(
                                          s.color,
                                        )} ${!s.published ? "border-dashed opacity-75" : ""} ${
                                          person
                                            ? "transition hover:brightness-95 active:scale-[0.98]"
                                            : ""
                                        } ${marked ? "outline outline-2 outline-offset-1 outline-primary" : ""}`}
                                      >
                                        <p className="whitespace-nowrap text-[12px] font-semibold leading-tight">
                                          {sheetTime(new Date(s.starts_at))}–
                                          {sheetTime(new Date(s.ends_at))}
                                        </p>
                                        {(s.position || !s.published) && (
                                          <p className="mt-0.5 truncate text-[11px] leading-tight opacity-75">
                                            {s.position}
                                            {!s.published && (
                                              <span className="ml-1 font-semibold uppercase tracking-wide">
                                                {t("draft")}
                                              </span>
                                            )}
                                          </p>
                                        )}
                                      </Tag>
                                    );
                                  })}
                                  {showTotals && cell.length > 0 && (
                                    <p className="text-center text-[12px] font-semibold tabular-nums text-slate-700 dark:text-slate-200">
                                      {t("{n} h", { n: formatHours(scheduledMinutes(cell)) })}
                                    </p>
                                  )}
                                  {emptyTap ? (
                                    <button
                                      type="button"
                                      onClick={() => editing!.onEmpty(row.id, d)}
                                      title={
                                        editing!.paste
                                          ? t("Paste the copied shift here")
                                          : t("Click to add a shift")
                                      }
                                      className={`group/add grid min-h-9 w-full place-items-center rounded-lg border border-dashed text-[11px] font-medium transition-colors ${
                                        editing!.paste
                                          ? "border-primary/60 text-primary"
                                          : "border-transparent text-slate-400 hover:border-primary/40 hover:bg-primary/5 hover:text-primary dark:text-slate-500"
                                      }`}
                                    >
                                      {editing!.paste ? (
                                        <ClipboardPaste className="h-4 w-4" />
                                      ) : off ? (
                                        <Plus className="h-4 w-4 opacity-0 group-hover/add:opacity-100" />
                                      ) : (
                                        <>
                                          <span className="group-hover/add:hidden">{t("Off")}</span>
                                          <Plus className="hidden h-4 w-4 group-hover/add:block" />
                                        </>
                                      )}
                                    </button>
                                  ) : (
                                    people &&
                                    row.id !== "open" &&
                                    !off &&
                                    cell.length === 0 && (
                                      <p className="py-1.5 text-center text-[11px] font-medium text-slate-400 dark:text-slate-500">
                                        {t("Off")}
                                      </p>
                                    )
                                  )}
                                </div>
                              </td>
                              {endsWeek(di) && (
                                <td className="border-b border-l border-white/50 bg-slate-500/10 px-2 py-2 text-center align-middle text-sm font-semibold tabular-nums text-slate-900 dark:border-white/10 dark:text-white">
                                  {hoursOn(row.shifts, weekEnding(di))}
                                </td>
                              )}
                            </Fragment>
                          );
                        })}
                      </tr>
                    );
                  })}
                </tbody>
              ))}
              {showTotals && (
                // Stays in sight at the foot of the frame while the rows scroll.
                <tfoot>
                  <tr>
                    <th
                      scope="row"
                      className="sticky bottom-0 left-0 z-30 bg-slate-800 px-3 py-2 text-left text-[11px] font-semibold text-white"
                    >
                      <span className="block">{t("Total scheduled")}</span>
                      <span className="block whitespace-nowrap text-sm tabular-nums">
                        {t("{n} h", { n: hoursOn(allShifts, days) })}
                      </span>
                    </th>
                    {days.map((d, i) => (
                      <Fragment key={d.toDateString()}>
                        <td className="sticky bottom-0 z-20 bg-slate-800 px-2 py-2 text-center text-[13px] font-medium tabular-nums text-slate-200">
                          {hoursOn(allShifts, [d])}
                        </td>
                        {endsWeek(i) && (
                          <td className="sticky bottom-0 z-20 bg-slate-900 px-2 py-2 text-center text-sm font-bold tabular-nums text-white">
                            {hoursOn(allShifts, weekEnding(i))}
                          </td>
                        )}
                      </Fragment>
                    ))}
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        )}

        {legend.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 px-4 py-3 sm:px-5">
            {legend.map((l) => (
              <span
                key={`${l.position}|${l.color}`}
                className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300"
              >
                <span className={`h-2.5 w-2.5 rounded-sm ${swatch(l.color)}`} />
                {l.position}
              </span>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
