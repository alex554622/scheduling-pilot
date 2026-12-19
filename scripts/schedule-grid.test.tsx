/**
 * The weekly schedule grid lists everyone it is given, scheduled or not, under
 * their department. Run with `bun scripts/schedule-grid.test.tsx`.
 *
 * Before this, a row existed only for someone with a shift (or time off) that
 * week, so anyone not yet scheduled was missing from the schedule.
 */
import { renderToStaticMarkup } from "react-dom/server";
import { ScheduleGrid, type GridShift } from "../src/components/schedule-grid";
import { formatHours, scheduledMinutes } from "../src/lib/scheduled-hours";

let failures = 0;
function ok(name: string, cond: boolean, detail = "") {
  if (cond) console.log(`  ok   ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name}${detail ? ` — ${detail}` : ""}`);
  }
}

const days = Array.from({ length: 7 }, (_, i) => new Date(2026, 10, 23 + i));
const names: Record<string, string> = {
  ana: "Ana Cook",
  ben: "Ben Cook",
  cara: "Cara Server",
  dev: "Dev Nodept",
};
const shifts: GridShift[] = [
  {
    id: "s1",
    employee_id: "ana",
    starts_at: new Date(2026, 10, 24, 9).toISOString(),
    ends_at: new Date(2026, 10, 24, 17).toISOString(),
    position: "Cook",
    color: null,
    published: true,
  } as GridShift,
];
const groups = [
  { id: "k", name: "Kitchen", memberIds: ["ana", "ben"] },
  { id: "f", name: "Front", memberIds: ["cara"] },
];
const timeOff = [{ employee_id: "cara", start_date: "2026-11-25", end_date: "2026-11-25", kind: "other" }];

const render = (people?: string[]) =>
  renderToStaticMarkup(
    <ScheduleGrid
      days={days}
      shifts={shifts}
      nameOf={(id) => names[id] ?? "Unknown"}
      companyName="Test Co"
      rangeLabel="Week"
      groups={groups}
      people={people}
      timeOff={timeOff}
    />,
  );

const before = render();
ok("without a roster, only people with shifts or time off get rows",
  before.includes("Ana") && before.includes("Cara") && !before.includes("Ben") && !before.includes("Dev"));

const html = render(Object.keys(names));
for (const n of ["Ana", "Ben", "Cara", "Dev"]) ok(`${n} has a row`, html.includes(n));
ok("departments are headed in order, No department last",
  html.indexOf("Kitchen") < html.indexOf("Front") && html.indexOf("Front") < html.indexOf("No department"));
ok("Ben (no shift) is under Kitchen", html.indexOf("Kitchen") < html.indexOf("Ben") && html.indexOf("Ben") < html.indexOf("Front"));
ok("Dev (no department) is under No department", html.indexOf("No department") < html.indexOf("Dev"));
const offCells = html.split(">Off<").length - 1;
// 4 people × 7 days = 28 cells, minus Ana's one shift and Cara's one day off.
ok("every unworked day reads Off", offCells === 26, `got ${offCells}`);
ok("the day off is shown", html.includes("Day off"));

/* ---- Scheduled hours ---- */

const at = (d: number, h: number, m = 0) => new Date(2026, 10, 23 + d, h, m).toISOString();
const shift = (id: string, who: string | null, from: string, to: string, published = true) =>
  ({ id, employee_id: who, starts_at: from, ends_at: to, position: null, color: null, published }) as GridShift;
const week = [
  shift("a", "ana", at(0, 9), at(0, 17)), // 8 h: a long shift keeps its meal break
  shift("b", "ana", at(1, 6), at(1, 10)), // two in one day: 4 h + 3.75 h
  shift("c", "ana", at(1, 17), at(1, 20, 45)),
  shift("d", "ben", at(6, 22), at(7, 6)), // overnight on the week's last day: 8 h, all this week
  shift("e", "ben", at(2, 9), at(2, 13), false), // a draft counts: 4 h
  shift("f", null, at(3, 9), at(3, 14)), // open shift: 5 h, in everyone's total
];
const totals = (list: GridShift[], on = days, showTotals = true) =>
  renderToStaticMarkup(
    <ScheduleGrid
      days={on}
      shifts={list}
      nameOf={(id) => names[id] ?? "Unknown"}
      companyName="Test Co"
      rangeLabel="Week"
      people={Object.keys(names)}
      groups={groups}
      showDrafts
      showTotals={showTotals}
    />,
  );
/** The text of each cell in the row whose heading mentions `who`. */
const cellsOf = (markup: string, who: string) => {
  const row = markup.split("<tr").find((r) => r.includes(who)) ?? "";
  return row
    .split(/<t[hd](?=[ >])/)
    .slice(1)
    .map((c) => c.slice(c.indexOf(">") + 1).replace(/<[^>]*>/g, "").trim());
};
const is = (name: string, got: unknown, want: unknown) =>
  ok(name, JSON.stringify(got) === JSON.stringify(want), `got ${JSON.stringify(got)}`);

is("hours keep two decimals and no trailing zeros", [480, 465, 450, 0].map(formatHours), ["8", "7.75", "7.5", "0"]);
is("an overnight shift is its full length", scheduledMinutes([week[3]]), 480);

const sheet = totals(week);
is("normal day plus two shifts in a day", cellsOf(sheet, "Ana").at(-1), "15.75");
is("overnight on the last day, plus a draft", cellsOf(sheet, "Ben").at(-1), "12");
is("someone with no shifts has 0", cellsOf(sheet, "Cara").at(-1), "0");
ok("the total is under the name too", cellsOf(sheet, "Ana")[0].endsWith("15.75 h"), cellsOf(sheet, "Ana")[0]);
ok("each day's hours are under that day's shifts", cellsOf(sheet, "Ana")[1].endsWith("8 h"), cellsOf(sheet, "Ana")[1]);
ok("two shifts in a day: one total under both",
  cellsOf(sheet, "Ana")[2].endsWith("7.75 h") && cellsOf(sheet, "Ana")[2].split(" h").length === 2, cellsOf(sheet, "Ana")[2]);
is("a day off has no hours line", cellsOf(sheet, "Ana")[3], "Off");
is("everyone, day by day, then the week", cellsOf(sheet, "Total scheduled").slice(1),
  ["8", "7.75", "4", "5", "0", "0", "8", "32.75"]);
is("an empty week is all zeros", cellsOf(totals([]), "Total scheduled").slice(1), Array(8).fill("0"));

const both = Array.from({ length: 14 }, (_, i) => new Date(2026, 10, 23 + i));
const two = cellsOf(totals([...week, shift("g", "ana", at(8, 9), at(8, 19))], both), "Ana");
is("two weeks: each week totalled by itself", [two[8], two[16]], ["15.75", "10"]);
ok("two weeks: both together under the name", two[0].endsWith("25.75 h"), two[0]);
is("moving a shift to someone else moves its hours",
  cellsOf(totals(week.map((s) => (s.id === "a" ? { ...s, employee_id: "ben" } : s))), "Ben").at(-1), "20");

const posted = totals(week, days, false);
ok("the schedule employees see has no totals",
  !posted.includes("Week total") && !posted.includes("Total scheduled") && !posted.includes("15.75"));

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
