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
import {
  AlertTriangle,
  Camera,
  KeyRound,
  Loader2,
  PenLine,
  RotateCcw,
  ShieldCheck,
  Trash2,
  Upload,
} from "lucide-react";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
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

/**
 * The electronic signature agreement the signer accepts, word for word. The
 * text they saw (in their language) is stored with the signature.
 */
export const SIGNATURE_AGREEMENT =
  "By signing electronically, I confirm that I have reviewed this time card and that the hours shown are true and correct. I agree that my electronic signature is the legal equivalent of my handwritten signature and that, each time I use it, I am authenticating and authorizing this document. I am responsible for keeping my account, password and signing PIN private and out of reach of anyone else; any signature made with my account and PIN will be treated as mine. The date and time of each signature are recorded on the time card.";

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

  const [pinReset, setPinReset] = useState(false);
  /** A forgotten PIN: an admin or supervisor clears it; the employee then creates a new one. */
  const resetPin = useMutation({
    mutationFn: async () => {
      const { error } = await supabase.rpc("reset_signature_pin" as never, { _user: userId } as never);
      if (error) {
        if (/reset_signature_pin|schema cache/i.test(error.message)) {
          throw new Error(t("Time card signing isn't set up on the server yet. Ask an admin."));
        }
        throw error;
      }
    },
    onSuccess: () => setPinReset(true),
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
        {!isSelf && canClear && enabled && (
          <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-border pt-3 text-xs text-muted-foreground">
            <span>{t("Forgot their signing PIN?")}</span>
            <button
              type="button"
              className="inline-flex items-center gap-1 font-medium text-primary underline-offset-2 hover:underline disabled:opacity-50"
              disabled={resetPin.isPending}
              onClick={() => {
                setErr(null);
                setPinReset(false);
                if (
                  window.confirm(
                    t("Reset {name}'s signing PIN? They will create a new one the next time they sign.", {
                      name: employeeName,
                    }),
                  )
                )
                  resetPin.mutate();
              }}
            >
              <KeyRound className="h-3.5 w-3.5" />
              {t("Reset signing PIN")}
            </button>
            {pinReset && <span className="text-emerald-600">{t("PIN reset.")}</span>}
          </div>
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
  const [mode, setMode] = useState<"saved" | "draw" | "camera" | "upload">("draw");
  const [drawn, setDrawn] = useState<string | null>(null);
  const [uploaded, setUploaded] = useState<string | null>(null);
  const [captured, setCaptured] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [agree, setAgree] = useState(false);
  const [pin, setPin] = useState("");
  const [pin2, setPin2] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  /** A photo or scan, from a file or the camera: keep only the signature. */
  const readPicture = async (file: File | undefined, set: (img: string | null) => void) => {
    if (!file) return;
    setErr(null);
    if (file.size > 20 * 1024 * 1024) {
      setErr(t("That picture is too large. Please use one under 20 MB."));
      return;
    }
    setReading(true);
    try {
      set(await extractSignature(file));
      setKeep(true);
    } catch (e) {
      set(null);
      setErr(
        (e as Error).message === "no-ink"
          ? t("We couldn't find a signature in that picture. Sign in dark ink on plain white paper and try again.")
          : t("That file couldn't be opened as a picture. Try a JPG or PNG."),
      );
    } finally {
      setReading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };
  const onFile = (file: File | undefined) => readPicture(file, setUploaded);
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
    setUploaded(null);
    setCaptured(null);
    setAgree(false);
    setPin("");
    setPin2("");
    setPadKey((k) => k + 1);
  }, [open]);

  /** Whether the signer has a PIN yet (else they create one here), and any lock. */
  const pinQ = useQuery<{ has_pin: boolean; locked_until: string | null } | null>({
    queryKey: ["my-signature-pin"],
    enabled: open,
    queryFn: async () => {
      const { data, error } = await supabase.rpc("signature_pin_status" as never);
      if (error) {
        if (/signature_pin_status|schema cache/i.test(error.message)) return null;
        throw error;
      }
      return data as unknown as { has_pin: boolean; locked_until: string | null };
    },
  });
  const hasPin = !!pinQ.data?.has_pin;
  const pinOk = /^\d{4,6}$/.test(pin) && (hasPin || pin === pin2);
  const picked =
    mode === "saved" ? saved : mode === "upload" ? uploaded : mode === "camera" ? captured : drawn;
  useEffect(() => {
    if (open) {
      setMode(saved ? "saved" : "draw");
      setKeep(!saved);
    }
  }, [open, saved]);

  const sign = useMutation({
    mutationFn: async () => {
      const image = picked;
      if (!image) throw new Error(t("Please sign in the box first."));
      if (!agree) throw new Error(t("Please read and accept the electronic signature agreement."));
      const notSetUp = () =>
        new Error(t("Time card signing isn't set up on the server yet. Ask an admin."));
      // First signature: create the PIN, then sign with it.
      if (!hasPin) {
        if (!/^\d{4,6}$/.test(pin)) throw new Error(t("Your PIN must be 4 to 6 digits."));
        if (pin !== pin2) throw new Error(t("The two PINs don't match."));
        const { data, error } = await supabase.rpc("set_signature_pin" as never, { _pin: pin } as never);
        if (error) {
          if (/set_signature_pin|schema cache/i.test(error.message)) throw notSetUp();
          throw error;
        }
        const r = data as unknown as { ok: boolean; error?: string };
        if (!r.ok) throw new Error(pinError(r));
      }
      const { data, error } = await supabase.rpc("sign_timecard" as never, {
        _period_start: toDayString(periodStart),
        _period_end: toDayString(periodEnd),
        _image: image,
        _save: mode !== "saved" && keep,
        _pin: pin,
        _consent: t(SIGNATURE_AGREEMENT),
      } as never);
      if (error) {
        if (/sign_timecard|schema cache/i.test(error.message)) throw notSetUp();
        throw error;
      }
      const r = data as unknown as PinResult;
      if (!r.ok) throw new Error(pinError(r));
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["timecard-signature"] });
      qc.invalidateQueries({ queryKey: ["my-saved-signature"] });
      qc.invalidateQueries({ queryKey: ["my-signature-pin"] });
      onOpenChange(false);
    },
    onError: (e: Error) => {
      setErr(e.message);
      setPin("");
      qc.invalidateQueries({ queryKey: ["my-signature-pin"] });
    },
  });

  type PinResult = { ok: boolean; error?: string; attempts_left?: number; locked_until?: string | null };
  const pinError = (r: PinResult) => {
    if (r.error === "wrong")
      return t("That PIN isn't right. {n} tries left before signing is locked for 15 minutes.", {
        n: r.attempts_left ?? 0,
      });
    if (r.error === "locked")
      return t("Too many wrong PINs. Signing is locked until {time}. An admin can reset your PIN.", {
        time: r.locked_until
          ? new Date(r.locked_until).toLocaleTimeString(localeTag(), { hour: "numeric", minute: "2-digit" })
          : "—",
      });
    if (r.error === "no_pin") return t("Create a signing PIN first.");
    if (r.error === "bad_pin") return t("Your PIN must be 4 to 6 digits.");
    return t("Couldn't sign. Please try again.");
  };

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
  const ready = !!picked;
  const tabs: { id: typeof mode; label: string; icon: typeof PenLine }[] = [
    ...(saved ? [{ id: "saved" as const, label: t("Saved"), icon: ShieldCheck }] : []),
    { id: "draw", label: t("Draw"), icon: PenLine },
    { id: "camera", label: t("Camera"), icon: Camera },
    { id: "upload", label: t("Upload"), icon: Upload },
  ];
  const saveBox = (
    <label className="flex items-center gap-2 text-sm text-foreground">
      <Checkbox checked={keep} onCheckedChange={(v) => setKeep(v === true)} />
      {saved ? t("Replace my saved signature with this one") : t("Save this signature to use again")}
    </label>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent data-print-hide className="max-w-lg">
        <DialogHeader>
          <DialogTitle>{t("Sign your time card")}</DialogTitle>
          <DialogDescription>
            {fmt(periodStart)} – {fmt(periodEnd)}
          </DialogDescription>
        </DialogHeader>

        <div className="flex gap-1 rounded-lg bg-secondary/60 p-1" role="tablist">
          {tabs.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={mode === id}
              onClick={() => {
                setErr(null);
                setMode(id);
              }}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium transition-colors ${
                mode === id ? "bg-background text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </div>

        {mode === "saved" && saved ? (
          <div className="space-y-2">
            <div className="flex h-40 items-center justify-center rounded-md border border-border bg-white">
              <img src={saved} alt={t("Your saved signature")} className="max-h-32 max-w-[90%] object-contain" />
            </div>
            <div className="flex justify-end text-sm">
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
        ) : mode === "camera" ? (
          <div className="space-y-2">
            {captured ? (
              <div className="flex h-40 items-center justify-center rounded-md border border-border bg-white">
                <img src={captured} alt={t("Your signature")} className="max-h-32 max-w-[90%] object-contain" />
              </div>
            ) : (
              <SignatureCamera
                busy={reading}
                onPhoto={(file) => readPicture(file, setCaptured)}
                onError={setErr}
              />
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-xs text-muted-foreground">
                {t("Sign on plain white paper in dark ink, hold it inside the frame in good light, then take the photo.")}
              </span>
              {captured && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                  onClick={() => {
                    setErr(null);
                    setCaptured(null);
                  }}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {t("Retake")}
                </button>
              )}
            </div>
            {saveBox}
          </div>
        ) : mode === "upload" ? (
          <div className="space-y-2">
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => onFile(e.target.files?.[0])}
            />
            {uploaded ? (
              <div className="flex h-40 items-center justify-center rounded-md border border-border bg-white">
                <img src={uploaded} alt={t("Your signature")} className="max-h-32 max-w-[90%] object-contain" />
              </div>
            ) : (
              <button
                type="button"
                disabled={reading}
                onClick={() => fileRef.current?.click()}
                className="flex h-40 w-full flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed border-border bg-white text-sm text-neutral-500 hover:border-primary hover:text-primary"
              >
                {reading ? (
                  <>
                    <Loader2 className="h-6 w-6 animate-spin" />
                    {t("Reading your signature…")}
                  </>
                ) : (
                  <>
                    <Upload className="h-6 w-6" />
                    {t("Choose a picture of your signature")}
                  </>
                )}
              </button>
            )}
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-xs text-muted-foreground">
                {t("Sign on plain white paper in dark ink, then take a photo or scan it. The paper is removed and only your signature is kept.")}
              </span>
              {uploaded && (
                <button
                  type="button"
                  className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground"
                  disabled={reading}
                  onClick={() => fileRef.current?.click()}
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  {t("Choose another")}
                </button>
              )}
            </div>
            {saveBox}
          </div>
        ) : (
          <div className="space-y-2">
            <SignaturePad key={padKey} onChange={setDrawn} />
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-xs text-muted-foreground">
                {t("Sign with your finger, a pen, or the mouse.")}
              </span>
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
            </div>
            {saveBox}
          </div>
        )}

        <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-amber-950 dark:border-amber-700/60 dark:bg-amber-950/30 dark:text-amber-100">
          <p className="flex items-center gap-1.5 text-sm font-semibold">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {t("Electronic signature agreement")}
          </p>
          <p className="mt-1 text-xs leading-relaxed">{t(SIGNATURE_AGREEMENT)}</p>
          <label className="mt-2 flex items-start gap-2 text-sm font-medium">
            <Checkbox className="mt-0.5" checked={agree} onCheckedChange={(v) => setAgree(v === true)} />
            {t("I have read and agree to the electronic signature agreement.")}
          </label>
        </div>

        <div className="space-y-2">
          <p className="flex items-center gap-1.5 text-sm font-medium text-foreground">
            <KeyRound className="h-4 w-4 text-muted-foreground" />
            {hasPin ? t("Enter your signing PIN") : t("Create a signing PIN (4 to 6 digits)")}
          </p>
          {!hasPin && (
            <p className="text-xs text-muted-foreground">
              {t("You'll enter this PIN every time you sign or save a signature. Keep it private; don't share it with anyone.")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Input
              type="password"
              inputMode="numeric"
              autoComplete={hasPin ? "current-password" : "new-password"}
              maxLength={6}
              placeholder={hasPin ? t("PIN") : t("New PIN")}
              aria-label={hasPin ? t("PIN") : t("New PIN")}
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, "").slice(0, 6))}
              className="w-36 tracking-[0.4em] placeholder:tracking-normal"
            />
            {!hasPin && (
              <Input
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                maxLength={6}
                placeholder={t("Confirm PIN")}
                aria-label={t("Confirm PIN")}
                value={pin2}
                onChange={(e) => setPin2(e.target.value.replace(/\D/g, "").slice(0, 6))}
                className="w-36 tracking-[0.4em] placeholder:tracking-normal"
              />
            )}
          </div>
          {hasPin && (
            <p className="text-xs text-muted-foreground">
              {t("Forgot your PIN? Ask an admin or your supervisor to reset it, then create a new one.")}
            </p>
          )}
          {pinQ.data?.locked_until && (
            <p className="text-xs text-destructive">
              {t("Too many wrong PINs. Signing is locked until {time}. An admin can reset your PIN.", {
                time: new Date(pinQ.data.locked_until).toLocaleTimeString(localeTag(), {
                  hour: "numeric",
                  minute: "2-digit",
                }),
              })}
            </p>
          )}
        </div>
        {err && <p className="text-sm text-destructive">{err}</p>}

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            {t("Cancel")}
          </Button>
          <Button onClick={() => sign.mutate()} disabled={!ready || !agree || !pinOk || sign.isPending}>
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

/** Where the framing guide sits in the viewfinder, as fractions of the box. */
const GUIDE = { left: 0.06, top: 0.2, width: 0.88, height: 0.6 };

/**
 * A live camera view (the back camera on a phone) with a frame to hold the
 * signed paper in. The photo is cropped to the frame so the table and
 * background are left out. Where the browser can't show live video (no camera
 * permission, or an older phone), it falls back to the phone's own camera app.
 */
function SignatureCamera({
  busy,
  onPhoto,
  onError,
}: {
  busy: boolean;
  onPhoto: (file: File) => void;
  onError: (msg: string | null) => void;
}) {
  const t = useT("timecards");
  const videoRef = useRef<HTMLVideoElement>(null);
  const fallbackRef = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<"starting" | "live" | "fallback">("starting");

  useEffect(() => {
    let stream: MediaStream | null = null;
    let cancelled = false;
    (async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setState("fallback");
        return;
      }
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1920 }, height: { ideal: 1080 } },
          audio: false,
        });
        if (cancelled) {
          s.getTracks().forEach((tr) => tr.stop());
          return;
        }
        stream = s;
        const v = videoRef.current;
        if (v) {
          v.srcObject = s;
          await v.play().catch(() => {});
        }
        setState("live");
      } catch (e) {
        if (cancelled) return;
        setState("fallback");
        const name = (e as DOMException).name;
        if (name === "NotAllowedError" || name === "SecurityError") {
          onError(t("Camera access was blocked. Allow the camera in your browser settings, or use the button below."));
        }
      }
    })();
    return () => {
      cancelled = true;
      stream?.getTracks().forEach((tr) => tr.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const snap = () => {
    const v = videoRef.current;
    if (!v || !v.videoWidth) return;
    onError(null);
    // Map the guide (drawn over an object-cover video) back to video pixels.
    const box = v.getBoundingClientRect();
    const scale = Math.max(box.width / v.videoWidth, box.height / v.videoHeight);
    const offX = (box.width - v.videoWidth * scale) / 2;
    const offY = (box.height - v.videoHeight * scale) / 2;
    const sx = Math.max(0, (GUIDE.left * box.width - offX) / scale);
    const sy = Math.max(0, (GUIDE.top * box.height - offY) / scale);
    const sw = Math.min(v.videoWidth - sx, (GUIDE.width * box.width) / scale);
    const sh = Math.min(v.videoHeight - sy, (GUIDE.height * box.height) / scale);
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(sw));
    c.height = Math.max(1, Math.round(sh));
    c.getContext("2d")!.drawImage(v, sx, sy, sw, sh, 0, 0, c.width, c.height);
    c.toBlob(
      (blob) => {
        if (blob) onPhoto(new File([blob], "signature.jpg", { type: "image/jpeg" }));
      },
      "image/jpeg",
      0.92,
    );
  };

  if (state === "fallback") {
    return (
      <>
        <input
          ref={fallbackRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = "";
            if (f) onPhoto(f);
          }}
        />
        <button
          type="button"
          disabled={busy}
          onClick={() => fallbackRef.current?.click()}
          className="flex h-40 w-full flex-col items-center justify-center gap-2 rounded-md border-2 border-dashed border-border bg-white text-sm text-neutral-500 hover:border-primary hover:text-primary"
        >
          {busy ? <Loader2 className="h-6 w-6 animate-spin" /> : <Camera className="h-6 w-6" />}
          {busy ? t("Reading your signature…") : t("Take a photo of your signature")}
        </button>
      </>
    );
  }

  return (
    <div className="space-y-2">
      <div className="relative h-56 overflow-hidden rounded-md border border-border bg-black">
        <video ref={videoRef} playsInline muted autoPlay className="h-full w-full object-cover" />
        {/* The frame to hold the signature in; the rest is dimmed. */}
        <div
          className="pointer-events-none absolute rounded-md border-2 border-white/90 shadow-[0_0_0_9999px_rgba(0,0,0,0.45)]"
          style={{
            left: `${GUIDE.left * 100}%`,
            top: `${GUIDE.top * 100}%`,
            width: `${GUIDE.width * 100}%`,
            height: `${GUIDE.height * 100}%`,
          }}
        />
        {state === "starting" && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 text-sm text-white/80">
            <Loader2 className="h-5 w-5 animate-spin" />
            {t("Starting camera…")}
          </div>
        )}
        {busy && (
          <div className="absolute inset-0 flex items-center justify-center gap-2 bg-black/50 text-sm text-white">
            <Loader2 className="h-5 w-5 animate-spin" />
            {t("Reading your signature…")}
          </div>
        )}
      </div>
      <Button type="button" className="w-full" disabled={state !== "live" || busy} onClick={snap}>
        <Camera className="mr-2 h-4 w-4" />
        {t("Take photo")}
      </Button>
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

