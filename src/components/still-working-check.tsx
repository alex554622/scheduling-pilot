import { useEffect, useState } from "react";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth";
import { useMemberRules } from "@/lib/team-rules";
import { localeTag, useT } from "@/lib/i18n";
import { errorMessage } from "@/lib/error-message";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";

/**
 * "Are you still working?" — asked once per shift, after the hours set in
 * Company rules or Position rules (`still_working_hours`, 0 = off).
 *
 * The server sends the same question as a push at the same moment
 * (push_still_working, 20270108120000_still_working_check.sql), which reaches
 * someone with the app shut. This is the answer screen: it shows on any page of
 * the app once the time is up, and again when the push is tapped.
 *
 *   Yes → nothing changes; not asked again this shift.
 *   No  → remember to clock out, and let the admin know they forgot, so the
 *         time card gets fixed. "Let my admin know" does that for them
 *         (report_forgot_clock_out).
 */

const answeredKey = (punchId: string) => `still-working:${punchId}`;

function wasAnswered(punchId: string) {
  try {
    return localStorage.getItem(answeredKey(punchId)) != null;
  } catch {
    return false;
  }
}

function markAnswered(punchId: string, answer: "yes" | "no") {
  try {
    localStorage.setItem(answeredKey(punchId), answer);
  } catch {
    /* private mode: it may ask again on the next visit, which is harmless */
  }
}

function fmtDuration(ms: number) {
  const mins = Math.max(0, Math.floor(ms / 60_000));
  return `${Math.floor(mins / 60)}h ${String(mins % 60).padStart(2, "0")}m`;
}

export function StillWorkingCheck() {
  const t = useT("time");
  const navigate = useNavigate();
  const { user, company } = useAuth();
  const { rulesFor } = useMemberRules();
  const hours = Number(rulesFor(user?.id).still_working_hours ?? 0);
  const on = !!user && !!company?.id && hours > 0;

  // The current shift's clock-in, if they are on the clock. Under the
  // "last-punch" key, so the realtime watch in `useBreakReminder` refreshes it
  // whenever this person punches.
  const shiftQ = useQuery({
    queryKey: ["last-punch", user?.id, company?.id, "clock-in"],
    enabled: on,
    refetchInterval: 5 * 60_000,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("time_punches")
        .select("id, kind, at")
        .eq("company_id", company!.id)
        .eq("user_id", user!.id)
        .in("kind", ["in", "out"])
        .lte("at", new Date().toISOString())
        .order("at", { ascending: false })
        .limit(1)
        .maybeSingle();
      if (error) throw error;
      return data?.kind === "in" ? { id: data.id as string, at: data.at as string } : null;
    },
  });
  const shift = on ? (shiftQ.data ?? null) : null;
  const dueAt = shift ? new Date(shift.at).getTime() + hours * 3_600_000 : null;

  const [due, setDue] = useState(false);
  useEffect(() => {
    setDue(false);
    if (!shift || dueAt == null || wasAnswered(shift.id)) return;
    const wait = dueAt - Date.now();
    if (wait <= 0) {
      setDue(true);
      return;
    }
    const id = setTimeout(() => setDue(true), wait);
    return () => clearTimeout(id);
  }, [shift?.id, dueAt]);

  const [step, setStep] = useState<"ask" | "no">("ask");
  const [told, setTold] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    setStep("ask");
    setTold(false);
    setErr(null);
  }, [shift?.id]);

  const tellAdmin = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("report_forgot_clock_out" as never);
      if (error) throw error;
    },
    onSuccess: () => {
      setErr(null);
      setTold(true);
    },
    onError: (e: unknown) => setErr(errorMessage(e)),
  });

  if (!shift || !due) return null;

  const close = (answer: "yes" | "no") => {
    markAnswered(shift.id, answer);
    setDue(false);
  };
  const since = new Date(shift.at).toLocaleTimeString(localeTag(), {
    hour: "numeric",
    minute: "2-digit",
  });
  const onFor = fmtDuration(Date.now() - new Date(shift.at).getTime());

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        // Closing without an answer: ask again next time the app opens.
        if (!open) setDue(false);
      }}
    >
      <DialogContent className="sm:max-w-md">
        {step === "ask" ? (
          <>
            <DialogHeader>
              <DialogTitle>{t("Are you still working?")}</DialogTitle>
              <DialogDescription>
                {t("You have been clocked in for {time}, since {since}.", { time: onFor, since })}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2 sm:gap-2">
              <Button variant="outline" onClick={() => setStep("no")}>
                {t("No, I'm done")}
              </Button>
              <Button onClick={() => close("yes")}>{t("Yes, I'm still working")}</Button>
            </DialogFooter>
          </>
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{t("Remember to clock out")}</DialogTitle>
              <DialogDescription>
                {t(
                  "Clock out now, and let your admin know you forgot to clock out so they can fix your time card.",
                )}
              </DialogDescription>
            </DialogHeader>
            {told && (
              <p className="text-sm text-emerald-600 dark:text-emerald-400">
                {t("Your admin and supervisor were told. They will fix your time card.")}
              </p>
            )}
            {err && <p className="text-sm text-destructive">{err}</p>}
            <DialogFooter className="gap-2 sm:gap-2">
              <Button
                variant="outline"
                disabled={told || tellAdmin.isPending}
                onClick={() => tellAdmin.mutate()}
              >
                {told ? t("Admin told") : t("Let my admin know")}
              </Button>
              <Button
                onClick={() => {
                  close("no");
                  void navigate({ to: "/timeclock" });
                }}
              >
                {t("Go to clock out")}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
