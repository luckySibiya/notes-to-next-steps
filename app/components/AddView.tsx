"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ActionItem, Extraction, Note, Priority } from "@/lib/types";
import type { AppState } from "@/lib/store";
import { newId } from "@/lib/store";
import { formatDue, isValidISO } from "@/lib/dates";
import { BUCKET_LABELS, BUCKET_ORDER, bucketOf, ownersOf, planDay, projectsOf, sortByImportance, type Bucket } from "@/lib/organise";
import { FLAG_TEXT, FLAG_SHORT, ItemList, ownerLabel, todayLocal, type Selection } from "./shared";
import type { SampleNote } from "@/lib/frontmatter";
import { useSpeech } from "../useSpeech";
import { projectsOf as _p } from "@/lib/organise";

interface Draft {
  key: string;
  include: boolean;
  task: string;
  owner: string;
  dueDate: string;
  priority: Priority;
  item: Extraction["items"][number];
}

export function AddView({ state, today, onSave, goToday, autoSample, onSampleUsed }: {
  state: AppState; today: string; onSave: (n: Note, i: ActionItem[]) => number; goToday: () => void;
  /** Set when the first-run panel asked for a sample to be loaded and run. */
  autoSample?: boolean;
  onSampleUsed?: () => void;
}) {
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
  const busyRef = useRef<HTMLDivElement>(null);

  // Dictation appends to whatever is already in the box, so you can talk, stop,
  // fix a word by hand, and carry on.
  const speech = useSpeech((chunk) => {
    if (!chunk) return;
    setText((t) => (t ? `${t.replace(/\s+$/, "")} ${chunk}` : chunk));
  });

  useEffect(() => {
    fetch("/api/samples").then((r) => r.json()).then((s) => Array.isArray(s) && setSamples(s)).catch(() => {});
  }, []);

  // "Try it with a sample note" from the first-run panel: load the first sample
  // and read it straight away, so a new visitor sees a real result rather than
  // a filled-in form they still have to act on. Only ever runs once.
  const sampleRan = useRef(false);
  useEffect(() => {
    if (!autoSample || sampleRan.current || !samples.length) return;
    sampleRan.current = true;
    loadSample(samples[0]);
    pendingRun.current = true;
    onSampleUsed?.();
  }, [autoSample, samples, onSampleUsed]);

  // loadSample only fills the form; the text it set is not readable until the
  // next render, so the run waits for it rather than firing on stale state.
  const pendingRun = useRef(false);
  useEffect(() => {
    if (!pendingRun.current || !text.trim() || busy) return;
    pendingRun.current = false;
    void analyse();
  }, [text, busy]);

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
    // The form is taller than a phone screen, so without this the loading panel
    // and then the result appear below the fold and the tap looks ignored.
    setTimeout(() => busyRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60);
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

      {busy && (
        <div className="panel" aria-live="polite" ref={busyRef}>
          <h2>Reading your notes…</h2>
          <ul className="skeleton" aria-hidden="true">
            <li /><li /><li />
          </ul>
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
