/**
 * Optional cloud account. The app works with none of this configured — that is
 * still the default — but with a Supabase project set up, the same list can be
 * picked up on another device.
 *
 * Only the publishable (anon) key reaches the browser, which is what it is for.
 * It grants nothing on its own: every table has row-level security, so the key
 * plus a signed-in session can still only touch that user's own rows. The
 * service-role key is never used by this app and must never be put in a
 * NEXT_PUBLIC_ variable.
 */
import type { SupabaseClient } from "@supabase/supabase-js";

const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

/**
 * Sync needs a second, deliberate opt-in on top of the Supabase keys.
 *
 * The merge logic is tested but has never run against a live project, and
 * adding Supabase credentials for any other reason should not quietly switch
 * on an unverified feature that writes to someone's notes. Turning it on has
 * to be a decision, not a side effect.
 */
export function syncConfigured(): boolean {
  return Boolean(url && key && process.env.NEXT_PUBLIC_SYNC_EXPERIMENTAL === "true");
}

let clientPromise: Promise<SupabaseClient> | null = null;

/**
 * The shared browser client, or null when sync is not configured.
 *
 * The library is imported dynamically so it is not in the main bundle: sync is
 * optional, and an app that is local-only should not make every visitor
 * download an auth client they will never use.
 */
export async function getSupabase(): Promise<SupabaseClient | null> {
  if (!syncConfigured()) return null;
  if (!clientPromise) {
    clientPromise = import("@supabase/supabase-js").then(({ createClient }) =>
      createClient(url!, key!, {
        auth: {
          persistSession: true,
          autoRefreshToken: true,
          // The session lives in this browser, like the notes do.
          storageKey: "notes-to-next-steps:auth",
        },
      }),
    );
  }
  return clientPromise;
}

/** Turns a Supabase error into something worth showing a person. */
export function friendlyAuthError(message: string): string {
  const m = message.toLowerCase();
  if (m.includes("invalid login credentials")) return "That email and password don't match an account.";
  if (m.includes("email not confirmed")) return "Check your email and confirm the address first.";
  if (m.includes("user already registered")) return "There's already an account with that email. Sign in instead.";
  if (m.includes("password should be")) return "Pick a longer password — at least 6 characters.";
  if (m.includes("rate limit") || m.includes("too many")) return "Too many attempts. Wait a minute and try again.";
  return message;
}
