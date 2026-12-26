/**
 * Checks for the roster-wide timecard totals. Run with `bun run test:timecards`.
 */
import {
  autoMealMs,
  halfHourRoundingOn,
  hoursByLocation,
  splitByLocation,
  type LocationMove,
  punchesInPeriod,
  readBreak,
  roundToHalfHour,
  totalsByPerson,
  type SimplePunch,
} from "../src/lib/timecard-totals";

let failures = 0;
function eq<T>(name: string, actual: T, expected: T) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) {
    console.log(`  ok   ${name}`);
  } else {
    failures++;
    console.log(`  FAIL ${name} — got ${a}, expected ${e}`);
  }
}

const HOUR = 3_600_000;
const MINUTE = 60_000;
const at = (day: number, hour: number, min = 0) => new Date(2026, 7, day, hour, min).toISOString();
/** "14:25" — a punch time in local wall clock, which is what rounding works on. */
const clock = (iso: string | null) => {
  if (!iso) return null;
  const d = new Date(iso);
  return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
};
const punch = (
  user: string,
  kind: SimplePunch["kind"],
  day: number,
  hour: number,
  min = 0,
  breakMinutes: number | null = null,
): SimplePunch => ({ user_id: user, kind, at: at(day, hour, min), break_minutes: breakMinutes });

console.log("\na plain shift");
let t = totalsByPerson([punch("a", "in", 3, 8), punch("a", "out", 3, 16)]).get("a")!;
eq("eight hours", t.workedMs / HOUR, 8);
eq("no break time", [t.unpaidMs, t.paidMs], [0, 0]);
eq("one day", t.dayTotals.length, 1);

console.log("\nan unpaid break comes off the shift");
t = totalsByPerson([
  punch("a", "in", 3, 8),
  punch("a", "break_start", 3, 12, 0, 30),
  punch("a", "break_end", 3, 12, 30),
  punch("a", "out", 3, 16),
]).get("a")!;
eq("seven and a half hours worked", t.workedMs / HOUR, 7.5);
eq("half an hour unpaid", t.unpaidMs / HOUR, 0.5);
eq("nothing paid", t.paidMs, 0);

console.log("\na ten-minute break is paid and stays in");
t = totalsByPerson([
  punch("a", "in", 3, 8),
  punch("a", "break_start", 3, 10, 0, 10),
  punch("a", "break_end", 3, 10, 10),
  punch("a", "out", 3, 16),
]).get("a")!;
eq("full eight hours", t.workedMs / HOUR, 8);
eq("ten minutes paid", Math.round(t.paidMs / 60_000), 10);
eq("nothing unpaid", t.unpaidMs, 0);

console.log("\nan unfinished shift");
t = totalsByPerson([punch("a", "in", 3, 8)]).get("a")!;
eq("counts nothing until it is closed", t.workedMs, 0);
eq("but the day is still listed", t.dayTotals, [0]);

console.log("\nseveral days and several people");
const many = totalsByPerson([
  punch("a", "in", 3, 8),
  punch("a", "out", 3, 16),
  punch("a", "in", 4, 8),
  punch("a", "out", 4, 14),
  punch("b", "in", 3, 19),
  punch("b", "out", 3, 23),
]);
eq("person a has two days", many.get("a")!.dayTotals.length, 2);
eq("person a worked 14 hours", many.get("a")!.workedMs / HOUR, 14);
eq(
  "day totals are per day",
  many
    .get("a")!
    .dayTotals.map((ms) => ms / HOUR)
    .sort(),
  [6, 8],
);
eq("person b worked 4 hours", many.get("b")!.workedMs / HOUR, 4);
eq("only the people who punched appear", [...many.keys()].sort(), ["a", "b"]);

console.log("\ntwo shifts in one day");
t = totalsByPerson([
  punch("a", "in", 3, 6),
  punch("a", "out", 3, 10),
  punch("a", "in", 3, 18),
  punch("a", "out", 3, 22),
]).get("a")!;
eq("both count", t.workedMs / HOUR, 8);
eq("as one day", t.dayTotals.length, 1);

