"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ActionItem, Extraction, Flag, Note, Priority } from "@/lib/types";
import { EMPTY_STATE, loadState, newId, parseState, saveState, type AppState } from "@/lib/store";
import { formatDue, isValidISO } from "@/lib/dates";
import { BUCKET_LABELS, BUCKET_ORDER, bucketOf, mergeItems, ownersOf, planDay, projectsOf, sortByImportance, type Bucket } from "@/lib/organise";
import type { SampleNote } from "@/lib/frontmatter";
import type { AskAnswer } from "@/lib/ask";

type Tab = "today" | "add" | "items" | "notes" | "ask";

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

export default function Home() {
  const [state, setState] = useState<AppState>(EMPTY_STATE);
  const [loaded, setLoaded] = useState(false);
  const [tab, setTab] = useState<Tab>("today");
  const [aiStatus, setAiStatus] = useState<{ ai: "gemini" | "rules"; model: string | null } | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const today = todayLocal();

  useEffect(() => {
    const s = loadState();
    setState(s);
    setLoaded(true);
    if (!s.notes.length) setTab("add");
    fetch("/api/status").then((r) => r.json()).then(setAiStatus).catch(() => setAiStatus(null));
  }, []);

  useEffect(() => {
    if (loaded) setSaveFailed(!saveState(state));
  }, [state, loaded]);

  const openCount = state.items.filter((i) => i.status === "open").length;

  function updateItem(id: string, patch: Partial<ActionItem>) {
    setState((s) => ({ ...s, items: s.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) }));
  }
  function toggleDone(item: ActionItem) {
    updateItem(item.id, item.status === "open" ? { status: "done", completedAt: new Date().toISOString() } : { status: "open", completedAt: undefined });
  }
  function deleteItem(id: string) {
    setState((s) => ({ ...s, items: s.items.filter((i) => i.id !== id) }));
  }
  function deleteNote(id: string) {
    if (!window.confirm("Delete this note and its action items?")) return;
    setState((s) => ({ ...s, notes: s.notes.filter((n) => n.id !== id), items: s.items.filter((i) => i.noteId !== id) }));
  }

  const noteById = useMemo(() => new Map(state.notes.map((n) => [n.id, n])), [state.notes]);

  return (
    <div className="wrap">
      <header className="top">
        <div>
          <h1>Notes to Next Steps</h1>
          <p>Paste messy notes. Get a summary and action items. Keep every task in one place.</p>
        </div>
        <div className="who">
          <label htmlFor="myname" className="sr-only">Your name</label>
          <span>I am</span>
          <input
            id="myname"
            placeholder="Your name"
            value={state.myName}
            onChange={(e) => setState((s) => ({ ...s, myName: e.target.value }))}
            title="Tasks for this name count as yours in Today's plan"
          />
          {aiStatus && (
            <span className="chip" title={aiStatus.ai === "gemini" ? "Notes are read by Gemini, then checked" : "No AI key set: using the built-in rules"}>
              {aiStatus.ai === "gemini" ? `AI: ${aiStatus.model}` : "AI off: rules"}
            </span>
          )}
        </div>
      </header>

      {saveFailed && <div className="notice error">Your browser blocked saving. Changes will be lost when you close this tab; use Export to keep a copy.</div>}

      <nav className="tabs" role="tablist">
        {(
          [
            ["today", "Today"],
            ["add", "Add notes"],
            ["items", "All items"],
            ["notes", "Notes"],
            ["ask", "Ask my notes"],
          ] as Array<[Tab, string]>
        ).map(([key, label]) => (
          <button key={key} role="tab" aria-selected={tab === key} onClick={() => setTab(key)}>
            {label}
            {key === "items" && openCount > 0 && <span className="count">{openCount}</span>}
          </button>
        ))}
      </nav>

      {tab === "today" && <TodayView state={state} today={today} noteById={noteById} onToggle={toggleDone} onUpdate={updateItem} goAdd={() => setTab("add")} />}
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
      {tab === "items" && <ItemsView state={state} today={today} noteById={noteById} onToggle={toggleDone} onUpdate={updateItem} onDelete={deleteItem} />}
      {tab === "notes" && <NotesView state={state} onDelete={deleteNote} />}
      {tab === "ask" && <AskView state={state} today={today} noteById={noteById} />}

      <DataFooter state={state} setState={setState} />
    </div>
  );
}

