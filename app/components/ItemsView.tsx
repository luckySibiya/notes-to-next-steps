"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ActionItem, Extraction, Note, Priority } from "@/lib/types";
import type { AppState } from "@/lib/store";
import { newId } from "@/lib/store";
import { formatDue, isValidISO } from "@/lib/dates";
import { BUCKET_LABELS, BUCKET_ORDER, bucketOf, ownersOf, planDay, projectsOf, sortByImportance, type Bucket } from "@/lib/organise";
import { ItemList, ownerLabel } from "./shared";

type GroupBy = "due" | "project" | "owner";

export function ItemsView({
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
  // On a phone the five filters filled the screen before any item was visible,
  // so they fold away behind a button that says how many are actually set.
  const [filtersOpen, setFiltersOpen] = useState(false);
  const activeFilters = [status !== "open", Boolean(project), Boolean(owner), Boolean(query.trim())].filter(Boolean).length;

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
  return (
    <>
      <div className="panel">
        <button
          className="filter-toggle"
          aria-expanded={filtersOpen}
          aria-controls="filters"
          onClick={() => setFiltersOpen((v) => !v)}
        >
          Filter{activeFilters ? ` (${activeFilters})` : ""}
        </button>
        <div id="filters" className={`row filters${filtersOpen ? " open" : ""}`} style={{ marginBottom: 0 }}>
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
          <h2>{label} <span className="muted">{list.length}</span></h2>
          <ItemList
            items={list} today={today} myName={state.myName} noteById={noteById}
            onToggle={onToggle} onUpdate={onUpdate} onDelete={onDelete} empty=""
          />
        </div>
      ))}
    </>
  );
}

/** The bar that appears once items are selected. Every action closes select mode. */