console.log("\npunches arriving out of order");
t = totalsByPerson([punch("a", "out", 3, 16), punch("a", "in", 3, 8)]).get("a")!;
eq("are sorted before pairing", t.workedMs / HOUR, 8);

console.log("\nthe day detail the roster table expands");
t = totalsByPerson([
  punch("a", "in", 3, 9),
  punch("a", "break_start", 3, 12),
  punch("a", "break_end", 3, 12, 30),
  punch("a", "out", 3, 17),
  punch("a", "in", 4, 9),
  punch("a", "out", 4, 13),
]).get("a")!;
eq("one entry per day", t.days.length, 2);
eq("oldest day first", t.days[0].date.getDate() < t.days[1].date.getDate(), true);
eq("gross keeps the break in", t.days[0].grossMs / HOUR, 8);
eq("worked takes the unpaid break out", t.days[0].workedMs / HOUR, 7.5);
eq("gross across the period", t.grossMs / HOUR, 12);
eq("one span on each day", [t.days[0].spans.length, t.days[1].spans.length], [1, 1]);
eq("the span carries both punch times", t.days[1].spans[0].outAt !== null, true);

console.log("\nstill on the clock");
t = totalsByPerson([punch("a", "in", 3, 9)]).get("a")!;
eq("the open span is still listed", t.days[0].spans.length, 1);
eq("with no clock-out", t.days[0].spans[0].outAt, null);
eq("and counts nothing", t.days[0].workedMs, 0);

console.log("\npunch rounding, off by default");
t = totalsByPerson([punch("a", "in", 3, 8, 2), punch("a", "out", 3, 16, 23)]).get("a")!;
eq("counts to the minute", t.workedMs / MINUTE, 8 * 60 + 21);

console.log("\nhalf-hour rounding: the examples from the rule");
// :00–:14 down to the hour, :15–:44 to the half hour, :45–:59 up.
for (const [min, want] of [
  [5, "13:00"],
  [13, "13:00"],
  [14, "13:00"],
  [15, "13:30"],
  [17, "13:30"],
  [35, "13:30"],
  [44, "13:30"],
  [45, "14:00"],
  [48, "14:00"],
] as const) {
  eq(`1:${String(min).padStart(2, "0")} reads ${want}`, clock(roundToHalfHour(new Date(at(3, 13, min))).toISOString()), want);
}
eq(
  "seconds don't move it: 1:14:59 is minute 14",
  clock(roundToHalfHour(new Date(2026, 7, 3, 13, 14, 59)).toISOString()),
  "13:00",
);
eq("only 30 turns it on", [0, 5, 10, 15, 30].map(halfHourRoundingOn), [false, false, false, false, true]);

console.log("\nhalf-hour rounding counts the hours");
t = totalsByPerson([punch("a", "in", 3, 8, 13), punch("a", "out", 3, 16, 48)], 30).get("a")!;
eq("8:13–4:48 counts as 8:00–5:00", t.workedMs / HOUR, 9);
eq("the span still shows the real times", [clock(t.days[0].spans[0].shownInAt), clock(t.days[0].spans[0].shownOutAt)], ["08:13", "16:48"]);
t = totalsByPerson([punch("a", "in", 3, 8, 13), punch("a", "out", 3, 16, 48)], 5).get("a")!;
eq("a retired 5-minute setting counts real times", t.workedMs / MINUTE, 8 * 60 + 35);
t = totalsByPerson([punch("a", "in", 3, 8, 13), punch("a", "out", 3, 16, 48)], 0).get("a")!;
eq("off counts real times", t.workedMs / MINUTE, 8 * 60 + 35);

console.log("\nhalf-hour rounding leaves breaks alone");
t = totalsByPerson(
  [
    punch("a", "in", 3, 8, 2),
    punch("a", "break_start", 3, 10, 5, 10),
    punch("a", "break_end", 3, 10, 15),
    punch("a", "break_start", 3, 12, 1, 30),
    punch("a", "break_end", 3, 12, 31),
    punch("a", "out", 3, 16, 50),
  ],
  30,
).get("a")!;
eq("a 10-minute break stays 10", Math.round(t.paidMs / MINUTE), 10);
eq("a 30-minute break stays 30", t.unpaidMs / MINUTE, 30);
eq("8:00–5:00 less the unpaid 30", t.workedMs / MINUTE, 9 * 60 - 30);

