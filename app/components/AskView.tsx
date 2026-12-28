"use client";

import { useState } from "react";
import type { Note } from "@/lib/types";
import type { AppState } from "@/lib/store";
import type { AskAnswer } from "@/lib/ask";
import { rankByVector } from "@/lib/embed";

export function AskView({ state, today, noteById }: { state: AppState; today: string; noteById: Map<string, Note> }) {
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [how, setHow] = useState<"relevance" | "recent">("recent");
  const suggestions = ["What did I promise to do this week?", "What is still waiting on someone else?", "What did we decide about the release?"];

  /**
   * Picks which notes to send. With cached vectors we embed just the question
   * and send the closest handful, so a question about something from months ago
   * still finds it. Without them (no key, or not embedded yet) we send
   * everything and let the server's character budget trim by recency.
   */
  async function pickNotes(question: string): Promise<{ ids: string[] | null; how: "relevance" | "recent" }> {
    const vectors = state.vectors ?? {};
    const usable = Object.fromEntries(
      Object.entries(vectors).filter(([id]) => state.notes.some((n) => n.id === id)).map(([id, nv]) => [id, nv.v]),
    );
    if (Object.keys(usable).length < 2) return { ids: null, how: "recent" };
    try {
      const res = await fetch("/api/embed", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "query", texts: [question] }),
      });
      const data = await res.json();
      if (!data?.ok || !data.vectors?.[0]) return { ids: null, how: "recent" };
      const ranked = rankByVector(data.vectors[0], usable, 6);
      // Nothing cleared the relevance floor: fall back rather than send nothing.
      if (!ranked.length) return { ids: null, how: "recent" };
      return { ids: ranked.map((r) => r.id), how: "relevance" };
    } catch {
      return { ids: null, how: "recent" };
    }
  }

  async function run(question: string) {
    setQ(question);
    setBusy(true);
    setError(null);
    try {
      const picked = await pickNotes(question);
      setHow(picked.how);
      const chosen = picked.ids ? state.notes.filter((n) => picked.ids!.includes(n.id)) : state.notes;
      const notes = chosen.map((n) => ({
        id: n.id, title: n.title, noteDate: n.noteDate, summary: n.summary, text: n.text,
        items: state.items.filter((i) => i.noteId === n.id).map((i) => ({ task: i.task, owner: i.owner === "me" ? state.myName || "me" : i.owner, dueDate: i.dueDate, status: i.status })),
      }));
      const res = await fetch("/api/ask", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ question, notes, today }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Something went wrong.");
      setAnswer(data as AskAnswer);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel">
      <h2>Ask my notes</h2>
      <p className="muted">
        Answers come only from the notes you've saved, with links to the notes used.
        {state.notes.length > 1 && (
          <> Searched by {how === "relevance" ? "relevance across all your notes" : "most recent notes first"}.</>
        )}
      </p>
      <form className="actions" onSubmit={(e) => { e.preventDefault(); if (q.trim()) run(q.trim()); }}>
        <label htmlFor="ask" className="sr-only">Question</label>
        <input id="ask" style={{ flex: 1, minWidth: 220 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. When is the internet bill due?" maxLength={500} />
        <button className="primary" type="submit" disabled={busy || !q.trim() || !state.notes.length}>{busy ? "Thinking..." : "Ask"}</button>
      </form>
      <div className="actions" style={{ marginTop: 8 }}>
        {suggestions.map((s) => <button key={s} className="link" onClick={() => run(s)} disabled={busy || !state.notes.length}>{s}</button>)}
      </div>
      {!state.notes.length && <p className="empty">Save some notes first.</p>}
      {error && <div className="notice error" style={{ marginTop: 12 }} role="alert">{error}</div>}
      <div aria-live="polite">
        {answer && (
          <div style={{ marginTop: 14 }}>
            {answer.warning && <div className="notice warn">{answer.warning}</div>}
            {answer.truncatedNotes ? (
              <div className="notice info">
                {answer.truncatedNotes} older note{answer.truncatedNotes > 1 ? "s were" : " was"} too long to include, so this answer didn&apos;t see {answer.truncatedNotes > 1 ? "them" : "it"}.
              </div>
            ) : null}
            <p className="summary">{answer.answer}</p>
            {answer.support.length > 0 && (
              <>
                <p className="muted" style={{ marginBottom: 2 }}>Checked against your notes:</p>
                <ul className="support">
                  {answer.support.map((s, i) => (
                    <li key={`${s.noteId}-${i}`}>
                      <q>{s.quote}</q> <span className="from">— {s.noteTitle}</span>
                    </li>
                  ))}
                </ul>
              </>
            )}
            {answer.noteIds.length > 0 && (
              <p className="muted">Based on: {answer.noteIds.map((id) => noteById.get(id)?.title).filter(Boolean).join(", ")}</p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

/* ---------- Keyboard help ---------- */