/**
 * Turns a photo or scan of a signature into the signature alone: the paper
 * becomes transparent, the ink keeps its own colour (a blue pen stays blue)
 * and soft edges, and the picture is cropped to the ink. Works under uneven
 * light and shadows by comparing each pixel with the paper around it rather
 * than with one cut-off for the whole picture. Returns a PNG data URL.
 */
export async function extractSignature(file: File): Promise<string> {
  if (!file.type.startsWith("image/")) throw new Error("not-image");
  const url = URL.createObjectURL(file);
  let img: HTMLImageElement;
  try {
    img = new Image();
    img.src = url;
    await img.decode();
  } finally {
    URL.revokeObjectURL(url);
  }

  // Work at up to 1600 px on the long side: plenty of detail, quick to scan.
  const s = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
  const W = Math.max(1, Math.round(img.naturalWidth * s));
  const H = Math.max(1, Math.round(img.naturalHeight * s));
  const c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  const ctx = c.getContext("2d", { willReadFrequently: true })!;
  // A PNG with its own transparency: see-through counts as paper.
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, W, H);
  ctx.drawImage(img, 0, 0, W, H);
  const src = ctx.getImageData(0, 0, W, H);
  const px = src.data;

  // Brightness of every pixel, and a running-sum table to average any box fast.
  const lum = new Float32Array(W * H);
  const sum = new Float64Array((W + 1) * (H + 1));
  for (let y = 0; y < H; y++) {
    let row = 0;
    for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const l = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
      lum[y * W + x] = l;
      row += l;
      sum[(y + 1) * (W + 1) + x + 1] = sum[y * (W + 1) + x + 1] + row;
    }
  }
  const r = Math.max(8, Math.round(Math.max(W, H) / 24));
  const localMean = (x: number, y: number) => {
    const x0 = Math.max(0, x - r);
    const y0 = Math.max(0, y - r);
    const x1 = Math.min(W, x + r + 1);
    const y1 = Math.min(H, y + r + 1);
    const total =
      sum[y1 * (W + 1) + x1] - sum[y0 * (W + 1) + x1] - sum[y1 * (W + 1) + x0] + sum[y0 * (W + 1) + x0];
    return total / ((x1 - x0) * (y1 - y0));
  };

  // Ink: clearly darker than the paper around it. The alpha ramps over the
  // last stretch so the strokes keep smooth, natural edges.
  const alpha = new Uint8ClampedArray(W * H);
  const START = 0.1; // 10% darker than the paper: starts to count as ink
  const FULL = 0.3; // 30% darker: solid ink
  let inkCount = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const k = y * W + x;
      const paper = Math.max(1, localMean(x, y));
      const dark = (paper - lum[k]) / paper;
      if (dark <= START) continue;
      const a = Math.min(1, (dark - START) / (FULL - START));
      alpha[k] = Math.round(a * 255);
      if (a > 0.5) inkCount++;
    }
  }

  // Drop lone specks of dust or grain: ink with almost no ink around it.
  const clean = new Uint8ClampedArray(alpha);
  for (let y = 1; y < H - 1; y++) {
    for (let x = 1; x < W - 1; x++) {
      const k = y * W + x;
      if (!alpha[k]) continue;
      let n = 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) if ((dx || dy) && alpha[k + dy * W + dx] > 64) n++;
      if (n < 2) clean[k] = 0;
    }
  }

  // Crop to the ink, ignoring rows and columns with only a stray pixel.
  const rows = new Uint32Array(H);
  const cols = new Uint32Array(W);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      if (clean[y * W + x] > 64) {
        rows[y]++;
        cols[x]++;
      }
  const minRun = 2;
  let top = rows.findIndex((n) => n >= minRun);
  let left = cols.findIndex((n) => n >= minRun);
  let bottom = H - 1 - [...rows].reverse().findIndex((n) => n >= minRun);
  let right = W - 1 - [...cols].reverse().findIndex((n) => n >= minRun);
  if (top < 0 || left < 0 || inkCount < 30) throw new Error("no-ink");
  const pad = Math.round(Math.max(W, H) / 100) + 2;
  top = Math.max(0, top - pad);
  left = Math.max(0, left - pad);
  bottom = Math.min(H - 1, bottom + pad);
  right = Math.min(W - 1, right + pad);
  const cw = right - left + 1;
  const ch = bottom - top + 1;

  // The ink in its own colour on a transparent background.
  const cut = document.createElement("canvas");
  cut.width = cw;
  cut.height = ch;
  const cctx = cut.getContext("2d")!;
  const out = cctx.createImageData(cw, ch);
  for (let y = 0; y < ch; y++) {
    for (let x = 0; x < cw; x++) {
      const k = (y + top) * W + (x + left);
      const a = clean[k];
      if (!a) continue;
      const si = k * 4;
      const di = (y * cw + x) * 4;
      out.data[di] = px[si];
      out.data[di + 1] = px[si + 1];
      out.data[di + 2] = px[si + 2];
      out.data[di + 3] = a;
    }
  }
  cctx.putImageData(out, 0, 0);

  // At most 800 px wide, like a drawn signature, to keep it small to store.
  const scale = Math.min(1, 800 / cw, 300 / ch);
  if (scale >= 1) return cut.toDataURL("image/png");
  const fin = document.createElement("canvas");
  fin.width = Math.max(1, Math.round(cw * scale));
  fin.height = Math.max(1, Math.round(ch * scale));
  const fctx = fin.getContext("2d")!;
  fctx.imageSmoothingQuality = "high";
  fctx.drawImage(cut, 0, 0, fin.width, fin.height);
  return fin.toDataURL("image/png");
}
