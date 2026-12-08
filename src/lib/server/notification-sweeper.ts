/**
 * Deletes notifications 24 hours after they were read, and face clock-in data
 * past its retention limit (purge_expired_face_data: faces of people who left
 * the company, faces not used for 3 years, scans waiting for approval over 30
 * days). The privacy policy promises that schedule, so this must keep running.
 *
 * Also reconciles storage each hour (reconcile_storage_usage): expires upload
 * reservations left pending, and measures every company's files against its
 * allowance for the Storage Management Center. It measures; it deletes nothing.
 *
 * Its own loop rather than a step in the push dispatcher: that one only starts
 * when the VAPID keys are set, and a deployment without push still needs its
 * bells emptied. It needs nothing but the service-role key.
 *
 * Running in more than one container is harmless — a delete of rows that are
 * already gone deletes nothing.
 *
 * Server only — see `importProtection` in vite.config.ts.
 */
import { supabaseAdmin } from "@/integrations/supabase/client.server";
import { readCutoff } from "@/lib/notification-retention";

/** Hourly: a read notification lives at most 25 hours instead of 24. */
const SWEEP_EVERY_MS = 60 * 60 * 1000;

const RUNNING = Symbol.for("scheduling-pilot.notification-sweeper");

async function sweepFaces(): Promise<void> {
  const { data, error } = await supabaseAdmin.rpc("purge_expired_face_data");
  if (error) {
    console.error("[faces] retention sweep failed:", error.message);
    return;
  }
  const counts = (data ?? {}) as Record<string, number>;
  const removed = Object.entries(counts).filter(([key, n]) => key !== "tickets" && n > 0);
  if (removed.length) {
    const list = removed.map(([key, n]) => `${n} ${key}`).join(", ");
    console.info(`[faces] retention sweep deleted ${list}`);
  }
}

async function sweepStorage(): Promise<void> {
  const { data, error } = await supabaseAdmin.rpc("reconcile_storage_usage");
  if (error) {
    console.error("[storage] reconciliation failed:", error.message);
    return;
  }
  const r = (data ?? {}) as { expired_reservations?: number; companies_over?: number };
  if (r.expired_reservations) console.info(`[storage] expired ${r.expired_reservations} unfinished upload reservations`);
  if (r.companies_over) console.info(`[storage] ${r.companies_over} companies are over their storage allowance`);
}

async function sweep(): Promise<void> {
  const { error, count } = await supabaseAdmin
    .from("notifications")
    .delete({ count: "exact" })
    .not("read_at", "is", null)
    .lt("read_at", readCutoff());
  if (error) {
    console.error("[notifications] sweep failed:", error.message);
    return;
  }
  if (count) console.info(`[notifications] cleared ${count} read more than a day ago`);
}

export function startNotificationSweeper(): void {
  const global = globalThis as Record<symbol, unknown>;
  if (global[RUNNING]) return;
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.SUPABASE_URL) {
    // The bell still clears each person's own on open; this only covers the
    // people who never open it.
    console.warn(
      "[notifications] SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are not set — read " +
        "notifications are only cleared when their owner opens the app.",
    );
    return;
  }
  global[RUNNING] = true;

  const run = () => {
    void sweep().catch((e) => console.error("[notifications] sweep failed:", e));
    void sweepFaces().catch((e) => console.error("[faces] retention sweep failed:", e));
    void sweepStorage().catch((e) => console.error("[storage] reconciliation failed:", e));
  };
  run();
  const timer = setInterval(run, SWEEP_EVERY_MS);
  // Never the reason the process stays up on shutdown.
  timer.unref?.();
}
