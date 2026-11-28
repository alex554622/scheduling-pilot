/**
 * Checks for schedule-based overtime. Run with `bun scripts/schedule-overtime.test.ts`.
 */
import { scheduleOvertimeMs, splitBySchedule } from "../src/lib/schedule-overtime";
import type { ScheduledShift } from "../src/lib/lateness";

let failures = 0;
function eq<T>(name: string, actual: T, expected: T) {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a === e) console.log(`  ok   ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name} — got ${a}, expected ${e}`);
  }
}

const MIN = 60_000;
const U = "u1";
const at = (h: number, m = 0, day = 28) => new Date(2026, 10, day, h, m).getTime();
const shift = (id: string, h0: number, h1: number, published = true, day = 28): ScheduledShift => ({
  id,
  employee_id: U,
  starts_at: new Date(at(h0, 0, day)).toISOString(),
  ends_at: new Date(at(h1, 0, day)).toISOString(),
  published,
});
const span = (inMs: number, outMs: number, unpaidMs = 0) => ({ inMs, outMs, workedMs: outMs - inMs - unpaidMs });
const mins = (xs: number[]) => xs.map((x) => Math.round(x / MIN));

const s7to21 = [shift("a", 7, 21)];

console.log("schedule-based overtime");
eq("on schedule: no overtime", mins(scheduleOvertimeMs([span(at(7), at(21))], s7to21, U, 30)), [0]);
eq(
  "45 min after the shift is all overtime",
  mins(scheduleOvertimeMs([span(at(7), at(21, 45))], s7to21, U, 30)),
  [45],
);
eq(
  "20 min early stays regular, 45 late is overtime",
  mins(scheduleOvertimeMs([span(at(6, 40), at(21, 45))], s7to21, U, 30)),
  [45],
);
eq(
  "exactly the threshold counts",
  mins(scheduleOvertimeMs([span(at(6, 30), at(21))], s7to21, U, 30)),
  [30],
);
eq(
  "29 min after is regular",
  mins(scheduleOvertimeMs([span(at(7), at(21, 29))], s7to21, U, 30)),
  [0],
);
eq(
  "both sides past the threshold",
  mins(scheduleOvertimeMs([span(at(6), at(22))], s7to21, U, 30)),
  [120],
);
eq(
  "threshold 0: any minute outside is overtime",
  mins(scheduleOvertimeMs([span(at(6, 55), at(21))], s7to21, U, 0)),
  [5],
);
eq(
  "no published shift: no overtime",
  mins(scheduleOvertimeMs([span(at(6), at(22))], [shift("a", 7, 21, false)], U, 30)),
  [0],
);
eq("no shift at all: no overtime", mins(scheduleOvertimeMs([span(at(6), at(22))], [], U, 30)), [0]);
eq(
  "someone else's shift doesn't count",
  mins(scheduleOvertimeMs([span(at(6), at(22))], [{ ...s7to21[0], employee_id: "u2" }], U, 30)),
  [0],
);
// Clocked out for lunch and back: the after-shift time is the second span's.
eq(
  "two clock-ins on one shift are judged together",
  mins(scheduleOvertimeMs([span(at(7), at(12)), span(at(12, 30), at(21, 40))], s7to21, U, 30)),
  [0, 40],
);
// 20 + 20 minutes early, split over two spans before the shift — 40 ≥ 30.
eq(
  "one side summed across spans",
  mins(
    scheduleOvertimeMs([span(at(6, 20), at(6, 40)), span(at(6, 40), at(21))], s7to21, U, 30),
  ),
  [20, 20],
);
eq(
  "overtime never exceeds the paid time",
  // 20:00–22:00 with a 70-minute unpaid break: 60 min after the shift, 50 paid.
  mins(scheduleOvertimeMs([span(at(20), at(22), 70 * MIN)], s7to21, U, 30)),
  [50],
);
// Overnight: scheduled 20:00–04:00, out at 05:00.
eq(
  "overnight shift, stayed an hour",
  mins(
    scheduleOvertimeMs(
      [span(at(20), at(5, 0, 29))],
      [
        {
          id: "n",
          employee_id: U,
          starts_at: new Date(at(20)).toISOString(),
          ends_at: new Date(at(4, 0, 29)).toISOString(),
          published: true,
        },
      ],
      U,
      30,
    ),
  ),
  [60],
);
eq(
  "a still-open span is skipped",
  mins(scheduleOvertimeMs([{ inMs: at(6), outMs: at(6), workedMs: 0 }], s7to21, U, 30)),
  [0],
);

console.log("\nperiod split");
const H = 60 * MIN;
eq("regular + overtime add up", splitBySchedule([10 * H, 8 * H], [H, 0]), {
  regularMs: 17 * H,
  overtimeMs: H,
  doubleTimeMs: 0,
});
eq("no weekly rule: 50 hours with none outside is all regular", splitBySchedule([50 * H], [0]), {
  regularMs: 50 * H,
  overtimeMs: 0,
  doubleTimeMs: 0,
});

console.log(failures === 0 ? "\nAll schedule-overtime checks passed.\n" : `\n${failures} check(s) failed.\n`);
process.exit(failures === 0 ? 0 : 1);
