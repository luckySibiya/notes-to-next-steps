"use client";

/**
 * Signing in, and moving the list between this browser and the cloud.
 *
 * The app stays local-first: everything works signed out, exactly as before,
 * and the cloud copy is a mirror rather than the source of truth. Sync is
 * therefore always safe to fail — a failed sync leaves the local list untouched
 * and says so, rather than blocking the person from using their own notes.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { friendlyAuthError, getSupabase, syncConfigured } from "@/lib/supabase";
import { itemToRow, mergeState, noteToRow, rowToItem, rowToNote, type ItemRow, type NoteRow, type RemoteState } from "@/lib/sync";
import type { AppState, Tombstone } from "@/lib/store";

export type SyncPhase = "off" | "signed-out" | "idle" | "working" | "error";

export interface Sync {
  configured: boolean;
  email: string | null;
  phase: SyncPhase;
  message: string | null;
  lastSyncedAt: string | null;
  signIn: (email: string, password: string) => Promise<void>;
  signUp: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  syncNow: () => Promise<void>;
}

/** Reads everything belonging to the signed-in user, deleted rows included. */
async function pull(): Promise<RemoteState> {
  const sb = (await getSupabase())!;
  const [notesRes, itemsRes, profileRes] = await Promise.all([
    sb.from("notes").select("*"),
    sb.from("items").select("*"),
    sb.from("profiles").select("my_name, updated_at").maybeSingle(),
  ]);
  if (notesRes.error) throw new Error(notesRes.error.message);
  if (itemsRes.error) throw new Error(itemsRes.error.message);

  const tombstones: Record<string, Tombstone> = {};
  const notes = [];
  const items = [];
  for (const row of (notesRes.data ?? []) as NoteRow[]) {
    if (row.deleted_at) tombstones[row.id] = { kind: "note", at: row.deleted_at };
    else notes.push(rowToNote(row));
  }
  for (const row of (itemsRes.data ?? []) as ItemRow[]) {
    if (row.deleted_at) tombstones[row.id] = { kind: "item", at: row.deleted_at };
    else items.push(rowToItem(row));
  }
  return {
    notes,
    items,
    tombstones,
    myName: profileRes.data?.my_name,
    myNameUpdatedAt: profileRes.data?.updated_at,
  };
}

/** Writes the merged state back. Notes go first: items reference them. */
async function push(state: AppState, userId: string): Promise<void> {
  const sb = (await getSupabase())!;

  if (state.notes.length) {
    const { error } = await sb.from("notes").upsert(state.notes.map((n) => noteToRow(n, userId)), { onConflict: "user_id,id" });
    if (error) throw new Error(error.message);
  }
  if (state.items.length) {
    const { error } = await sb.from("items").upsert(state.items.map((i) => itemToRow(i, userId)), { onConflict: "user_id,id" });
    if (error) throw new Error(error.message);
  }

  // Deletes are an update, not a delete: the row has to stay as a tombstone so
  // other devices learn about it. A row that never reached the cloud matches
  // nothing here, which is the right outcome.
  const graves = Object.entries(state.tombstones ?? {});
  for (const kind of ["note", "item"] as const) {
    const ids = graves.filter(([, t]) => t.kind === kind).map(([id]) => id);
    if (!ids.length) continue;
    const { error } = await sb
      .from(kind === "note" ? "notes" : "items")
      .update({ deleted_at: new Date().toISOString() })
      .in("id", ids)
      .is("deleted_at", null);
    if (error) throw new Error(error.message);
  }

  const { error: profileError } = await sb.from("profiles").upsert({ user_id: userId, my_name: state.myName }, { onConflict: "user_id" });
  if (profileError) throw new Error(profileError.message);
}

export function useSync(state: AppState, applyMerged: (next: AppState) => void): Sync {
  const configured = syncConfigured();
  const [session, setSession] = useState<Session | null>(null);
  const [phase, setPhase] = useState<SyncPhase>(configured ? "signed-out" : "off");
  const [message, setMessage] = useState<string | null>(null);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  // Sync reads the latest state at the moment it runs, not whatever was current
  // when the callback was created.
  const latest = useRef(state);
  latest.current = state;
  const running = useRef(false);

  useEffect(() => {
    let unsubscribe: (() => void) | undefined;
    let cancelled = false;
    void getSupabase().then(async (sb) => {
      if (!sb || cancelled) return;
      const { data } = await sb.auth.getSession();
      if (cancelled) return;
      setSession(data.session);
      setPhase(data.session ? "idle" : "signed-out");
      const { data: sub } = sb.auth.onAuthStateChange((_event, next) => {
        setSession(next);
        setPhase(next ? "idle" : "signed-out");
      });
      unsubscribe = () => sub.subscription.unsubscribe();
    });
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []);

  const syncNow = useCallback(async () => {
    const sb = await getSupabase();
    const userId = session?.user?.id;
    if (!sb || !userId || running.current) return;
    running.current = true;
    setPhase("working");
    setMessage(null);
    try {
      const remote = await pull();
      const merged = mergeState(latest.current, remote);
      await push(merged, userId);
      applyMerged(merged);
      setLastSyncedAt(new Date().toISOString());
      setPhase("idle");
    } catch (err) {
      // The local list is untouched on failure, which is the point.
      setMessage(`Couldn't sync: ${(err as Error).message}. Your notes are still here.`);
      setPhase("error");
    } finally {
      running.current = false;
    }
  }, [session, applyMerged]);

  // One sync when a session appears, so signing in on a new device pulls the list.
  const syncedFor = useRef<string | null>(null);
  useEffect(() => {
    const id = session?.user?.id ?? null;
    if (id && syncedFor.current !== id) {
      syncedFor.current = id;
      void syncNow();
    }
    if (!id) syncedFor.current = null;
  }, [session, syncNow]);

  const signIn = useCallback(async (email: string, password: string) => {
    const sb = await getSupabase();
    if (!sb) return;
    setPhase("working");
    setMessage(null);
    const { error } = await sb.auth.signInWithPassword({ email, password });
    if (error) {
      setMessage(friendlyAuthError(error.message));
      setPhase("signed-out");
    }
  }, []);

  const signUp = useCallback(async (email: string, password: string) => {
    const sb = await getSupabase();
    if (!sb) return;
    setPhase("working");
    setMessage(null);
    const { data, error } = await sb.auth.signUp({ email, password });
    if (error) {
      setMessage(friendlyAuthError(error.message));
      setPhase("signed-out");
      return;
    }
    // With email confirmation on, there is no session until the link is clicked.
    if (!data.session) {
      setMessage("Check your email to confirm the address, then sign in.");
      setPhase("signed-out");
    }
  }, []);

  const signOut = useCallback(async () => {
    const sb = await getSupabase();
    if (!sb) return;
    await sb.auth.signOut();
    setMessage("Signed out. Your notes are still in this browser.");
    setLastSyncedAt(null);
  }, []);

  return {
    configured,
    email: session?.user?.email ?? null,
    phase,
    message,
    lastSyncedAt,
    signIn,
    signUp,
    signOut,
    syncNow,
  };
}