/* ---------- Today ---------- */

function TodayView({
  state, today, noteById, onToggle, onUpdate, goAdd,
}: {
  state: AppState; today: string; noteById: Map<string, Note>;
  onToggle: (i: ActionItem) => void; onUpdate: (id: string, p: Partial<ActionItem>) => void; goAdd: () => void;
}) {
  const plan = planDay(state.items, today);
  const open = state.items.filter((i) => i.status === "open");
  const overdue = open.filter((i) => bucketOf(i, today) === "overdue").length;
  const dueToday = open.filter((i) => bucketOf(i, today) === "today").length;
  const doneThisWeek = state.items.filter((i) => i.status === "done" && i.completedAt && Date.now() - Date.parse(i.completedAt) < 7 * 86_400_000).length;

  if (!state.items.length) {
    return (
      <div className="panel">
        <h2>Nothing here yet</h2>
        <p className="empty">Add your first notes and your plan for the day will appear here.</p>
        <button className="primary" onClick={goAdd}>Add notes</button>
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

function ItemList({
  items, today, myName, noteById, onToggle, onUpdate, onDelete, editable, empty,
}: {
  items: ActionItem[]; today: string; myName: string; noteById: Map<string, Note>;
  onToggle: (i: ActionItem) => void; onUpdate: (id: string, p: Partial<ActionItem>) => void; onDelete?: (id: string) => void;
  editable?: boolean; empty: string;
}) {
  if (!items.length) return empty ? <p className="empty">{empty}</p> : null;
  return (
    <ul className="items">
      {items.map((item) => {
        const note = noteById.get(item.noteId);
        return (
          <li key={item.id} className={item.status}>
            <input type="checkbox" checked={item.status === "done"} onChange={() => onToggle(item)} aria-label={`Mark "${item.task}" ${item.status === "done" ? "not done" : "done"}`} />
            <div className="item-main">
              <div className="task">{item.task}</div>
              <div className="meta chips">
                <span className={item.owner === "me" ? "chip me" : "chip"}>{ownerLabel(item.owner, myName)}</span>
                <DueChip item={item} today={today} />
                {item.priority !== "medium" && <span className={`chip ${item.priority}`}>{item.priority}</span>}
                {item.project && <span className="chip">{item.project}</span>}
                {item.flags.map((f) => <span key={f} className="chip flag" title={FLAG_TEXT[f]}>{FLAG_SHORT[f]}</span>)}
                {note && <span className="chip" title={note.summary}>from: {note.title}</span>}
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
        <p className="muted">"Friday" or "next week" is worked out from the date of the notes, so old notes still get the right deadlines.</p>
        <div className="actions">
          <button className="primary" onClick={analyse} disabled={busy || !text.trim() || !isValidISO(noteDate)}>
            {busy ? "Reading your notes..." : "Find summary and action items"}
          </button>
        </div>
      </div>

      {error && <div className="notice error">{error}</div>}
      {saved && (
        <div className="notice ok">
          {saved} <button className="link" onClick={goToday}>See today's plan</button>
        </div>
      )}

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
  state, today, noteById, onToggle, onUpdate, onDelete,
}: {
  state: AppState; today: string; noteById: Map<string, Note>;
  onToggle: (i: ActionItem) => void; onUpdate: (id: string, p: Partial<ActionItem>) => void; onDelete: (id: string) => void;
}) {
  const [status, setStatus] = useState<"open" | "done" | "all">("open");
  const [project, setProject] = useState("");
  const [owner, setOwner] = useState("");
  const [groupBy, setGroupBy] = useState<GroupBy>("due");
  const [query, setQuery] = useState("");

  const filtered = sortByImportance(
    state.items.filter(
      (i) =>
        (status === "all" || i.status === status) &&
        (!project || i.project === project) &&
        (!owner || (owner === "__me" ? i.owner === "me" : owner === "__none" ? i.owner === null : i.owner === owner)) &&
        (!query || i.task.toLowerCase().includes(query.toLowerCase())),
    ),
    today,
  );

  const groups: Array<[string, ActionItem[]]> = useMemo(() => {
    if (groupBy === "due") {
      return BUCKET_ORDER.map((b: Bucket) => [BUCKET_LABELS[b], filtered.filter((i) => bucketOf(i, today) === b)] as [string, ActionItem[]]).filter(([, l]) => l.length);
    }
    const keyOf = (i: ActionItem) => (groupBy === "project" ? i.project ?? "No project" : ownerLabel(i.owner, state.myName));
    const map = new Map<string, ActionItem[]>();
    for (const i of filtered) map.set(keyOf(i), [...(map.get(keyOf(i)) ?? []), i]);
    return Array.from(map.entries()).sort(([a], [b]) => a.localeCompare(b));
  }, [filtered, groupBy, today, state.myName]);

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
      {!filtered.length && <p className="empty">No items match.</p>}
      {groups.map(([label, list]) => (
        <div className="panel" key={label}>
          <h2>{label} <span className="muted">({list.length})</span></h2>
          <ItemList items={list} today={today} myName={state.myName} noteById={noteById} onToggle={onToggle} onUpdate={onUpdate} onDelete={onDelete} empty="" />
        </div>
      ))}
    </>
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
  const suggestions = ["What did I promise to do this week?", "What is still waiting on someone else?", "What did we decide about the release?"];

  async function run(question: string) {
    setQ(question);
    setBusy(true);
    setError(null);
    try {
      const notes = state.notes.map((n) => ({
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
      <p className="muted">Answers come only from the notes you've saved, with links to the notes used.</p>
      <form className="actions" onSubmit={(e) => { e.preventDefault(); if (q.trim()) run(q.trim()); }}>
        <label htmlFor="ask" className="sr-only">Question</label>
        <input id="ask" style={{ flex: 1, minWidth: 220 }} value={q} onChange={(e) => setQ(e.target.value)} placeholder="e.g. When is the internet bill due?" maxLength={500} />
        <button className="primary" type="submit" disabled={busy || !q.trim() || !state.notes.length}>{busy ? "Thinking..." : "Ask"}</button>
      </form>
      <div className="actions" style={{ marginTop: 8 }}>
        {suggestions.map((s) => <button key={s} className="link" onClick={() => run(s)} disabled={busy || !state.notes.length}>{s}</button>)}
      </div>
      {!state.notes.length && <p className="empty">Save some notes first.</p>}
      {error && <div className="notice error" style={{ marginTop: 12 }}>{error}</div>}
      {answer && (
        <div style={{ marginTop: 14 }}>
          {answer.warning && <div className="notice warn">{answer.warning}</div>}
          <p className="summary">{answer.answer}</p>
          {answer.noteIds.length > 0 && (
            <p className="muted">Based on: {answer.noteIds.map((id) => noteById.get(id)?.title).filter(Boolean).join(", ")}</p>
          )}
        </div>
      )}
    </div>
  );
}

/* ---------- Export / import ---------- */

function DataFooter({ state, setState }: { state: AppState; setState: (s: AppState) => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<string | null>(null);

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
      <button onClick={exportData} disabled={!state.notes.length}>Export</button>
      <button onClick={() => fileRef.current?.click()}>Import</button>
      <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importData(e.target.files[0])} />
      <button className="danger" disabled={!state.notes.length} onClick={() => window.confirm("Delete all notes and items in this browser?") && setState({ ...EMPTY_STATE, myName: state.myName })}>
        Clear all
      </button>
      {msg && <span>{msg}</span>}
    </footer>
  );
}
