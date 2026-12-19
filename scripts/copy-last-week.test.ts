/**
 * Copy last week takes only the shifts on the grid it was pressed from.
 * Run with `bun scripts/copy-last-week.test.ts`.
 *
 * It used to take every shift the person could read. A supervisor can read
 * every department's, so the database refused the whole copy: "new row
 * violates row-level security policy".
 */
import { planWeekCopy, type SourceShift } from "../src/lib/schedule-clipboard";

let failures = 0;
function is(name: string, got: unknown, want: unknown) {
  if (JSON.stringify(got) === JSON.stringify(want)) console.log(`  ok   ${name}`);
  else {
    failures++;
    console.log(`  FAIL ${name} — got ${JSON.stringify(got)}`);
  }
}

const at = (day: number, h: number) => new Date(2026, 11, day, h).toISOString();
const shift = (id: string, who: string | null, day: number, dept: string | null = null) => ({
  id,
  employee_id: who,
  department_id: dept,
  position: "Officer",
  color: "primary",
  starts_at: at(day, 22),
  ends_at: at(day + 1, 6),
  published: true,
});

const weeks = {
  lastWeek: [
    shift("1", "mine", 21),
    shift("2", "other", 21),
    shift("3", null, 22, "parking"),
    shift("4", null, 22, "patrol"),
  ],
  thisWeek: [shift("5", "mine", 28), shift("6", "other", 28)],
};
const plan = (includes: (s: SourceShift) => boolean) =>
  planWeekCopy(weeks, "2026-12-20", "2026-12-27", "co", includes);

const mine = plan((s) =>
  s.employee_id ? s.employee_id === "mine" : s.department_id === "parking",
);
is(
  "only the grid's shifts are copied",
  mine.replaceRows.map((r) => r.employee_id),
  ["mine", null],
);
is("an open shift keeps its department", mine.replaceRows[1].department_id, "parking");
is("only the grid's shifts are removed", mine.existingIds, ["5"]);
is("counts match what is copied", [mine.lastWeek, mine.existingPublished], [2, 1]);
is(
  "one already there is skipped when adding",
  mine.addRows.map((r) => r.employee_id),
  [null],
);
is(
  "same day and time a week on, overnight kept",
  [mine.replaceRows[0].starts_at, mine.replaceRows[0].ends_at],
  [at(28, 22), at(29, 6)],
);
is(
  "copies are drafts",
  mine.replaceRows.every((r) => !r.published),
  true,
);
is("an admin's grid copies everything", plan(() => true).replaceRows.length, 4);

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
