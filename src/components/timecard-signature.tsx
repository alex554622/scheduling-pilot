/**
 * E-signing a time card. With the company rule `timecard_signatures` on, an
 * employee reviews their own card for a pay period and signs it — with a
 * finger on a phone or tablet, a pen/stylus, or a mouse. They can keep the
 * signature to sign with one tap next time. The server stamps when it was
 * signed (sign_timecard() in 20270102120000_timecard_signatures.sql), and the
 * signature prints in the card's "Employee signature" box.
 */

import { useCallback, useEffect, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, PenLine, RotateCcw, ShieldCheck, Trash2 } from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toDayString } from "@/lib/day-string";
import { localeTag, useT } from "@/lib/i18n";

export interface TimecardSignature {
  image: string;
  signed_at: string;
}

/** The signature on one person's card for one period, or null. */
export function useTimecardSignature(
  userId: string | null | undefined,
  periodStart: Date,
  /** Inclusive: the period's last day. */
  periodEnd: Date,
) {
  const start = toDayString(periodStart);
  const end = toDayString(periodEnd);
  return useQuery<TimecardSignature | null>({
    queryKey: ["timecard-signature", userId, start, end],
    enabled: !!userId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("timecard_signatures" as never)
        .select("image, signed_at")
        .eq("user_id", userId!)
        .eq("period_start", start)
        .eq("period_end", end)
        .maybeSingle();
      // Until the migration is applied there is no table: show nothing.
      if (error) {
        if (/timecard_signatures|schema cache/i.test(error.message)) return null;
        throw error;
      }
      return (data as TimecardSignature | null) ?? null;
    },
  });
}

/** "Dec 7, 2026 at 3:42 PM" */
export function formatSignedAt(iso: string): string {
  const d = new Date(iso);
  const date = d.toLocaleDateString(localeTag(), { month: "short", day: "numeric", year: "numeric" });
  const time = d.toLocaleTimeString(localeTag(), { hour: "numeric", minute: "2-digit" });
  return `${date} · ${time}`;
}

export function TimecardSignaturePanel({
  enabled,
  userId,
  isSelf,
  canClear,
  employeeName,
  periodStart,
  periodEnd,
}: {
  /** The company rule. Off, a card already signed still shows its signature. */
  enabled: boolean;
  userId: string | null | undefined;
  /** Only the employee signs their own card. */
  isSelf: boolean;
  /** An admin or supervisor who may change this card may clear the signature. */
  canClear: boolean;
  employeeName: string;
  periodStart: Date;
  /** Inclusive. */
  periodEnd: Date;
}) {
  const t = useT("timecards");
  const qc = useQueryClient();
  const sigQ = useTimecardSignature(userId, periodStart, periodEnd);
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const clear = useMutation({
    mutationFn: async () => {
      const { error } = await supabase
        .from("timecard_signatures" as never)
        .delete()
        .eq("user_id", userId!)
        .eq("period_start", toDayString(periodStart))
        .eq("period_end", toDayString(periodEnd));
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["timecard-signature"] }),
    onError: (e: Error) => setErr(e.message),
  });

  const sig = sigQ.data;
  if (!userId) return null;
  if (!enabled && !sig) return null;

  return (
    <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
      <div className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
        <PenLine className="h-4 w-4 text-muted-foreground" />
        <h2 className="font-semibold text-foreground">{t("Employee signature")}</h2>
        {sigQ.isFetching && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
      </div>
      <div className="px-4 py-4">
        {sig ? (
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <div className="inline-block rounded-md border border-border bg-white px-3 py-2">
                <img
                  src={sig.image}
                  alt={t("Signature of {name}", { name: employeeName })}
                  className="h-16 max-w-[260px] object-contain"
                />
              </div>
              <p className="mt-2 flex items-center gap-1.5 text-sm text-foreground">
                <ShieldCheck className="h-4 w-4 text-emerald-600" />
                {t("Signed by {name} on {when}", { name: employeeName, when: formatSignedAt(sig.signed_at) })}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {isSelf && enabled && (
                <Button variant="outline" size="sm" onClick={() => { setErr(null); setOpen(true); }}>
                  <PenLine className="mr-2 h-4 w-4" />
                  {t("Sign again")}
                </Button>
              )}
              {(isSelf || canClear) && (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                  disabled={clear.isPending}
                  onClick={() => {
                    setErr(null);
                    const msg = isSelf
                      ? t("Withdraw your signature from this time card?")
                      : t("Clear {name}'s signature? They will need to sign this time card again.", { name: employeeName });
                    if (window.confirm(msg)) clear.mutate();
                  }}
                >
                  <Trash2 className="mr-2 h-4 w-4" />
                  {isSelf ? t("Withdraw signature") : t("Clear signature")}
                </Button>
              )}
            </div>
          </div>
        ) : isSelf ? (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="text-sm text-muted-foreground">
              {t("Check your hours for this period, then sign to confirm they are correct.")}
            </p>
            <Button size="sm" onClick={() => { setErr(null); setOpen(true); }}>
              <PenLine className="mr-2 h-4 w-4" />
              {t("Sign time card")}
            </Button>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t("{name} hasn't signed this time card yet.", { name: employeeName })}
          </p>
        )}
        {err && <p className="mt-2 text-sm text-destructive">{err}</p>}
      </div>

      {isSelf && enabled && (
        <SignDialog
          open={open}
          onOpenChange={setOpen}
          periodStart={periodStart}
          periodEnd={periodEnd}
        />
      )}
    </div>
  );
}

