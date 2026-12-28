"use client";

import { useState } from "react";
import type { Sync } from "../useSync";

export function AccountPanel({ sync }: { sync: Sync }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [mode, setMode] = useState<"in" | "up">("in");

  // Nothing to show when no Supabase project is configured: the app is
  // local-only in that case and an account box would just be confusing.
  if (!sync.configured) return null;

  if (!sync.email) {
    return (
      <div className="panel account">
        <h2>Keep your list on every device</h2>
        <p className="muted">
          Optional. Without an account everything stays in this browser, exactly as it is now.
          Sign in and your notes follow you between your phone and laptop.
        </p>
        <form
          className="row"
          style={{ marginBottom: 8 }}
          onSubmit={(e) => {
            e.preventDefault();
            if (!email.trim() || !password) return;
            void (mode === "in" ? sync.signIn(email.trim(), password) : sync.signUp(email.trim(), password));
          }}
        >
          <div>
            <label htmlFor="acct-email">Email</label>
            <input id="acct-email" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
          </div>
          <div>
            <label htmlFor="acct-password">Password</label>
            <input
              id="acct-password"
              type="password"
              autoComplete={mode === "in" ? "current-password" : "new-password"}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <div style={{ display: "flex", alignItems: "flex-end", gap: 8 }}>
            <button className="primary" type="submit" disabled={sync.phase === "working" || !email.trim() || !password}>
              {sync.phase === "working" ? "Working..." : mode === "in" ? "Sign in" : "Create account"}
            </button>
            <button type="button" className="link" onClick={() => setMode(mode === "in" ? "up" : "in")}>
              {mode === "in" ? "Create one" : "I have one"}
            </button>
          </div>
        </form>
        {sync.message && <div className="notice warn" role="status">{sync.message}</div>}
      </div>
    );
  }

  return (
    <div className="panel account">
      <div className="actions" style={{ justifyContent: "space-between" }}>
        <div>
          <strong>Synced as {sync.email}</strong>
          <p className="muted" style={{ margin: "2px 0 0" }}>
            {sync.phase === "working"
              ? "Syncing..."
              : sync.lastSyncedAt
                ? `Last synced ${new Date(sync.lastSyncedAt).toLocaleTimeString()}`
                : "Not synced yet"}
          </p>
        </div>
        <div className="actions">
          <button onClick={() => void sync.syncNow()} disabled={sync.phase === "working"}>Sync now</button>
          <button onClick={() => void sync.signOut()}>Sign out</button>
        </div>
      </div>
      {sync.message && <div className="notice warn" role="status" style={{ marginTop: 10, marginBottom: 0 }}>{sync.message}</div>}
    </div>
  );
}

/* ---------- Export / import ---------- */