console.log("\nrounding never moves a punch onto another day");
// 11:50pm rounds to midnight, which belongs to the day it was punched.
t = totalsByPerson([punch("a", "in", 3, 20), punch("a", "out", 3, 23, 50)], 30).get("a")!;
eq("still one day", t.days.length, 1);
eq("still the 3rd", t.days[0].date.getDate(), 3);
eq("paid to midnight", t.workedMs / HOUR, 4);

console.log("");
console.log("a break that runs long counts as the length that was picked");
// 8:00 to 16:00 with a 30-minute break taken as 37: the shift pays 7.5 hours,
// not 7h23m, and the 7-minute overrun is reported rather than charged.
t = totalsByPerson([
  punch("a", "in", 3, 8),
  punch("a", "break_start", 3, 12, 0, 30),
  punch("a", "break_end", 3, 12, 37),
  punch("a", "out", 3, 16),
]).get("a")!;
eq("half an hour off the shift, not 37 minutes", t.unpaidMs / MINUTE, 30);
eq("seven and a half hours worked", t.workedMs / HOUR, 7.5);
eq("the overrun is reported", t.overBreakMs / MINUTE, 7);
eq("and nothing is flagged", t.incompleteBreaks, 0);

console.log("");
console.log("with the rule off, the clock time stands");
t = totalsByPerson(
  [
    punch("a", "in", 3, 8),
    punch("a", "break_start", 3, 12, 0, 30),
    punch("a", "break_end", 3, 12, 37),
    punch("a", "out", 3, 16),
  ],
  0,
  false,
).get("a")!;
eq("all 37 minutes come off", t.unpaidMs / MINUTE, 37);
eq("the overrun is still reported", t.overBreakMs / MINUTE, 7);

console.log("");
console.log("a break cut short counts as what it was, and is flagged");
t = totalsByPerson([
  punch("a", "in", 3, 8),
  punch("a", "break_start", 3, 12, 0, 30),
  punch("a", "break_end", 3, 12, 22),
  punch("a", "out", 3, 16),
]).get("a")!;
eq("only the 22 minutes come off", t.unpaidMs / MINUTE, 22);
eq("never rounded up to the full break", t.workedMs / MINUTE, 8 * 60 - 22);
eq("the day is flagged", t.days[0].incompleteBreaks, 1);
eq("and so is the period", t.incompleteBreaks, 1);

console.log("");
console.log("less than a minute short is the whole break");
const SECOND = 1000;
for (const cap of [true, false]) {
  const near = readBreak(30 * MINUTE - 59 * SECOND, 30, cap);
  eq(`59 seconds short counts as 30 (cap ${cap})`, near.countedMs / MINUTE, 30);
  eq(`and is not flagged (cap ${cap})`, near.incomplete, false);
  const minute = readBreak(29 * MINUTE, 30, cap);
  eq(`a full minute short counts as 29 (cap ${cap})`, minute.countedMs / MINUTE, 29);
  eq(`and is flagged (cap ${cap})`, minute.incomplete, true);
}
eq("a ten taken in 9:02 is a ten", readBreak(9 * MINUTE + 2 * SECOND, 10).countedMs / MINUTE, 10);
eq("exactly 30 is untouched", readBreak(30 * MINUTE, 30).countedMs / MINUTE, 30);

console.log("");
console.log("a paid ten is capped the same way, and stays paid");
t = totalsByPerson([
  punch("a", "in", 3, 8),
  punch("a", "break_start", 3, 10, 0, 10),
  punch("a", "break_end", 3, 10, 17),
  punch("a", "out", 3, 16),
]).get("a")!;
eq("ten minutes in the paid column", t.paidMs / MINUTE, 10);
eq("nothing deducted", t.unpaidMs, 0);
eq("the full eight hours", t.workedMs / HOUR, 8);

