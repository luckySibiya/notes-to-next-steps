"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import type { ActionItem, Extraction, Flag, Note, Priority } from "@/lib/types";
import { EMPTY_STATE, loadState, newId, parseState, saveState, type AppState } from "@/lib/store";
import { formatDue, isValidISO } from "@/lib/dates";
import { BUCKET_LABELS, BUCKET_ORDER, bucketOf, completeItem, mergeItems, ownersOf, planDay, projectsOf, sortByImportance, type Bucket } from "@/lib/organise";
import { describeRecurrence, type RecurUnit, type Recurrence } from "@/lib/recur";
import { buildICS } from "@/lib/ics";
import { fingerprint, rankByVector } from "@/lib/embed";
import type { SampleNote } from "@/lib/frontmatter";
import type { AskAnswer } from "@/lib/ask";
import { useSpeech } from "./useSpeech";
import { useSync, type Sync } from "./useSync";
import { Tour, TOUR_STEPS } from "./Tour";

type Tab = "today" | "add" | "items" | "notes" | "ask";

const TABS: Array<[Tab, string]> = [
  ["today", "Today"],
  ["add", "Add notes"],
  ["items", "All items"],
  ["notes", "Notes"],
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

const FLAG_TEXT: Record<Flag, string> = {
  "owner-not-in-note": "AI named an owner who isn't in the note, so it was removed",
  "date-not-in-note": "AI gave a date the note doesn't mention, so it was removed",
  "evidence-not-found": "Couldn't find this in the note; check it",
  "date-ambiguous": "The deadline is vague; set a date if you know it",
};

const FLAG_SHORT: Record<Flag, string> = {
  "owner-not-in-note": "owner removed",
  "date-not-in-note": "date removed",
  "evidence-not-found": "check wording",
  "date-ambiguous": "vague date",
};

function todayLocal(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

function ownerLabel(owner: string | null, myName: string): string {
  if (owner === "me") return myName ? `${myName} (me)` : "Me";
  return owner ?? "No owner";
}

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

  /**
   * Records the state before a change so it can be put back. Anything that
   * removes or rewrites more than one field goes through here; plain edits
   * (typing a name, changing one priority) are not worth a step.
   */
  function remember(label: string) {
    setUndoStack((u) => [{ label, state }, ...u].slice(0, 20));
  }

  function undo() {
    setUndoStack(([top, ...rest]) => {
      if (top) setState(top.state);
      return rest;
    });
  }

  function updateItem(id: string, patch: Partial<ActionItem>) {
    setState((s) => ({ ...s, items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
  }

  function toggleDone(item: ActionItem) {
    // Repeating items roll forward rather than simply closing, so this goes
    // through completeItem instead of flipping status directly.
    const { items, spawned } = completeItem(state.items, item.id, today, new Date().toISOString(), () => newId("item"));
    // A plain tick is undone by ticking again, so it needs no undo step. Rolling
    // a repeat forward creates a second item that un-ticking would not remove.
    if (spawned) remember(`Completed "${item.task}"`);
    setState((s) => ({ ...s, items }));
  }

  function deleteItem(id: string) {
    remember("Deleted an item");
    const at = new Date().toISOString();
    setState((s) => ({
      ...s,
      items: s.items.filter((i) => i.id !== id),
      tombstones: { ...(s.tombstones ?? {}), [id]: { kind: "item", at } },
    }));
  }

  function deleteNote(id: string) {
    const count = state.items.filter((i) => i.noteId === id).length;
    if (!window.confirm(`Delete this note and its ${count} action item${count === 1 ? "" : "s"}?`)) return;
    remember(`Deleted a note and ${count} item${count === 1 ? "" : "s"}`);
    const at = new Date().toISOString();
    setState((s) => {
      const graves: Record<string, { kind: "note" | "item"; at: string }> = { ...(s.tombstones ?? {}), [id]: { kind: "note", at } };
      for (const i of s.items) if (i.noteId === id) graves[i.id] = { kind: "item", at };
      return { ...s, notes: s.notes.filter((n) => n.id !== id), items: s.items.filter((i) => i.noteId !== id), tombstones: graves };
    });
  }

  /** Applies one change to many items at once, as a single undo step. */
  function bulkUpdate(ids: Set<string>, patch: Partial<ActionItem>, label: string) {
    remember(label);
    setState((s) => ({ ...s, items: s.items.map((i) => (ids.has(i.id) ? { ...i, ...patch } : i)) }));
  }

  function bulkDelete(ids: Set<string>) {
    remember(`Deleted ${ids.size} item${ids.size === 1 ? "" : "s"}`);
    const at = new Date().toISOString();
    setState((s) => {
      const graves = { ...(s.tombstones ?? {}) };
      for (const id of ids) graves[id] = { kind: "item" as const, at };
      return { ...s, items: s.items.filter((i) => !ids.has(i.id)), tombstones: graves };
    });
  }

  function bulkComplete(ids: Set<string>) {
    remember(`Completed ${ids.size} item${ids.size === 1 ? "" : "s"}`);
    const now = new Date().toISOString();
    setState((s) => {
      let items = s.items;
      for (const id of ids) {
        if (items.find((i) => i.id === id)?.status === "done") continue;
        items = completeItem(items, id, today, now, () => newId("item")).items;
      }
      return { ...s, items };
    });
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
              // Compute the merge here rather than inside a state updater, which React runs later.
              const { items: mergedItems, merged } = mergeItems(state.items, items);
              setState({ ...state, notes: [note, ...state.notes], items: mergedItems });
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

function TodayView({
  state, today, noteById, onToggle, onUpdate, goAdd, goNotes,
}: {
  state: AppState; today: string; noteById: Map<string, Note>;
  onToggle: (i: ActionItem) => void; onUpdate: (id: string, p: Partial<ActionItem>) => void; goAdd: () => void; goNotes: () => void;
}) {
  const plan = planDay(state.items, today);
  const open = state.items.filter((i) => i.status === "open");
  const overdue = open.filter((i) => bucketOf(i, today) === "overdue").length;
  const dueToday = open.filter((i) => bucketOf(i, today) === "today").length;
  const doneThisWeek = state.items.filter((i) => i.status === "done" && i.completedAt && Date.now() - Date.parse(i.completedAt) < 7 * 86_400_000).length;

  if (!state.items.length) {
    // Two different situations, and telling someone to "add your first notes"
    // when they have just added one reads as though it was lost.
    const noteCount = state.notes.length;
    return (
      <div className="panel">
        <h2>{noteCount ? "No action items yet" : "Nothing here yet"}</h2>
        <p className="empty">
          {noteCount
            ? `Your ${noteCount === 1 ? "note is" : `${noteCount} notes are`} saved — ${noteCount === 1 ? "it" : "they"} just didn't contain anything to do. Today's plan fills up as soon as a note has a task in it.`
            : "Add your first notes and your plan for the day will appear here."}
        </p>
        <div className="actions">
          <button className="primary" onClick={goAdd}>Add notes</button>
          {noteCount > 0 && <button className="link" onClick={goNotes}>See saved notes</button>}
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="stats">
        <div className="stat"><b>{open.length}</b><span>open items</span></div>
        <div className="stat"><b style={{ color: overdue ? "var(--danger)" : undefined }}>{overdue}</b><span>overdue</span></div>
        <div className="stat"><b>{dueToday}</b><span>due today</span></div>
        <div className="stat"><b>{doneThisWeek}</b><span>done in the last 7 days</span></div>
      </div>

      <div className="panel">
        <h2>Focus today</h2>
        <p className="muted">Your most important open items: yours or unassigned, ranked by priority and how soon they're due.</p>
        <ItemList items={plan.focus} today={today} myName={state.myName} noteById={noteById} onToggle={onToggle} onUpdate={onUpdate} empty="Nothing urgent for you. Nice." />
      </div>

      <div className="panel">
        <h2>Waiting on others</h2>
        <p className="muted">Other people's items due by tomorrow or already late; worth a nudge.</p>
        <ItemList items={plan.waitingOnOthers} today={today} myName={state.myName} noteById={noteById} onToggle={onToggle} onUpdate={onUpdate} empty="No one owes you anything urgent." />
      </div>

      {plan.needsDetails.length > 0 && (
        <div className="panel">
          <h2>Needs details</h2>
          <p className="muted">Items with no owner, or where the AI's answer couldn't be confirmed from the note. Fill in the gaps.</p>
          <ItemList items={plan.needsDetails} today={today} myName={state.myName} noteById={noteById} onToggle={onToggle} onUpdate={onUpdate} editable empty="" />
        </div>
      )}
    </>
  );
}

/* ---------- Item list ---------- */

function DueChip({ item, today }: { item: ActionItem; today: string }) {
  const b = bucketOf(item, today);
  const cls = item.status === "done" ? "chip" : b === "overdue" ? "chip late" : b === "today" || b === "tomorrow" ? "chip soon" : "chip";
  return <span className={cls} title={item.dueText ? `From the note: "${item.dueText}"` : undefined}>{formatDue(item.dueDate, today)}</span>;
}

/** Selection state, passed down only when the list is in select mode. */
export interface Selection {
  selected: Set<string>;
  onToggleSelect: (id: string) => void;
}

function ItemList({
  items, today, myName, noteById, onToggle, onUpdate, onDelete, editable, empty, selection, cursorId,
}: {
  items: ActionItem[]; today: string; myName: string; noteById: Map<string, Note>;
  onToggle: (i: ActionItem) => void; onUpdate: (id: string, p: Partial<ActionItem>) => void; onDelete?: (id: string) => void;
  editable?: boolean; empty: string; selection?: Selection; cursorId?: string | null;
}) {
  if (!items.length) return empty ? <p className="empty">{empty}</p> : null;
  return (
    <ul className="items">
      {items.map((item) => {
        const note = noteById.get(item.noteId);
        const isCursor = cursorId === item.id;
        return (
          <li key={item.id} className={`${item.status}${isCursor ? " cursor" : ""}`} id={`item-${item.id}`} aria-current={isCursor ? "true" : undefined}>
            {selection ? (
              <input
                type="checkbox"
                checked={selection.selected.has(item.id)}
                onChange={() => selection.onToggleSelect(item.id)}
                aria-label={`Select "${item.task}"`}
              />
            ) : (
              <input type="checkbox" checked={item.status === "done"} onChange={() => onToggle(item)} aria-label={`Mark "${item.task}" ${item.status === "done" ? "not done" : "done"}`} />
            )}
            <div className="item-main">
              <div className="task">{item.task}</div>
              <div className="meta chips">
                <span className={item.owner === "me" ? "chip me" : "chip"}>{ownerLabel(item.owner, myName)}</span>
                <DueChip item={item} today={today} />
                {item.priority !== "medium" && <span className={`chip ${item.priority}`}>{item.priority}</span>}
                {item.project && <span className="chip">{item.project}</span>}
                {item.flags.map((f) => <span key={f} className="chip flag" title={FLAG_TEXT[f]}>{FLAG_SHORT[f]}</span>)}
                {note && <span className="chip" title={note.summary}>from: {note.title}</span>}
                {item.repeat && <span className="chip repeat" title="This comes round again; ticking it off opens the next one">↻ {describeRecurrence(item.repeat)}</span>}
                {item.alsoIn?.length ? <span className="chip" title="The same task came up in other notes, so it was merged">+{item.alsoIn.length} more note{item.alsoIn.length > 1 ? "s" : ""}</span> : null}
              </div>
              {editable && (
                <div className="review-edit">
                  <input aria-label="Owner" placeholder="Owner" defaultValue={item.owner === "me" ? "me" : item.owner ?? ""}
                    onBlur={(e) => onUpdate(item.id, { owner: e.target.value.trim() || null, flags: item.flags.filter((f) => f !== "owner-not-in-note") })} />
                  <input aria-label="Due date" type="date" defaultValue={item.dueDate ?? ""}
                    onChange={(e) => onUpdate(item.id, { dueDate: isValidISO(e.target.value) ? e.target.value : null, flags: item.flags.filter((f) => f !== "date-ambiguous" && f !== "date-not-in-note") })} />
                </div>
              )}
            </div>
            <div className="item-side">
              <select aria-label="Priority" value={item.priority} onChange={(e) => onUpdate(item.id, { priority: e.target.value as Priority })}>
                <option value="high">High</option>
                <option value="medium">Medium</option>
                <option value="low">Low</option>
              </select>
              {onDelete && <button className="link danger" onClick={() => onDelete(item.id)} aria-label={`Delete "${item.task}"`}>Delete</button>}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/* ---------- Add notes ---------- */

interface Draft {
  key: string;
  include: boolean;
  task: string;
  owner: string;
  dueDate: string;
  priority: Priority;
  item: Extraction["items"][number];
}

function AddView({ state, today, onSave, goToday }: { state: AppState; today: string; onSave: (n: Note, i: ActionItem[]) => number; goToday: () => void }) {
  const [title, setTitle] = useState("");
  const [project, setProject] = useState("");
  const [noteDate, setNoteDate] = useState(today);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<Extraction | null>(null);
  const [drafts, setDrafts] = useState<Draft[]>([]);
  const [saved, setSaved] = useState<string | null>(null);
  const [samples, setSamples] = useState<SampleNote[]>([]);
  const resultRef = useRef<HTMLDivElement>(null);

  // Dictation appends to whatever is already in the box, so you can talk, stop,
  // fix a word by hand, and carry on.
  const speech = useSpeech((chunk) => {
    if (!chunk) return;
    setText((t) => (t ? `${t.replace(/\s+$/, "")} ${chunk}` : chunk));
  });

  useEffect(() => {
    fetch("/api/samples").then((r) => r.json()).then((s) => Array.isArray(s) && setSamples(s)).catch(() => {});
  }, []);

  function loadSample(s: SampleNote) {
    setTitle(s.title);
    setProject(s.project ?? "");
    setNoteDate(s.noteDate);
    setText(s.text);
    setResult(null);
    setSaved(null);
  }

  async function analyse() {
    setBusy(true);
    setError(null);
    setSaved(null);
    try {
      const res = await fetch("/api/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, noteDate, myName: state.myName }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Something went wrong.");
      const r = data as Extraction;
      setResult(r);
      if (!project && r.project) setProject(r.project);
      if (!title) setTitle(r.project ? `${r.project} notes` : `Notes ${noteDate}`);
      setDrafts(
        r.items.map((item, idx) => ({
          key: `${idx}`, include: true, task: item.task, owner: item.owner ?? "", dueDate: item.dueDate ?? "", priority: item.priority, item,
        })),
      );
      setTimeout(() => resultRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  function save() {
    if (!result) return;
    const noteId = newId("note");
    const now = new Date().toISOString();
    const proj = project.trim() || null;
    const note: Note = { id: noteId, title: title.trim() || `Notes ${noteDate}`, text, project: proj, noteDate, summary: result.summary, source: result.source, createdAt: now };
    const items: ActionItem[] = drafts
      .filter((d) => d.include && d.task.trim())
      .map((d) => {
        const ownerChanged = (d.owner.trim() || null) !== (d.item.owner ?? null);
        const dateChanged = (d.dueDate || null) !== (d.item.dueDate ?? null);
        // Once the user has set an owner or date themselves, the AI warning about it no longer applies.
        const flags = d.item.flags.filter(
          (f) => !(ownerChanged && f === "owner-not-in-note") && !(dateChanged && (f === "date-ambiguous" || f === "date-not-in-note")),
        );
        return {
          id: newId("item"), noteId, task: d.task.trim(), owner: d.owner.trim() || null,
          dueDate: isValidISO(d.dueDate) ? d.dueDate : null, dueText: dateChanged ? null : d.item.dueText,
          priority: d.priority, status: "open" as const, project: proj, evidence: d.item.evidence, flags, createdAt: now,
        };
      });
    const merged = onSave(note, items);
    setSaved(`Saved ${items.length} item${items.length === 1 ? "" : "s"}${merged ? `; ${merged} matched tasks from earlier notes and were merged` : ""}.`);
    setResult(null);
    setDrafts([]);
    setText("");
    setTitle("");
    setProject("");
    setNoteDate(today);
  }

  return (
    <>
      <div className="panel">
        <h2>Add notes</h2>
        {samples.length > 0 && (
          <div className="actions" style={{ marginBottom: 12 }}>
            <span className="muted">Try a sample:</span>
            {samples.map((s) => (
              <button key={s.file} onClick={() => loadSample(s)}>{s.title}</button>
            ))}
          </div>
        )}
        <div className="row">
          <div>
            <label htmlFor="title">Title (optional)</label>
            <input id="title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Monday stand-up" />
          </div>
          <div>
            <label htmlFor="project">Project (optional)</label>
            <input id="project" value={project} onChange={(e) => setProject(e.target.value)} placeholder="The AI will suggest one" list="projects" />
            <datalist id="projects">{projectsOf(state.items).map((p) => <option key={p} value={p} />)}</datalist>
          </div>
          <div>
            <label htmlFor="notedate">Date of the notes</label>
            <input id="notedate" type="date" value={noteDate} onChange={(e) => setNoteDate(e.target.value)} />
          </div>
        </div>
        <label htmlFor="notes">Notes</label>
        <textarea
          id="notes"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Paste meeting notes, a voice-note transcript, a WhatsApp export, anything messy..."
        />
        {speech.listening && (
          <p className="muted dictating" aria-live="polite">
            <span className="rec-dot" aria-hidden="true" /> Listening{speech.interim ? <>: <em>{speech.interim}</em></> : <>...</>}
          </p>
        )}
        {speech.error && <div className="notice warn" role="alert">{speech.error}</div>}
        <p className="muted">"Friday" or "next week" is worked out from the date of the notes, so old notes still get the right deadlines.</p>
        <div className="actions">
          <button id="find-items" className="primary" onClick={analyse} disabled={busy || !text.trim() || !isValidISO(noteDate)}>
            {busy ? "Reading your notes..." : "Find summary and action items"}
          </button>
          {speech.supported && (
            <button
              onClick={speech.listening ? speech.stop : speech.start}
              className={speech.listening ? "danger" : ""}
              aria-pressed={speech.listening}
              title="Dictate instead of typing. Stays in your browser."
            >
              {speech.listening ? "Stop dictating" : "Dictate"}
            </button>
          )}
        </div>
      </div>

      {error && <div className="notice error" role="alert">{error}</div>}
      <div aria-live="polite">
        {saved && (
          <div className="notice ok">
            {saved} <button className="link" onClick={goToday}>See today's plan</button>
          </div>
        )}
      </div>

      {result && (
        <div className="panel" ref={resultRef}>
          <h2>Check before saving</h2>
          {result.warning && <div className="notice warn">{result.warning}</div>}
          <p className="muted">Read by {result.source === "gemini" ? "Gemini, then checked against your note" : "the built-in rules (no AI)"}. Untick anything that isn't a real task, and fix owners or dates.</p>
          <h3>Summary</h3>
          <p className="summary">{result.summary}</p>
          <h3>Action items ({drafts.filter((d) => d.include).length})</h3>
          {!drafts.length && <p className="empty">No action items found in these notes. You can still save the note and its summary.</p>}
          <ul className="items">
            {drafts.map((d, idx) => (
              <li key={d.key} className={d.include ? "" : "done"}>
                <input type="checkbox" checked={d.include} aria-label="Keep this item"
                  onChange={(e) => setDrafts((ds) => ds.map((x, i) => (i === idx ? { ...x, include: e.target.checked } : x)))} />
                <div className="item-main">
                  <div className="review-edit" style={{ marginTop: 0 }}>
                    <input aria-label="Task" value={d.task} onChange={(e) => setDrafts((ds) => ds.map((x, i) => (i === idx ? { ...x, task: e.target.value } : x)))} />
                    <input aria-label="Owner" placeholder="No owner" value={d.owner} title='Use "me" for yourself'
                      onChange={(e) => setDrafts((ds) => ds.map((x, i) => (i === idx ? { ...x, owner: e.target.value } : x)))} />
                    <input aria-label="Due date" type="date" value={d.dueDate}
                      onChange={(e) => setDrafts((ds) => ds.map((x, i) => (i === idx ? { ...x, dueDate: e.target.value } : x)))} />
                    <select aria-label="Priority" value={d.priority} onChange={(e) => setDrafts((ds) => ds.map((x, i) => (i === idx ? { ...x, priority: e.target.value as Priority } : x)))}>
                      <option value="high">High</option>
                      <option value="medium">Medium</option>
                      <option value="low">Low</option>
                    </select>
                  </div>
                  <div className="meta chips">
                    {d.item.dueText && <span className="chip" title="The words in the note that set the deadline">"{d.item.dueText}"</span>}
                    {d.item.flags.map((f) => <span key={f} className="chip flag" title={FLAG_TEXT[f]}>{FLAG_TEXT[f]}</span>)}
                  </div>
                  {d.item.evidence && <div className="evidence">"{d.item.evidence}"</div>}
                </div>
              </li>
            ))}
          </ul>
          <div className="actions" style={{ marginTop: 12 }}>
            <button className="primary" onClick={save}>Save to my list</button>
            <button onClick={() => setResult(null)}>Discard</button>
          </div>
        </div>
      )}
    </>
  );
}

/* ---------- All items ---------- */

type GroupBy = "due" | "project" | "owner";

function ItemsView({
  state, today, noteById, onToggle, onUpdate, onDelete, onBulkUpdate, onBulkDelete, onBulkComplete,
}: {
  state: AppState; today: string; noteById: Map<string, Note>;
  onToggle: (i: ActionItem) => void; onUpdate: (id: string, p: Partial<ActionItem>) => void; onDelete: (id: string) => void;
  onBulkUpdate: (ids: Set<string>, patch: Partial<ActionItem>, label: string) => void;
  onBulkDelete: (ids: Set<string>) => void;
  onBulkComplete: (ids: Set<string>) => void;
}) {
  const [status, setStatus] = useState<"open" | "done" | "all">("open");
  const [project, setProject] = useState("");
  const [owner, setOwner] = useState("");
  const [groupBy, setGroupBy] = useState<GroupBy>("due");
  const [query, setQuery] = useState("");
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [cursorId, setCursorId] = useState<string | null>(null);

  // Memoised so it is not re-sorted on every keystroke, and so the grouping below
  // gets a stable array to depend on rather than a fresh one each render.
  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sortByImportance(
      state.items.filter(
        (i) =>
          (status === "all" || i.status === status) &&
          (!project || i.project === project) &&
          (!owner || (owner === "__me" ? i.owner === "me" : owner === "__none" ? i.owner === null : i.owner === owner)) &&
          (!q || i.task.toLowerCase().includes(q)),
      ),
      today,
    );
  }, [state.items, status, project, owner, query, today]);

  const groups: Array<[string, ActionItem[]]> = useMemo(() => {
    if (groupBy === "due") {
      return BUCKET_ORDER.map((b: Bucket) => [BUCKET_LABELS[b], filtered.filter((i) => bucketOf(i, today) === b)] as [string, ActionItem[]]).filter(([, l]) => l.length);
    }
    const keyOf = (i: ActionItem) => (groupBy === "project" ? i.project ?? "No project" : ownerLabel(i.owner, state.myName));
    const map = new Map<string, ActionItem[]>();
    for (const i of filtered) map.set(keyOf(i), [...(map.get(keyOf(i)) ?? []), i]);
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [filtered, groupBy, today, state.myName]);

  // The order the eye follows down the page, which is what j/k should walk.
  const visible = useMemo(() => groups.flatMap(([, list]) => list), [groups]);

  // Drop selections and the cursor when filtering hides what they pointed at,
  // so a bulk action can never touch something that is no longer on screen.
  useEffect(() => {
    const ids = new Set(visible.map((i) => i.id));
    setSelected((prev) => {
      const next = new Set([...prev].filter((id) => ids.has(id)));
      return next.size === prev.size ? prev : next;
    });
    setCursorId((c) => (c && ids.has(c) ? c : null));
  }, [visible]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      const el = e.target as HTMLElement | null;
      if (el && (el.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(el.tagName))) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (!visible.length) return;
      const at = cursorId ? visible.findIndex((i) => i.id === cursorId) : -1;

      if (e.key === "j" || e.key === "k") {
        e.preventDefault();
        const next = e.key === "j" ? Math.min(at + 1, visible.length - 1) : Math.max(at <= 0 ? 0 : at - 1, 0);
        const id = visible[next].id;
        setCursorId(id);
        document.getElementById(`item-${id}`)?.scrollIntoView({ block: "nearest" });
      } else if (e.key === "x" && at >= 0) {
        e.preventDefault();
        if (selectMode) toggleSelect(visible[at].id);
        else onToggle(visible[at]);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [visible, cursorId, selectMode, onToggle]);

  function toggleSelect(id: string) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function leaveSelectMode() {
    setSelectMode(false);
    setSelected(new Set());
  }

  const selection: Selection | undefined = selectMode ? { selected, onToggleSelect: toggleSelect } : undefined;

  return (
    <>
      <div className="panel">
        <div className="row" style={{ marginBottom: 0 }}>
          <div>
            <label htmlFor="f-status">Show</label>
            <select id="f-status" value={status} onChange={(e) => setStatus(e.target.value as typeof status)}>
              <option value="open">Open</option>
              <option value="done">Done</option>
              <option value="all">All</option>
            </select>
          </div>
          <div>
            <label htmlFor="f-group">Group by</label>
            <select id="f-group" value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)}>
              <option value="due">Due date</option>
              <option value="project">Project</option>
              <option value="owner">Owner</option>
            </select>
          </div>
          <div>
            <label htmlFor="f-project">Project</label>
            <select id="f-project" value={project} onChange={(e) => setProject(e.target.value)}>
              <option value="">All projects</option>
              {projectsOf(state.items).map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="f-owner">Owner</label>
            <select id="f-owner" value={owner} onChange={(e) => setOwner(e.target.value)}>
              <option value="">Anyone</option>
              <option value="__me">Me</option>
              <option value="__none">No owner</option>
              {ownersOf(state.items).map((o) => <option key={o} value={o}>{o}</option>)}
            </select>
          </div>
          <div>
            <label htmlFor="f-q">Search</label>
            <input id="f-q" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Find a task" />
          </div>
        </div>
      </div>
      <div className="actions" style={{ marginBottom: 12 }}>
        {selectMode ? (
          <>
            <button onClick={() => setSelected(new Set(visible.map((i) => i.id)))} disabled={!visible.length}>
              Select all {visible.length ? `(${visible.length})` : ""}
            </button>
            <button onClick={() => setSelected(new Set())} disabled={!selected.size}>Clear</button>
            <button onClick={leaveSelectMode}>Done selecting</button>
          </>
        ) : (
          <button onClick={() => setSelectMode(true)} disabled={!filtered.length}>Select items</button>
        )}
        <span className="muted">Press ? for shortcuts</span>
      </div>

      {selectMode && selected.size > 0 && (
        <BulkBar
          count={selected.size}
          owners={ownersOf(state.items)}
          onComplete={() => { onBulkComplete(selected); leaveSelectMode(); }}
          onDelete={() => { onBulkDelete(selected); leaveSelectMode(); }}
          onPriority={(p) => { onBulkUpdate(selected, { priority: p }, `Changed priority on ${selected.size} item${selected.size === 1 ? "" : "s"}`); leaveSelectMode(); }}
          onOwner={(o) => { onBulkUpdate(selected, { owner: o }, `Reassigned ${selected.size} item${selected.size === 1 ? "" : "s"}`); leaveSelectMode(); }}
        />
      )}

      {!filtered.length && <p className="empty">No items match.</p>}
      {groups.map(([label, list]) => (
        <div className="panel" key={label}>
          <h2>{label} <span className="muted">{list.length}</span></h2>
          <ItemList
            items={list} today={today} myName={state.myName} noteById={noteById}
            onToggle={onToggle} onUpdate={onUpdate} onDelete={onDelete} empty=""
            selection={selection} cursorId={cursorId}
          />
        </div>
      ))}
    </>
  );
}

/** The bar that appears once items are selected. Every action closes select mode. */
function BulkBar({
  count, owners, onComplete, onDelete, onPriority, onOwner,
}: {
  count: number; owners: string[];
  onComplete: () => void; onDelete: () => void;
  onPriority: (p: Priority) => void; onOwner: (o: string | null) => void;
}) {
  return (
    <div className="panel bulk-bar">
      <div className="actions">
        <strong>{count} selected</strong>
        <button onClick={onComplete}>Mark done</button>

        <label htmlFor="bulk-priority" className="sr-only">Set priority for selected items</label>
        <select id="bulk-priority" defaultValue="" onChange={(e) => e.target.value && onPriority(e.target.value as Priority)}>
          <option value="">Set priority...</option>
          <option value="high">High</option>
          <option value="medium">Medium</option>
          <option value="low">Low</option>
        </select>

        <label htmlFor="bulk-owner" className="sr-only">Set owner for selected items</label>
        <select id="bulk-owner" defaultValue="" onChange={(e) => { if (e.target.value) onOwner(e.target.value === "__none" ? null : e.target.value === "__me" ? "me" : e.target.value); }}>
          <option value="">Set owner...</option>
          <option value="__me">Me</option>
          <option value="__none">No owner</option>
          {owners.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>

        <button className="danger" onClick={onDelete}>Delete</button>
      </div>
      <p className="muted" style={{ margin: "6px 0 0" }}>Any of these can be undone.</p>
    </div>
  );
}

/* ---------- Notes ---------- */

function NotesView({ state, onDelete }: { state: AppState; onDelete: (id: string) => void }) {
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
              <summary>{n.title} <span className="muted">· {n.noteDate}{n.project ? ` · ${n.project}` : ""} · {done}/{items.length} done</span></summary>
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

function AskView({ state, today, noteById }: { state: AppState; today: string; noteById: Map<string, Note> }) {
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

const SHORTCUTS: Array<[string, string]> = [
  ["1 - 5", "Jump to a section"],
  ["[ / ]", "Previous / next section"],
  ["n", "Add notes"],
  ["/", "Search all items"],
  ["j / k", "Move down / up the item list"],
  ["x", "Tick the highlighted item off"],
  ["u  or  \u2318Z", "Undo the last change"],
  ["?", "Show or hide this list"],
];

function ShortcutHelp({ onClose }: { onClose: () => void }) {
  // Esc is handled globally; this traps nothing, so the page stays usable behind it.
  return (
    <div className="panel shortcuts" role="dialog" aria-label="Keyboard shortcuts">
      <div className="actions" style={{ justifyContent: "space-between" }}>
        <h2 style={{ margin: 0 }}>Keyboard shortcuts</h2>
        <button className="link" onClick={onClose}>Close</button>
      </div>
      <dl className="kbd-list">
        {SHORTCUTS.map(([keys, what]) => (
          <div key={keys}>
            <dt><kbd>{keys}</kbd></dt>
            <dd>{what}</dd>
          </div>
        ))}
      </dl>
      <p className="muted">Shortcuts are off while you are typing in a field.</p>
    </div>
  );
}

/* ---------- Account and sync ---------- */

function AccountPanel({ sync }: { sync: Sync }) {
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

function DataFooter({ state, setState, onReplayTour }: { state: AppState; setState: (s: AppState) => void; onReplayTour: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);

  /** Hands the browser a file. Shared by the JSON backup and the calendar export. */
  function download(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportCalendar() {
    const ics = buildICS(state.items, {
      stamp: new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""),
      noteTitles: new Map(state.notes.map((n) => [n.id, n.title])),
    });
    if (!ics) {
      setMsg("Nothing to export: no item has a due date yet.");
      return;
    }
    download(new Blob([ics], { type: "text/calendar;charset=utf-8" }), `notes-to-next-steps-${todayLocal()}.ics`);
  }

  function exportData() {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `notes-to-next-steps-${todayLocal()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async function importData(file: File) {
    try {
      const parsed = parseState(JSON.parse(await file.text()));
      if (!parsed.notes.length) throw new Error("No notes found in that file.");
      if (!window.confirm(`Replace your current data with ${parsed.notes.length} notes and ${parsed.items.length} items from this file?`)) return;
      setState(parsed);
      setMsg("Imported.");
    } catch (e) {
      setMsg(`Couldn't import: ${(e as Error).message}`);
    }
  }

  return (
    <footer className="foot">
      <span>Your notes are saved in this browser only.</span>
      <button className="link" onClick={onReplayTour}>Show the tour</button>
      <button onClick={exportData} disabled={!state.notes.length}>Export</button>
      <button onClick={exportCalendar} disabled={!state.items.some((i) => i.dueDate)} title="Download deadlines as a calendar file for Google Calendar, Apple Calendar or Outlook">
        Add to calendar
      </button>
      <button onClick={() => fileRef.current?.click()}>Import</button>
      <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importData(e.target.files[0])} />
      <button className="danger" disabled={!state.notes.length} onClick={() => window.confirm("Delete all notes and items in this browser?") && setState({ ...EMPTY_STATE, myName: state.myName })}>
        Clear all
      </button>
      {msg && <span>{msg}</span>}
    </footer>
  );
}