function SignDialog({
  open,
  onOpenChange,
  periodStart,
  periodEnd,
}: {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  periodStart: Date;
  periodEnd: Date;
}) {
  const t = useT("timecards");
  const qc = useQueryClient();
  const [mode, setMode] = useState<"saved" | "draw">("draw");
  const [drawn, setDrawn] = useState<string | null>(null);
  const [keep, setKeep] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [padKey, setPadKey] = useState(0);

  const savedQ = useQuery<{ image: string } | null>({
    queryKey: ["my-saved-signature"],
    enabled: open,
    queryFn: async () => {
      const { data: auth } = await supabase.auth.getUser();
      const uid = auth.user?.id;
      if (!uid) return null;
      const { data, error } = await supabase
        .from("user_signatures" as never)
        .select("image")
        .eq("user_id", uid)
        .maybeSingle();
      if (error) {
        if (/user_signatures|schema cache/i.test(error.message)) return null;
        throw error;
      }
      return (data as { image: string } | null) ?? null;
    },
  });
  const saved = savedQ.data?.image ?? null;

  // Each time it opens: the saved signature if there is one, else a blank pad.
  useEffect(() => {
    if (!open) return;
    setErr(null);
    setDrawn(null);
    setPadKey((k) => k + 1);
  }, [open]);
  useEffect(() => {
    if (open) {
      setMode(saved ? "saved" : "draw");
      setKeep(!saved);
    }
  }, [open, saved]);

  const sign = useMutation({
    mutationFn: async () => {
      const image = mode === "saved" ? saved : drawn;
      if (!image) throw new Error(t("Please sign in the box first."));
      const { error } = await supabase.rpc("sign_timecard" as never, {
        _period_start: toDayString(periodStart),
        _period_end: toDayString(periodEnd),
        _image: image,
        _save: mode === "draw" && keep,
      } as never);
      if (error) {
        if (/sign_timecard|schema cache/i.test(error.message)) {
          throw new Error(t("Time card signing isn't set up on the server yet. Ask an admin."));
        }
        throw error;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["timecard-signature"] });
      qc.invalidateQueries({ queryKey: ["my-saved-signature"] });
      onOpenChange(false);
    },
    onError: (e: Error) => setErr(e.message),
  });

  const forget = useMutation({
    mutationFn: async () => {
      const { data: auth } = await supabase.auth.getUser();
      const { error } = await supabase
        .from("user_signatures" as never)
        .delete()
        .eq("user_id", auth.user!.id);
      if (error) throw error;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["my-saved-signature"] });
      setMode("draw");
      setKeep(false);
    },
    onError: (e: Error) => setErr(e.message),
  });

  const fmt = (d: Date) =>
    d.toLocaleDateString(localeTag(), { month: "short", day: "numeric", year: "numeric" });
  const ready = mode === "saved" ? !!saved : !!drawn;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-print-hide className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Sign your time card")}</DialogTitle>
          <DialogDescription>
            {fmt(periodStart)} – {fmt(periodEnd)}
          </DialogDescription>
        </DialogHeader>

        {mode === "saved" && saved ? (
          <div className="space-y-2">
            <div className="flex h-40 items-center justify-center rounded-md border border-border bg-white">
              <img src={saved} alt={t("Your saved signature")} className="max-h-32 max-w-[90%] object-contain" />
            </div>
            <div className="flex flex-wrap justify-between gap-2 text-sm">
              <button
                type="button"
                className="text-primary underline-offset-2 hover:underline"
                onClick={() => {
                  setDrawn(null);
                  setPadKey((k) => k + 1);
                  setKeep(true);
                  setMode("draw");
                }}
              >
                {t("Draw a new signature")}
              </button>
              <button
                type="button"
                className="text-muted-foreground underline-offset-2 hover:text-destructive hover:underline"
                disabled={forget.isPending}
                onClick={() => forget.mutate()}
              >
                {t("Delete saved signature")}
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            <SignaturePad key={padKey} onChange={setDrawn} />
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-xs text-muted-foreground">
                {t("Sign with your finger, a pen, or the mouse.")}
              </span>
              <span className="flex gap-3">
                {saved && (
                  <button
                    type="button"
                    className="text-primary underline-offset-2 hover:underline"
                    onClick={() => setMode("saved")}
                  >
                    {t("Use my saved signature")}
                  </button>
                )}
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    setDrawn(null);
                    setPadKey((k) => k + 1);
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {t("Clear")}
                </button>
              </span>
            </div>
            <label className="flex items-center gap-2 text-sm text-foreground">
              <Checkbox checked={keep} onCheckedChange={(v) => setKeep(v === true)} />
              {saved
                ? t("Replace my saved signature with this one")
                : t("Save this signature to use again")}
            </label>
          </div>
        )}

        <p className="rounded-md bg-secondary/50 px-3 py-2 text-xs text-muted-foreground">
          {t(
            "By signing, I confirm I have reviewed this time card and the hours shown are true and correct. The date and time of signing are recorded on the card.",
          )}
        </p>
        {err && <p className="text-sm text-destructive">{err}</p>}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button onClick={() => sign.mutate()} disabled={!ready || sign.isPending}>
            {sign.isPending && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
            {t("Sign time card")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * A drawing box that takes a finger, a stylus (thicker with pressure) or a
 * mouse. Hands back a cropped, transparent PNG data URL of the ink, or null
 * while it's empty.
 */
export function SignaturePad({ onChange }: { onChange: (dataUrl: string | null) => void }) {
  const t = useT("timecards");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const strokes = useRef<{ x: number; y: number; w: number }[][]>([]);
  const drawing = useRef(false);
  const bounds = useRef({ minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity });
  const [empty, setEmpty] = useState(true);

  const redraw = useCallback(() => {
    const c = canvasRef.current;
    if (!c) return;
    const ctx = c.getContext("2d")!;
    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.strokeStyle = "#111";
    ctx.fillStyle = "#111";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of strokes.current) drawStroke(ctx, s);
  }, []);

  // Size the canvas to its box at the screen's pixel density.
  useEffect(() => {
    const c = canvasRef.current;
    if (!c) return;
    const fit = () => {
      const r = c.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      c.width = Math.max(1, Math.round(r.width * dpr));
      c.height = Math.max(1, Math.round(r.height * dpr));
      redraw();
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(c);
    return () => ro.disconnect();
  }, [redraw]);

  const point = (e: React.PointerEvent | PointerEvent) => {
    const r = canvasRef.current!.getBoundingClientRect();
    const x = e.clientX - r.left;
    const y = e.clientY - r.top;
    // A pen reports pressure; a finger or mouse reports 0 or 0.5.
    const w = e.pointerType === "pen" && e.pressure > 0 ? 1 + e.pressure * 3 : 2.4;
    const b = bounds.current;
    b.minX = Math.min(b.minX, x - w);
    b.minY = Math.min(b.minY, y - w);
    b.maxX = Math.max(b.maxX, x + w);
    b.maxY = Math.max(b.maxY, y + w);
    return { x, y, w };
  };

  const exportPng = () => {
    const c = canvasRef.current;
    const b = bounds.current;
    if (!c || !isFinite(b.minX)) return null;
    const pad = 6;
    const x0 = Math.max(0, b.minX - pad);
    const y0 = Math.max(0, b.minY - pad);
    const r = c.getBoundingClientRect();
    const x1 = Math.min(r.width, b.maxX + pad);
    const y1 = Math.min(r.height, b.maxY + pad);
    const w = x1 - x0;
    const h = y1 - y0;
    // Two pixels per point is plenty for paper, and keeps the image small.
    const scale = Math.min(2, 800 / w);
    const out = document.createElement("canvas");
    out.width = Math.max(1, Math.round(w * scale));
    out.height = Math.max(1, Math.round(h * scale));
    const ctx = out.getContext("2d")!;
    ctx.setTransform(scale, 0, 0, scale, -x0 * scale, -y0 * scale);
    ctx.strokeStyle = "#111";
    ctx.fillStyle = "#111";
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of strokes.current) drawStroke(ctx, s);
    return out.toDataURL("image/png");
  };

  const onDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === "mouse") return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    drawing.current = true;
    strokes.current.push([point(e)]);
    redraw();
  };
  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    e.preventDefault();
    const stroke = strokes.current[strokes.current.length - 1];
    const native = e.nativeEvent;
    const events = typeof native.getCoalescedEvents === "function" ? native.getCoalescedEvents() : [];
    for (const ev of events.length ? events : [native]) stroke.push(point(ev));
    redraw();
  };
  const onUp = () => {
    if (!drawing.current) return;
    drawing.current = false;
    setEmpty(false);
    onChange(exportPng());
  };

  return (
    <div className="relative">
      <canvas
        ref={canvasRef}
        aria-label={t("Signature box")}
        className="block h-40 w-full cursor-crosshair touch-none select-none rounded-md border border-border bg-white"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={onUp}
        onPointerLeave={(e) => {
          if (e.pointerType === "mouse") onUp();
        }}
      />
      {/* The line to sign on, under the ink. */}
      <div className="pointer-events-none absolute inset-x-6 bottom-8 border-b border-neutral-300" />
      {empty && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center text-sm text-neutral-400">
          {t("Sign here")}
        </div>
      )}
    </div>
  );
}

function drawStroke(ctx: CanvasRenderingContext2D, s: { x: number; y: number; w: number }[]) {
  if (s.length === 1) {
    ctx.beginPath();
    ctx.arc(s[0].x, s[0].y, s[0].w / 2, 0, Math.PI * 2);
    ctx.fill();
    return;
  }
  // Short segments with each one's own width, smoothed through midpoints.
  for (let i = 1; i < s.length; i++) {
    const a = s[i - 1];
    const b = s[i];
    const prev = i > 1 ? s[i - 2] : a;
    ctx.beginPath();
    ctx.lineWidth = (a.w + b.w) / 2;
    ctx.moveTo((prev.x + a.x) / 2, (prev.y + a.y) / 2);
    ctx.quadraticCurveTo(a.x, a.y, (a.x + b.x) / 2, (a.y + b.y) / 2);
    ctx.stroke();
  }
  const last = s[s.length - 1];
  const before = s[s.length - 2];
  ctx.beginPath();
  ctx.lineWidth = last.w;
  ctx.moveTo((before.x + last.x) / 2, (before.y + last.y) / 2);
  ctx.lineTo(last.x, last.y);
  ctx.stroke();
}
