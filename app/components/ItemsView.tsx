"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ActionItem, Extraction, Note, Priority } from "@/lib/types";
import type { AppState } from "@/lib/store";
import { newId } from "@/lib/store";
import { formatDue, isValidISO } from "@/lib/dates";
import { BUCKET_LABELS, BUCKET_ORDER, bucketOf, ownersOf, planDay, projectsOf, sortByImportance, type Bucket } from "@/lib/organise";
import { FLAG_TEXT, FLAG_SHORT, ItemList, ownerLabel, todayLocal, type Selection } from "./shared";

type GroupBy = "due" | "project" | "owner";

export function ItemsView({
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
        <span className="muted keyboard-only">Press ? for shortcuts</span>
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

export function BulkBar({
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
