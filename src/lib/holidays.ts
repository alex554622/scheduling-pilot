import { useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { translate } from "@/lib/i18n";

/**
 * A company's preset holidays (`company_holidays`). On a holiday a timecard
 * day counts by itself: scheduled with no clock-in is Holiday for the
 * scheduled hours; clocked in is Holiday Worked for the hours worked. A pay
 * type set by hand on the day wins. Only admins add or remove holidays.
 */
export type Holiday = {
  id: string;
  day: string;
  name: string;
  /** Null: the whole company. */
  position_id: string | null;
};

/** The pay codes a holiday puts on the day. */
export const HOLIDAY_OFF_CODE = "Holiday";
export const HOLIDAY_WORKED_CODE = "Holiday Worked= OH";

export const HOLIDAYS_KEY = "company-holidays";

/**
 * Holidays between two "YYYY-MM-DD" days, inclusive (either end open). An
 * empty list, and `missing`, before 20261221120000_company_holidays.sql.
 */
export function useHolidays(companyId: string | null | undefined, from?: string, to?: string) {
  const q = useQuery({
    queryKey: [HOLIDAYS_KEY, companyId, from ?? null, to ?? null],
    enabled: !!companyId,
    retry: false,
    staleTime: 60_000,
    queryFn: async () => {
      let req = supabase
        .from("company_holidays" as never)
        .select("id, day, name, position_id")
        .eq("company_id", companyId!)
        .order("day", { ascending: true });
      if (from) req = req.gte("day", from);
      if (to) req = req.lte("day", to);
      const { data, error } = await req;
      if (error) {
        if (/company_holidays|schema cache/i.test(error.message))
          return { rows: [] as Holiday[], missing: true };
        throw error;
      }
      return { rows: (data ?? []) as unknown as Holiday[], missing: false };
    },
  });
  return {
    holidays: q.data?.rows ?? [],
    missing: !!q.data?.missing,
    isLoading: q.isLoading,
    error: q.error,
  };
}

/** The positions a person holds, for matching position-only holidays. */
export function usePersonPositions(userId: string | null | undefined) {
  const q = useQuery({
    queryKey: ["person-positions", userId],
    enabled: !!userId,
    staleTime: 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("employee_positions")
        .select("position_id")
        .eq("employee_id", userId!);
      if (error) return [] as string[];
      return (data ?? []).map((r) => r.position_id as string);
    },
  });
  return q.data ?? [];
}

/**
 * One person's holidays between two days, by day: their card's company's
 * whole-company holidays, plus any holiday set for a position they hold — in
 * whichever company that position is. Someone in two companies (Police and
 * Parking/Traffic) gets their Parking Enforcement holiday on either card.
 */
export function usePersonHolidays(
  userId: string | null | undefined,
  companyId: string | null | undefined,
  from: string,
  to: string,
) {
  const positionIds = usePersonPositions(userId);
  const q = useQuery({
    queryKey: [HOLIDAYS_KEY, "person", userId, companyId, positionIds.join(","), from, to],
    enabled: !!userId && !!companyId,
    retry: false,
    staleTime: 60_000,
    queryFn: async () => {
      const either = [`company_id.eq.${companyId}`];
      if (positionIds.length) either.push(`position_id.in.(${positionIds.join(",")})`);
      const { data, error } = await supabase
        .from("company_holidays" as never)
        .select("id, day, name, position_id, company_id")
        .gte("day", from)
        .lte("day", to)
        .or(either.join(","));
      if (error) return [] as (Holiday & { company_id: string })[];
      return (data ?? []) as unknown as (Holiday & { company_id: string })[];
    },
  });
  return useMemo(() => {
    const own = (q.data ?? []).filter((h) =>
      h.position_id ? positionIds.includes(h.position_id) : h.company_id === companyId,
    );
    return holidaysFor(own, positionIds);
  }, [q.data, positionIds, companyId]);
}

/**
 * Each day that is a holiday for someone in `positionIds`: "YYYY-MM-DD" →
 * holiday. A whole-company holiday counts for everyone.
 */
export function holidaysFor(holidays: Holiday[], positionIds: string[]): Map<string, Holiday> {
  const mine = new Set(positionIds);
  const m = new Map<string, Holiday>();
  for (const h of holidays) {
    if (h.position_id && !mine.has(h.position_id)) continue;
    if (!m.has(h.day) || !h.position_id) m.set(h.day, h);
  }
  return m;
}

export function useHolidayChange(companyId: string | null | undefined) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (
      v:
        | { action: "add"; day: string; name: string; positionId: string | null }
        | { action: "remove"; id: string },
    ) => {
      if (!companyId) throw new Error(translate("Pick a company first."));
      const table = supabase.from("company_holidays" as never);
      if (v.action === "remove") {
        const { error } = await table.delete().eq("id", v.id);
        if (error) throw error;
        return;
      }
      const name = v.name.trim();
      if (!v.day) throw new Error(translate("Pick the day first."));
      if (!name) throw new Error(translate("Name the holiday first."));
      const { error } = await table.insert({
        company_id: companyId,
        day: v.day,
        name,
        position_id: v.positionId,
      } as never);
      if (error) {
        if (/duplicate|unique/i.test(error.message))
          throw new Error(translate("That day is already a holiday for them."));
        throw error;
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: [HOLIDAYS_KEY, companyId] }),
  });
}
