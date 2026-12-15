// Hand-maintained. This started as generated integration code, but the backend
// is self-hosted now, so no generator owns this file.
import { createClient } from '@supabase/supabase-js';
import type { Database } from './types';
import { isNativeApp } from '@/lib/native/platform';
import { nativeAuthStorage } from '@/lib/native/auth-storage';
import { getActiveCompanyId } from '@/lib/active-company';

/**
 * Tells the database which of the signed-in person's companies this request is
 * for (see current_company_id() in 20261122120000_multi_company_memberships).
 * Only API calls carry it; sign-in and storage requests are left alone.
 */
const companyFetch: typeof fetch = (input, init) => {
  const companyId = getActiveCompanyId();
  const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  if (!companyId || !url.includes('/rest/v1/')) return timedFetch(url, input, init);
  const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
  headers.set('x-company-id', companyId);
  return timedFetch(url, input, { ...init, headers });
};

/** How long an API or sign-in request may go unanswered before it fails. */
const REQUEST_TIMEOUT_MS = 15_000;

/**
 * A request on a flaky phone connection (weak signal, a phone just out of
 * sleep, a dropped Wi-Fi hand-off) can hang without ever failing. Sign-in only
 * retries and shows "Can't reach the server" on a failure, so a hung request
 * left the app on "Loading…" forever. Give API and auth calls a deadline so a
 * hang turns into an error the app already knows how to handle. Storage
 * uploads and edge functions are left alone: they can be legitimately slow.
 */
function timedFetch(url: string, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (!url.includes('/rest/v1/') && !url.includes('/auth/v1/')) return fetch(input, init);
  const controller = new AbortController();
  const outer = init?.signal;
  if (outer) {
    if (outer.aborted) controller.abort(outer.reason);
    else outer.addEventListener('abort', () => controller.abort(outer.reason), { once: true });
  }
  // Named AbortError on purpose: postgrest-js retries other network errors
  // three times with backoff, which would stretch one hang to about a minute
  // before the app's own retry (and its "Can't reach the server" screen) runs.
  const timer = setTimeout(
    () => controller.abort(new DOMException('Request timed out', 'AbortError')),
    REQUEST_TIMEOUT_MS,
  );
  return fetch(input, { ...init, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function createSupabaseClient() {
  // Use import.meta.env for client-side (Vite build-time replacement)
  // Fall back to process.env for SSR (server-side rendering)
  const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL || process.env.SUPABASE_URL;
  // PUBLISHABLE is this project's name for the public key (sb_publishable_...).
  // ANON is accepted too, because a self-hosted stack commonly emits ANON_KEY.
  const SUPABASE_PUBLISHABLE_KEY =
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
    import.meta.env.VITE_SUPABASE_ANON_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_ANON_KEY;

  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    const missing = [
      ...(!SUPABASE_URL ? ['VITE_SUPABASE_URL (or SUPABASE_URL)'] : []),
      ...(!SUPABASE_PUBLISHABLE_KEY
        ? ['VITE_SUPABASE_PUBLISHABLE_KEY (or SUPABASE_PUBLISHABLE_KEY)']
        : []),
    ];
    const message = `Missing Supabase environment variable(s): ${missing.join(', ')}. See .env.example.`;
    console.error(`[Supabase] ${message}`);
    throw new Error(message);
  }

  return createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    global: { fetch: companyFetch },
    auth: {
      // The Android/iOS apps keep the session in native storage — see
      // lib/native/auth-storage.ts. The website is unchanged.
      storage:
        typeof window === 'undefined'
          ? undefined
          : isNativeApp()
            ? nativeAuthStorage
            : localStorage,
      persistSession: true,
      autoRefreshToken: true,
    }
  });
}

let _supabase: ReturnType<typeof createSupabaseClient> | undefined;

// Import the supabase client like this:
// import { supabase } from "@/integrations/supabase/client";
export const supabase = new Proxy({} as ReturnType<typeof createSupabaseClient>, {
  get(_, prop, receiver) {
    if (!_supabase) _supabase = createSupabaseClient();
    return Reflect.get(_supabase, prop, receiver);
  },
});

