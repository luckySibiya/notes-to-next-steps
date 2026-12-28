"use client";

/**
 * Shown when a render throws anywhere in the page.
 *
 * The important job here is not the apology, it is the reassurance: notes live
 * in this browser's storage, not in the component that just crashed, so they
 * are still there. Without this screen the user sees a blank white page with
 * their notes apparently gone, which is the single worst impression this app
 * could give. The export button reads straight from storage and does not touch
 * React state, so it still works even though the page did not render.
 */
import { useEffect, useState } from "react";
import { loadState } from "@/lib/store";

export default function Error({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const [counts, setCounts] = useState<{ notes: number; items: number } | null>(null);

  useEffect(() => {
    // Read straight from storage: whatever broke, this is the real answer to
    // "are my notes still there".
    try {
      const s = loadState();
      setCounts({ notes: s.notes.length, items: s.items.length });
    } catch {
      setCounts(null);
    }
  }, []);

  function download() {
    try {
      const blob = new Blob([JSON.stringify(loadState(), null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `notes-to-next-steps-backup-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      /* nothing more we can do from here */
    }
  }

  return (
    <div className="wrap">
      <div className="panel" role="alert">
        <h2>Something broke on this screen</h2>

        {counts ? (
          <p className="empty">
            {counts.notes === 0 && counts.items === 0
              ? "Nothing was saved in this browser yet, so there is nothing to lose."
              : `Your ${counts.notes} note${counts.notes === 1 ? "" : "s"} and ${counts.items} item${counts.items === 1 ? "" : "s"} are still saved in this browser. This is a display problem, not lost data.`}
          </p>
        ) : (
          <p className="empty">The page failed to draw. Your notes are saved in this browser, not in the page.</p>
        )}

        <div className="actions" style={{ marginTop: 12 }}>
          <button className="primary" onClick={reset}>Try again</button>
          <button onClick={() => window.location.reload()}>Reload the page</button>
          {counts && counts.notes > 0 && <button onClick={download}>Download a backup first</button>}
        </div>

        {error.digest && <p className="muted" style={{ marginTop: 12 }}>Reference: {error.digest}</p>}
      </div>
    </div>
  );
}