console.log("");
console.log("a break with no length picked is left alone");
const noLength = readBreak(37 * MINUTE, null);
eq("counted as the clock recorded it", noLength.countedMs / MINUTE, 37);
eq("nothing to be over", noLength.overMs, 0);
eq("and nothing to flag", noLength.incomplete, false);

console.log("\na shift past midnight counts whole on the day it was clocked in");
t = totalsByPerson([
  punch("a", "in", 3, 20),
  punch("a", "break_start", 4, 0, 30, 30),
  punch("a", "break_end", 4, 1, 0),
  punch("a", "out", 4, 2),
]).get("a")!;
eq("five and a half hours worked", t.workedMs / HOUR, 5.5);
eq("all on one day", t.dayTotals, [5.5 * HOUR]);
eq("the clock-in's day", t.days[0].key, new Date(2026, 7, 3).toDateString());
eq("one closed span, no open one", t.days[0].spans.map((s) => s.outAt != null), [true]);

console.log("\nnight shifts on back-to-back days stay apart");
t = totalsByPerson([
  punch("a", "in", 3, 22),
  punch("a", "out", 4, 6),
  punch("a", "in", 4, 22),
  punch("a", "out", 5, 6),
]).get("a")!;
eq("eight hours each, one per day", t.dayTotals, [8 * HOUR, 8 * HOUR]);
eq("on the two clock-in days", t.days.map((d) => d.date.getDate()), [3, 4]);

console.log("\na forgotten clock-out does not swallow the next day");
t = totalsByPerson([
  punch("a", "in", 3, 8),
  punch("a", "in", 5, 8),
  punch("a", "out", 5, 16),
]).get("a")!;
eq("the next shift counts on its own day", t.days.map((d) => d.date.getDate()), [3, 5]);
eq("eight hours", t.workedMs / HOUR, 8);

console.log("\na period keeps the shifts clocked in inside it");
const edge = [
  punch("a", "in", 2, 22), // previous period's last night
  punch("a", "out", 3, 6),
  punch("a", "in", 9, 22), // this period's last night
  punch("a", "out", 10, 6),
];
const kept = punchesInPeriod(edge, new Date(2026, 7, 3), new Date(2026, 7, 10));
eq(
  "the tail of last period's shift is left out, and this one's clock-out is kept",
  kept.map((p) => `${p.kind}@${new Date(p.at).getDate()}`),
  ["in@9", "out@10"],
);
eq("so the last night pays in full", totalsByPerson(kept).get("a")!.workedMs / HOUR, 8);

console.log("\nhours split by the location each shift was clocked in at");
const at_ = (p: SimplePunch, loc: string | null): SimplePunch => ({ ...p, location_id: loc });
t = totalsByPerson([
  at_(punch("a", "in", 3, 8), "main"),
  at_(punch("a", "break_start", 3, 12, 0, 30), "main"),
  at_(punch("a", "break_end", 3, 12, 30), "main"),
  at_(punch("a", "out", 3, 16), "main"),
  at_(punch("a", "in", 3, 18), "airport"),
  at_(punch("a", "out", 3, 21), "airport"),
  at_(punch("a", "in", 4, 8), "airport"),
  at_(punch("a", "out", 4, 12), "airport"),
  at_(punch("a", "in", 5, 9), null),
  at_(punch("a", "out", 5, 10), null),
]).get("a")!;
eq(
  "each location gets its own shifts, most hours first",
  t.byLocation.map((l) => [l.locationId, l.workedMs / HOUR]),
  [["main", 7.5], ["airport", 7], [null, 1]],
);
eq(
  "and the lines add up to the total",
  t.byLocation.reduce((n, l) => n + l.workedMs, 0),
  t.workedMs,
);
eq("each span knows its location", t.days[0].spans.map((s) => s.locationId), ["main", "airport"]);

console.log("\nthe clock-in decides, whatever the clock-out says");
t = totalsByPerson([
  at_(punch("a", "in", 3, 8), "main"),
  at_(punch("a", "out", 3, 12), "airport"),
]).get("a")!;
eq("all four hours at main", t.byLocation, [{ locationId: "main", workedMs: 4 * HOUR }]);

