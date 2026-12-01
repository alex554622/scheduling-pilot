import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { translate } from "@/lib/i18n";

/**
 * The pay codes a timecard note can carry, from the department's scheduling
 * sheet ("PD SCHEDULING INFO"): its Time off and Pay categories lists, in the
 * sheet's order. The sheet's Hours list is shift times, not codes, and is left
 * out on purpose.
 *
 * This is the standard list. A company's own list lives in `pay_codes` and is
 * changed by its admins and supervisors (see `usePayCodes`).
 *
 * A note stores its code as text, so removing or renaming a code leaves older
 * notes reading, and totalling, as they were.
 */

export const TIME_OFF_CODES = [
  "Holiday",
  "Bereavement",
  "Sick",
  "Vacation",
  "Admin Taken",
  "Comp-Time",
  "Floating Holiday",
] as const;

export const PAY_CATEGORY_CODES = [
  "Safety Holiday OT= SOH",
  "OJI-Safety",
  "Safety light duty",
  "Regular Holiday= RH",
  "Training=TR",
  "Jury Duty",
  "Brevmnt=BV",
  "Comp-Time earned=CE",
  "Comp-Time Taken=CT",
  "Holiday=H",
  "Sick=S",
  "SF Reg Holiday=SRH",
  "Safety Overtime=SOT",
  "Union Release Time= URT",
  "MD Leave",
  "Safety-Military Leave",
  "Safety Reg. Earnings=SP",
  "Safety-Admin Leave",
  "Holiday Worked= OH",
  "Admin leave w/pay",
  "OJI-Safety Dr. Appt",
  "Light Duty",
  "Regular Earnings= P",
  "Overtime= O",
  "FMLA- Sick",
  "FMLA- Vacation",
  "FMLA-No Pay",
  "Overtime-Records Management=OTR",
] as const;

export type PayCodeCategory = "time_off" | "pay_category";
export type PayCodeLists = Record<PayCodeCategory, string[]>;

/** The standard list, for a company that has not set its own. */
export const DEFAULT_PAY_CODES: PayCodeLists = {
  time_off: [...TIME_OFF_CODES],
  pay_category: [...PAY_CATEGORY_CODES],
};

export const PAY_CODES_KEY = "pay-codes";

/**
 * A company's pay codes. `custom` is false while it still uses the standard
 * list — including before 20261218120000_company_pay_codes.sql is applied,
 * when `missing` says the codes can't be changed yet.
 */
export function usePayCodes(companyId: string | null | undefined) {
  const q = useQuery({
    queryKey: [PAY_CODES_KEY, companyId],
    enabled: !!companyId,
    retry: false,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("pay_codes" as never)
        .select("category, label, sort_order")
        .eq("company_id", companyId!)
        .order("sort_order", { ascending: true });
      if (error) {
        if (/pay_codes|schema cache/i.test(error.message)) return { rows: null, missing: true };
        throw error;
      }
      return {
        rows: (data ?? []) as unknown as { category: PayCodeCategory; label: string }[],
        missing: false,
      };
    },
  });
  const rows = q.data?.rows;
  const custom = !!rows && rows.length > 0;
  const lists: PayCodeLists = custom
    ? {
        time_off: rows.filter((r) => r.category === "time_off").map((r) => r.label),
        pay_category: rows.filter((r) => r.category === "pay_category").map((r) => r.label),
      }
    : DEFAULT_PAY_CODES;
  return { lists, custom, missing: !!q.data?.missing, isLoading: q.isLoading, error: q.error };
}

/**
 * Add or remove one code. While the company is still on the standard list,
 * the whole list is saved first with the change in it; after that only the
 * one row changes.
 */
export function usePayCodeChange(companyId: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: {
      action: "add" | "remove";
      category: PayCodeCategory;
      label: string;
      /** What the company has now, from `usePayCodes`. */
      lists: PayCodeLists;
      custom: boolean;
    }) => {
      if (!companyId) throw new Error(translate("Pick a company first."));
      const label = v.label.trim();
      if (!label) throw new Error(translate("Type the code first."));
      const table = supabase.from("pay_codes" as never);
      const current = v.lists[v.category];
      if (v.action === "add" && current.some((c) => c.toLowerCase() === label.toLowerCase()))
        throw new Error(translate("That code is already on the list."));
      const total = v.lists.time_off.length + v.lists.pay_category.length;
      if (v.action === "remove" && total <= 1)
        throw new Error(translate("Keep at least one code on the list."));

      if (!v.custom) {
        const next: PayCodeLists = {
          ...v.lists,
          [v.category]:
            v.action === "add" ? [...current, label] : current.filter((c) => c !== label),
        };
        const rows = (["time_off", "pay_category"] as const).flatMap((category) =>
          next[category].map((l, i) => ({
            company_id: companyId,
            category,
            label: l,
            sort_order: i,
          })),
        );
        const { error } = await table.insert(rows as never);
        if (error) throw error;
        return;
      }
      if (v.action === "add") {
        const { error } = await table.insert({
          company_id: companyId,
          category: v.category,
          label,
          sort_order: current.length,
        } as never);
        if (error) throw error;
      } else {
        const { error } = await table
          .delete()
          .eq("company_id", companyId)
          .eq("category", v.category)
          .eq("label", label);
        if (error) throw error;
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: [PAY_CODES_KEY, companyId] }),
  });
}

/**
 * The plain overtime code ("Overtime= O"): its hours are reported as ordinary
 * Overtime rather than on a line of their own. Other overtime-like codes
 * (Safety Overtime, Records Management) keep their own line.
 */
export function isOvertimeCode(code: string): boolean {
  return /^overtime\s*(=\s*o)?$/i.test(code.trim());
}

export type HourSplit ={ regularMs: number; overtimeMs: number; doubleTimeMs: number };

/**
 * The split with the hours worked on pay-coded days taken out, so Regular is
 * only what was worked with no pay type. Coded hours come out of regular
 * first, then overtime, then double time. The total worked is not touched:
 * every hour still counts, under its code instead of as regular.
 */
export function withoutCodedHours(split: HourSplit, codedMs: number): HourSplit {
  let left = Math.max(0, codedMs);
  const take = (ms: number) => {
    const n = Math.min(ms, left);
    left -= n;
    return ms - n;
  };
  const regularMs = take(split.regularMs);
  const overtimeMs = take(split.overtimeMs);
  const doubleTimeMs = take(split.doubleTimeMs);
  return { regularMs, overtimeMs, doubleTimeMs };
}

/** Each code's hours over the notes given, in the order the codes first appear. */
export function payCodeTotals(
  notes: { kind: string; pay_code?: string | null; hours: number | null }[],
): { code: string; hours: number }[] {
  const sums = new Map<string, number>();
  for (const n of notes) {
    if (n.kind !== "pay_code" || !n.pay_code) continue;
    sums.set(n.pay_code, (sums.get(n.pay_code) ?? 0) + Number(n.hours ?? 0));
  }
  return [...sums].map(([code, hours]) => ({ code, hours }));
}
