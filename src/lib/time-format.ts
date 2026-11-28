import { useSyncExternalStore } from "react";

/**
 * 12-hour (7:00 PM) or 24-hour "military" time (19:00).
 *
 * Kept on the device, like the language (see `@/lib/i18n`). Only admins and
 * supervisors get the choice: the signed-in layout calls `setClockAllowed`
 * with their role, so an employee, a shared clock-in station or the kiosk
 * always reads normal time, whatever the device has saved.
 *
 * It works through `localeTag()`: a choice adds `-u-hc-h23` (24-hour) or
 * `-u-hc-h12` (12-hour) to the tag, and every `toLocaleTimeString(tag, …)` /
 * `toLocaleString(tag)` in the app picks it up without its own check. No
 * choice leaves the tag alone, so times read as they always have (Spanish
 * already 24-hour). Formatting that does not go through Intl (`sheetTime`)
 * asks `uses24h()` itself.
 */

export type ClockPref = "12" | "24";

const KEY = "sp-clock";
const EVENT = "sp-clock-change";

let allowed = false;

/** The saved choice, or null when none was made (the language decides). */
export function readClockPref(): ClockPref | null {
  if (typeof window === "undefined") return null;
  try {
    const v = localStorage.getItem(KEY);
    return v === "12" || v === "24" ? v : null;
  } catch {
    return null;
  }
}

export function setClockPref(pref: ClockPref): void {
  try {
    localStorage.setItem(KEY, pref);
  } catch {
    /* private mode — it holds for this page only */
  }
  window.dispatchEvent(new CustomEvent(EVENT));
}

/** Whoever is signed in may use 24-hour time (an admin or a supervisor). */
export function setClockAllowed(next: boolean): void {
  if (allowed === next) return;
  allowed = next;
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(EVENT));
}

/**
 * The choice in force right now: null when the person may not choose or has
 * not, and times follow the language (Spanish already reads 24-hour).
 */
export function clockOverride(): ClockPref | null {
  return allowed ? readClockPref() : null;
}

/** Show times as 24-hour, right now (a chosen 24-hour clock). */
export function uses24h(): boolean {
  return clockOverride() === "24";
}

export function subscribeClock(cb: () => void): () => void {
  window.addEventListener(EVENT, cb);
  // Another tab changing it.
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

/** The saved choice, and a way to change it. */
export function useClockPref(): { pref: ClockPref | null; setPref: (p: ClockPref) => void } {
  const pref = useSyncExternalStore(subscribeClock, readClockPref, () => null);
  return { pref, setPref: setClockPref };
}

/** `clockOverride()`, re-rendering when it changes. */
export function useClockOverride(): ClockPref | null {
  return useSyncExternalStore(subscribeClock, clockOverride, () => null);
}
