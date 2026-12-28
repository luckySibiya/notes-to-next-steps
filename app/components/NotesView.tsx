"use client";

import type { AppState } from "@/lib/store";
import { formatDate } from "@/lib/dates";

export function NotesView({ state, onDelete }: { state: AppState; onDelete: (id: string) => void }) {
  if (!state.notes.length) return <p className="empty">No notes saved yet.</p>;
  const sorted = [...state.notes].sort((a, b) => b.noteDate.localeCompare(a.noteDate) || b.createdAt.localeCompare(a.createdAt));
  return (
    <>
      {sorted.map((n) => {
        const items = state.items.filter((i) => i.noteId === n.id || i.alsoIn?.includes(n.id));
        const done = items.filter((i) => i.status === "done").length;
        return (
          <div className="panel" key={n.id}>
            <details className="note">
              <summary>{n.title} <span className="muted note-meta">· {formatDate(n.noteDate)}{n.project ? ` · ${n.project}` : ""} · {done}/{items.length} done</span></summary>
              <h3>Summary</h3>
              <p className="summary">{n.summary}</p>
              <h3>Original notes</h3>
              <pre>{n.text}</pre>
              <p className="muted">Read by {n.source === "gemini" ? "Gemini" : "the built-in rules"}.</p>
              <button className="danger" onClick={() => onDelete(n.id)}>Delete note</button>
            </details>
          </div>
        );
      })}
    </>
  );
}

/* ---------- Ask ---------- */
