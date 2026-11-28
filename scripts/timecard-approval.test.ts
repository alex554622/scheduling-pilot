/** Timecard approval state. Run with `bun scripts/timecard-approval.test.ts`. */
import {
  approvalState,
  approvalToRemove,
  canApprovePeriod,
  isDayApproved,
  overlaps,
  type TimecardApproval,
} from "../src/lib/timecard-approval";

let failures = 0;
const ok = (name: string, cond: boolean, detail = "") => {
  console.log(`  ${cond ? "ok  " : "FAIL"} ${name}${cond || !detail ? "" : ` — ${detail}`}`);
  if (!cond) failures++;
};

const ap = (id: string, start: string, end: string): TimecardApproval => ({
  id,
  user_id: "u1",
  company_id: "c1",
  period_start: start,
  period_end: end,
  approved_by: "m1",
  approved_at: "2026-11-20T15:00:00Z",
});

const week1 = ap("w1", "2026-11-09", "2026-11-15");
const fortnight = ap("f1", "2026-11-16", "2026-11-29");

ok(
  "ranges sharing an end day overlap",
  overlaps("2026-11-01", "2026-11-07", "2026-11-07", "2026-11-13"),
);
ok(
  "adjacent ranges do not overlap",
  !overlaps("2026-11-01", "2026-11-07", "2026-11-08", "2026-11-14"),
);

ok("nothing approved", approvalState([], "2026-11-09", "2026-11-15").kind === "none");
ok(
  "an approval of another period leaves this one alone",
  approvalState([fortnight], "2026-11-09", "2026-11-15").kind === "none",
);

const exact = approvalState([week1, fortnight], "2026-11-09", "2026-11-15");
ok(
  "the same week is approved, exactly",
  exact.kind === "approved" && exact.exact && exact.approval.id === "w1",
);

const inside = approvalState([fortnight], "2026-11-23", "2026-11-29");
ok(
  "a week inside an approved fortnight is approved, not exactly",
  inside.kind === "approved" && !inside.exact && inside.approval.id === "f1",
);

const across = approvalState([week1, fortnight], "2026-11-09", "2026-11-22");
ok(
  "a fortnight across two approvals is partial, both listed in order",
  across.kind === "partial" && across.approvals.map((a) => a.id).join() === "w1,f1",
  JSON.stringify(across),
);
const half = approvalState([week1], "2026-11-09", "2026-11-22");
ok(
  "a fortnight with one approved week is partial",
  half.kind === "partial" && half.approvals.length === 1,
);

ok("a day in an approval is locked", isDayApproved([week1], "2026-11-15"));
ok("the day after is not", !isDayApproved([week1], "2026-11-16"));

ok(
  "an open, started period can be approved",
  canApprovePeriod([week1], "2026-11-16", "2026-11-22", "2026-11-18"),
);
ok("a future period cannot", !canApprovePeriod([], "2026-11-30", "2026-12-06", "2026-11-28"));
ok("a period starting today can", canApprovePeriod([], "2026-11-28", "2026-12-04", "2026-11-28"));
ok(
  "an approved period cannot be approved again",
  !canApprovePeriod([week1], "2026-11-09", "2026-11-15", "2026-11-28"),
);
ok(
  "a partly approved period cannot be approved",
  !canApprovePeriod([week1], "2026-11-09", "2026-11-22", "2026-11-28"),
);

ok(
  "un-approve removes the exact approval",
  approvalToRemove([week1], "2026-11-09", "2026-11-15")?.id === "w1",
);
ok(
  "un-approve on a week inside a fortnight removes the fortnight",
  approvalToRemove([fortnight], "2026-11-16", "2026-11-22")?.id === "f1",
);
ok(
  "nothing to un-approve on a partial period",
  approvalToRemove([week1], "2026-11-09", "2026-11-22") === null,
);

console.log(failures ? `\n${failures} failed` : "\nall passed");
process.exit(failures ? 1 : 0);
