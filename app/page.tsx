"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ActionItem, Note } from "@/lib/types";
import { EMPTY_STATE, loadState, newId, saveState, type AppState } from "@/lib/store";
import { mergeItems } from "@/lib/organise";
import { fingerprint } from "@/lib/embed";
import * as actions from "@/lib/actions";
import { useSync } from "./useSync";
import { Tour, TOUR_STEPS } from "./Tour";
import { todayLocal } from "./components/shared";
import { TodayView } from "./components/TodayView";
import { AddView } from "./components/AddView";
import { ItemsView } from "./components/ItemsView";
import { NotesView } from "./components/NotesView";
import { AskView } from "./components/AskView";
import { ShortcutHelp } from "./components/ShortcutHelp";
import { AccountPanel } from "./components/AccountPanel";
import { DataFooter } from "./components/DataFooter";

type Tab = "today" | "add" | "items" | "notes" | "ask";

const TABS: Array<[Tab, string]> = [
  ["today", "Today"],
  ["add", "Add notes"],
  ["items", "All items"],
  ["notes", "Saved notes"],
  ["ask", "Ask my notes"],
];

// Shown on the phone tab bar, where a label alone is too small to tap with confidence.
const icon = (d: string) => (
  <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>
);
const TAB_ICONS: Record<Tab, ReactNode> = {
  today: icon("M12 3v2M12 19v2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M3 12h2M19 12h2M5.6 18.4 7 17M17 7l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"),
  add: icon("M12 5v14M5 12h14"),
  items: icon("M9 6h11M9 12h11M9 18h11M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"),
  notes: icon("M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5"),
  ask: icon("M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12zM9.5 9.5a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .8-1 1.5M12 16h.01"),
};

/** Set once the tour has been closed, so it only ever opens itself once. */
const TOUR_SEEN = "notes-to-next-steps:tour-seen";

/** One step back, with a label so the toast can say what it is undoing. */
interface UndoStep {
  label: string;
  state: AppState;
}