console.log("\na shift still on the clock adds no location line");
t = totalsByPerson([
  at_(punch("a", "in", 3, 8), "main"),
  at_(punch("a", "out", 3, 12), "main"),
  at_(punch("a", "in", 4, 8), "airport"),
]).get("a")!;
eq("only main, with its four hours", t.byLocation, [{ locationId: "main", workedMs: 4 * HOUR }]);
eq(
  "the open shift still shows where it is",
  t.days[1].spans.map((s) => [s.locationId, s.outAt]),
  [["airport", null]],
);

console.log("\nmoving location mid-shift keeps one time card and splits its hours");
// 8:00 clocked in at the fire department, tapped Traffic at 11:00, a 30-minute
// unpaid lunch at 13:00, out at 16:00.
const day = [
  at_(punch("a", "in", 3, 8), "fire"),
  at_(punch("a", "break_start", 3, 13, 0, 30), "fire"),
  at_(punch("a", "break_end", 3, 13, 30), "fire"),
  at_(punch("a", "out", 3, 16), "fire"),
];
const moves: LocationMove[] = [{ user_id: "a", at: at(3, 11), location_id: "traffic" }];
t = totalsByPerson(day, 0, true, moves).get("a")!;
eq("one time card", t.days[0].spans.length, 1);
eq("seven and a half hours, as without the move", t.workedMs / HOUR, 7.5);
eq(
  "three at fire; the lunch comes off traffic's five",
  t.byLocation.map((l) => [l.locationId, l.workedMs / HOUR]),
  [["traffic", 4.5], ["fire", 3]],
);
eq(
  "the shift lists them in the order worked",
  t.days[0].spans[0].byLocation.map((l) => l.locationId),
  ["fire", "traffic"],
);

console.log("\nback and forth adds up per place");
t = totalsByPerson(day, 0, true, [
  ...moves,
  { user_id: "a", at: at(3, 14), location_id: "fire" },
]).get("a")!;
eq(
  "fire 3 + 2, traffic 3 less lunch",
  t.byLocation.map((l) => [l.locationId, l.workedMs / HOUR]),
  [["fire", 5], ["traffic", 2.5]],
);

console.log("\nmoves outside the shift, or someone else's, change nothing");
t = totalsByPerson(day, 0, true, [
  { user_id: "a", at: at(3, 7), location_id: "traffic" },
  { user_id: "a", at: at(3, 17), location_id: "traffic" },
  { user_id: "b", at: at(3, 11), location_id: "traffic" },
]).get("a")!;
eq("all at fire", t.byLocation, [{ locationId: "fire", workedMs: 7.5 * HOUR }]);

console.log("\nrounding applies to the move too");
t = totalsByPerson(day, 30, true, [{ user_id: "a", at: at(3, 11, 10), location_id: "traffic" }]).get(
  "a",
)!;
eq(
  "11:10 counts from 11:00, like the shift it is in",
  t.byLocation.map((l) => [l.locationId, l.workedMs / HOUR]),
  [["traffic", 4.5], ["fire", 3]],
);

console.log("\nsplitByLocation on its own");
eq(
  "no moves: the whole shift at the clock-in's place",
  splitByLocation(at(3, 8), at(3, 12), "fire", []),
  [{ locationId: "fire", workedMs: 4 * HOUR }],
);
eq(
  "a move at the clock-in minute is not a second place",
  splitByLocation(at(3, 8), at(3, 12), "fire", [{ at: at(3, 8), location_id: "traffic" }]),
  [{ locationId: "fire", workedMs: 4 * HOUR }],
);

console.log("\npunches from before locations existed");
t = totalsByPerson([punch("a", "in", 3, 8), punch("a", "out", 3, 16)]).get("a")!;
eq("all filed under no location", t.byLocation, [{ locationId: null, workedMs: 8 * HOUR }]);
eq("no shifts, no lines", hoursByLocation([]), []);