export default function Home() {
  const [state, setState] = useState<AppState>(EMPTY_STATE);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<Tab>("today");
  const [aiStatus, setAiStatus] = useState<{ ai: "gemini" | "rules"; model: string | null } | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [undoStack, setUndoStack] = useState<UndoStep[]>([]);
  const [showHelp, setShowHelp] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const today = todayLocal();

  useEffect(() => {
    const s = loadState();
    setState(s);
    setLoaded(true);
    if (!s.notes.length) setTab("add");
    // First visit only: no notes yet and the tour has never been closed. Wrapped
    // because a blocked localStorage should not stop the app loading.
    try {
      if (!s.notes.length && !window.localStorage.getItem(TOUR_SEEN)) setTourOpen(true);
    } catch {
      /* storage unavailable; just skip the tour */
    }
    fetch("/api/status").then((r) => r.json()).then(setAiStatus).catch(() => setAiStatus(null));
  }, []);

  // Every edit rewrites the whole store, so typing in the name field used to
  // serialise all notes and items on each keystroke. Settle first, and flush on
  // the way out so nothing is lost if the tab closes inside the delay.
  const latest = useRef(state);
  latest.current = state;
  useEffect(() => {
    if (!loaded) return;
    const t = setTimeout(() => setSaveFailed(!saveState(state)), 300);
    return () => clearTimeout(t);
  }, [state, loaded]);

  useEffect(() => {
    if (!loaded) return;
    const flush = () => saveState(latest.current);
    window.addEventListener("pagehide", flush);
    return () => {
      window.removeEventListener("pagehide", flush);
      flush();
    };
  }, [loaded]);

  const openCount = state.items.filter((i) => i.status === "open").length;

  function undo() {
    setUndoStack(([top, ...rest]) => {
      if (top) setState(top.state);
      return rest;
    });
  }

  /**
   * Applies one of the pure state changes and records an undo step if it earned
   * one. Every destructive path goes through here, so nothing can delete
   * something without leaving a way back.
   */
  function apply(change: actions.Change) {
    if (change.state === state) return;
    if (change.undoLabel) setUndoStack((u) => [{ label: change.undoLabel!, state }, ...u].slice(0, 20));
    setState(change.state);
  }

  function updateItem(id: string, patch: Partial<ActionItem>) {
    setState((s) => actions.updateItem(s, id, patch));
  }
  function toggleDone(item: ActionItem) {
    apply(actions.toggleItem(state, item.id, today, new Date().toISOString(), () => newId("item")));
  }
  function deleteItem(id: string) {
    apply(actions.removeItem(state, id, new Date().toISOString()));
  }
  function deleteNote(id: string) {
    const count = state.items.filter((i) => i.noteId === id).length;
    if (!window.confirm(`Delete this note and its ${count} action item${count === 1 ? "" : "s"}?`)) return;
    apply(actions.removeNote(state, id, new Date().toISOString()));
  }
  function bulkUpdate(ids: Set<string>, patch: Partial<ActionItem>, label: string) {
    apply(actions.bulkPatch(state, ids, patch, label));
  }
  function bulkDelete(ids: Set<string>) {
    apply(actions.bulkRemove(state, ids, new Date().toISOString()));
  }
  function bulkComplete(ids: Set<string>) {
    apply(actions.bulkComplete(state, ids, today, new Date().toISOString(), () => newId("item")));
  }

  const noteById = useMemo(() => new Map(state.notes.map((n) => [n.id, n])), [state.notes]);

  const applyMerged = useCallback((next: AppState) => setState(next), []);
  const sync = useSync(state, applyMerged);

  /**
   * Embeds any note whose text has no matching cached vector. Runs quietly in
   * the background: if there is no key, or the call fails, Ask simply falls
   * back to sending the most recent notes as before.
   */
  useEffect(() => {
    if (!loaded || !state.notes.length) return;
    const stale = state.notes.filter((n) => state.vectors?.[n.id]?.fp !== fingerprint(`${n.title}\n${n.text}`));
    if (!stale.length) return;
    const batch = stale.slice(0, 20);
    let cancelled = false;
    fetch("/api/embed", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ kind: "document", texts: batch.map((n) => `${n.title}\n${n.text}`) }),
    })
      .then((r) => r.json())
      .then((d) => {
        if (cancelled || !d?.ok || !Array.isArray(d.vectors) || d.vectors.length !== batch.length) return;
        setState((prev) => {
          const vectors = { ...(prev.vectors ?? {}) };
          batch.forEach((n, i) => {
            vectors[n.id] = { fp: fingerprint(`${n.title}\n${n.text}`), v: d.vectors[i] };
          });
          return { ...prev, vectors };
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [loaded, state.notes, state.vectors]);

  // Shortcuts are deliberately inert while typing, so "n" in a note stays an "n".
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) {
        // cmd/ctrl+z is the one combination we do claim.
        if (e.key.toLowerCase() === "z" && (e.metaKey || e.ctrlKey) && !e.shiftKey) {
          e.preventDefault();
          undo();
        }
        return;
      }
      const idx = TABS.findIndex(([k]) => k === tab);
      switch (e.key) {
        case "?":
          e.preventDefault();
          setShowHelp((v) => !v);
          break;
        case "Escape":
          setShowHelp(false);
          break;
        case "n":
          e.preventDefault();
          setTab("add");
          break;
        case "/":
          e.preventDefault();
          setTab("items");
          // The field only exists once the tab has rendered.
          setTimeout(() => document.getElementById("f-q")?.focus(), 0);
          break;
        case "u":
          e.preventDefault();
          undo();
          break;
        default:
          if (/^[1-5]$/.test(e.key)) {
            e.preventDefault();
            setTab(TABS[Number(e.key) - 1][0]);
          } else if (idx >= 0 && (e.key === "[" || e.key === "]")) {
            e.preventDefault();
            setTab(TABS[(idx + (e.key === "]" ? 1 : -1) + TABS.length) % TABS.length][0]);
          }
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab, state, undoStack]);

  return (
    <div className="wrap">
      <header className="top">
        <div className="masthead">
          <h1>Notes</h1>
          <p className="dateline" suppressHydrationWarning>{new Date(`${today}T12:00:00`).toLocaleDateString("en-ZA", { weekday: "long", day: "numeric", month: "long" })}</p>
        </div>
        <p className="tagline">Paste messy notes. Get a summary and action items. Keep every task in one place.</p>
        <div className="who">
          <label htmlFor="myname">I am</label>
          <input
            id="myname"
            placeholder="your name"
            value={state.myName}
            onChange={(e) => setState((s) => ({ ...s, myName: e.target.value, myNameUpdatedAt: new Date().toISOString() }))}
            title="Tasks for this name count as yours in Today's plan"
          />
          {aiStatus && (
            <span className={`ai-status ${aiStatus.ai === "gemini" ? "on" : "off"}`} title={aiStatus.ai === "gemini" ? "Notes are read by Gemini, then checked" : "No AI key set: using the built-in rules"}>
              {aiStatus.ai === "gemini" ? `AI: ${aiStatus.model}` : "AI off: rules"}
            </span>
          )}
        </div>
      </header>

      {saveFailed && <div className="notice error">Your browser blocked saving. Changes will be lost when you close this tab; use Export to keep a copy.</div>}

      <div aria-live="polite">
        {undoStack.length > 0 && (
          <div className="notice info undo">
            <span>{undoStack[0].label}.</span>
            <button className="link" onClick={undo}>Undo</button>
            <button className="link muted-btn" onClick={() => setUndoStack([])} aria-label="Dismiss undo">Dismiss</button>
          </div>
        )}
      </div>

      {showHelp && <ShortcutHelp onClose={() => setShowHelp(false)} />}

      {tourOpen && (
        <Tour
          steps={TOUR_STEPS}
          setTab={setTab}
          onClose={() => {
            setTourOpen(false);
            try {
              window.localStorage.setItem(TOUR_SEEN, "1");
            } catch {
              /* nothing to remember it with; it will offer itself again */
            }
            setTab(state.notes.length ? "today" : "add");
          }}
        />
      )}

      <nav className="tabs">
        <div role="tablist" aria-label="Sections" style={{ display: "contents" }}>
          {TABS.map(([key, label], idx) => (
            <button
              key={key}
              id={`tab-${key}`}
              role="tab"
              aria-selected={tab === key}
              aria-controls={`panel-${key}`}
              // Arrow keys move between tabs; only the active one is in the tab order.
              tabIndex={tab === key ? 0 : -1}
              onClick={() => setTab(key)}
              onKeyDown={(e) => {
                const step = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : e.key === "Home" ? -idx : e.key === "End" ? TABS.length - 1 - idx : 0;
                if (!step) return;
                e.preventDefault();
                const next = TABS[(idx + step + TABS.length) % TABS.length][0];
                setTab(next);
                document.getElementById(`tab-${next}`)?.focus();
              }}
            >
              <span className="tab-icon" aria-hidden="true">{TAB_ICONS[key]}</span>
              <span className="tab-label">{label}</span>
              {key === "items" && openCount > 0 && <span className="count">{openCount}</span>}
            </button>
          ))}
        </div>
      </nav>

      <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} tabIndex={-1}>
        {tab === "today" && <TodayView state={state} today={today} noteById={noteById} onToggle={toggleDone} onUpdate={updateItem} goAdd={() => setTab("add")} goNotes={() => setTab("notes")} />}
        {tab === "add" && (
          <AddView
            state={state}
            today={today}
            onSave={(note, items) => {
              const { state: next, merged } = actions.saveNote(state, note, items);
              setState(next);
              return merged;
            }}
            goToday={() => setTab("today")}
          />
        )}
        {tab === "items" && (
          <ItemsView
            state={state}
            today={today}
            noteById={noteById}
            onToggle={toggleDone}
            onUpdate={updateItem}
            onDelete={deleteItem}
            onBulkUpdate={bulkUpdate}
            onBulkDelete={bulkDelete}
            onBulkComplete={bulkComplete}
          />
        )}
        {tab === "notes" && <NotesView state={state} onDelete={deleteNote} />}
        {tab === "ask" && <AskView state={state} today={today} noteById={noteById} />}
      </div>

      <AccountPanel sync={sync} />

      <DataFooter state={state} setState={setState} onReplayTour={() => setTourOpen(true)} />
    </div>
  );
}

/* ---------- Today ---------- */