console.log("\nautomatic meal break");
const meal = { minutes: 30, afterHours: 6 };
const withId = (p: SimplePunch, id: string): SimplePunch => ({ ...p, id });
const eight = [withId(punch("a", "in", 3, 8), "in-1"), punch("a", "out", 3, 16)];
t = totalsByPerson(eight, 0, true, [], undefined, () => meal).get("a")!;
eq("30 min off an 8-hour shift", [t.workedMs / HOUR, t.autoMealMs / MINUTE], [7.5, 30]);
eq("kept apart from punched breaks", t.unpaidMs, 0);
eq("on the span too", t.days[0].spans[0].autoMealMs / MINUTE, 30);
t = totalsByPerson(
  [punch("a", "in", 3, 8), punch("a", "out", 3, 13)],
  0, true, [], undefined, () => meal,
).get("a")!;
eq("not on a shift under the minimum", t.autoMealMs, 0);
t = totalsByPerson(
  [
    punch("a", "in", 3, 8),
    punch("a", "break_start", 3, 12, 0, 30),
    punch("a", "break_end", 3, 12, 30),
    punch("a", "out", 3, 16),
  ],
  0, true, [], undefined, () => meal,
).get("a")!;
eq("no double charge after a punched meal break", [t.workedMs / HOUR, t.autoMealMs], [7.5, 0]);
t = totalsByPerson(
  [
    punch("a", "in", 3, 8),
    punch("a", "break_start", 3, 10, 0, 10),
    punch("a", "break_end", 3, 10, 10),
    punch("a", "out", 3, 16),
  ],
  0, true, [], undefined, () => meal,
).get("a")!;
eq("a paid 10 is not a meal break", t.autoMealMs / MINUTE, 30);
// A break with no length on it: added on the card without one, or from an old
// app build. Judged by how long it lasted, not assumed to be a meal.
t = totalsByPerson(
  [
    punch("a", "in", 3, 8),
    punch("a", "break_start", 3, 10, 0, null),
    punch("a", "break_end", 3, 10, 5),
    punch("a", "out", 3, 16),
  ],
  0, true, [], undefined, () => meal,
).get("a")!;
eq("a 5-minute break with no length keeps the meal break", t.autoMealMs / MINUTE, 30);
t = totalsByPerson(
  [
    punch("a", "in", 3, 8),
    punch("a", "break_start", 3, 12, 0, null),
    punch("a", "break_end", 3, 12, 45),
    punch("a", "out", 3, 16),
  ],
  0, true, [], undefined, () => meal,
).get("a")!;
eq("a 45-minute break with no length is the meal break", [t.autoMealMs, t.unpaidMs / MINUTE], [0, 45]);
t = totalsByPerson(
  [
    punch("a", "in", 3, 8),
    punch("a", "break_start", 3, 12, 0, 30),
    punch("a", "break_end", 3, 12, 20),
    punch("a", "out", 3, 16),
  ],
  0, true, [], undefined, () => meal,
).get("a")!;
eq("a picked 30 cut short still counts as the meal", t.autoMealMs, 0);
t = totalsByPerson(eight, 0, true, [], undefined, () => meal, (id) => (id === "in-1" ? 0 : null)).get("a")!;
eq("a correction to 0 removes it", [t.workedMs / HOUR, t.autoMealMs], [8, 0]);
t = totalsByPerson(eight, 0, true, [], undefined, () => meal, () => 15).get("a")!;
eq("a correction to 15 takes 15", t.autoMealMs / MINUTE, 15);
t = totalsByPerson(eight, 0, true, [], undefined, () => null, () => 20).get("a")!;
eq("a correction applies even with the rule off", t.autoMealMs / MINUTE, 20);
t = totalsByPerson(eight, 0, true, [], undefined, () => ({ minutes: 60, afterHours: 0 })).get("a")!;
eq("60 minutes, any length", t.workedMs / HOUR, 7);
eq("never more than the shift", autoMealMs(20 * MINUTE, 0, false, { minutes: 30, afterHours: 0 }), 20 * MINUTE);
t = totalsByPerson(eight, 0, true, [], undefined, () => meal).get("a")!;
eq("location split adds up", t.byLocation, [{ locationId: null, workedMs: 7.5 * HOUR }]);

console.log(
  failures === 0 ? "\nAll timecard checks passed.\n" : `\n${failures} check(s) failed.\n`,
);
process.exit(failures === 0 ? 0 : 1);
