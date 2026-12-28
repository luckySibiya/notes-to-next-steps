/**
 * Every change that can alter or destroy saved data, as pure functions.
 *
 * These used to live inside the page component, which meant the operations
 * that can lose someone's notes — deleting a note and its items, deleting a
 * selection, merging on save — were the only part of the app with no tests,
 * because reaching them needed a rendered React tree.
 *
 * Taking `AppState` in and returning a new one makes them ordinary functions
 * to test, and keeps deletion bookkeeping (tombstones, so a delete can be told
 * to other devices) in one place rather than repeated at each call site.
 */
import { completeItem, mergeItems } from "./organise";
import type { AppState, Tombstone } from "./store";
import type { ActionItem, Note } from "./types";

/** A change, plus what to call it if the user wants it back. */
export interface Change {
  state: AppState;
  /** Describes what happened, for the undo toast. null means not worth an undo step. */
  undoLabel: string | null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function withGraves(state: AppState, graves: Record<string, Tombstone>): Record<string, Tombstone> {
  return { ...(state.tombstones ?? {}), ...graves };
}

export function updateItem(state: AppState, id: string, patch: Partial<ActionItem>): AppState {
  return { ...state, items: state.items.map((i) => (i.id === id ? { ...i, ...patch } : i)) };
}

/**
 * Ticks an item off, rolling a repeating one forward to its next occurrence.
 * Only the rolling-forward case earns an undo step: a plain tick is undone by
 * ticking again, but un-ticking would not remove an occurrence it created.
 */
export function toggleItem(state: AppState, id: string, todayISO: string, nowISO: string, makeId: () => string): Change {
  const item = state.items.find((i) => i.id === id);
  if (!item) return { state, undoLabel: null };
  const { items, spawned } = completeItem(state.items, id, todayISO, nowISO, makeId);
  return { state: { ...state, items }, undoLabel: spawned ? `Completed "${item.task}"` : null };
}

export function removeItem(state: AppState, id: string, at: string): Change {
  if (!state.items.some((i) => i.id === id)) return { state, undoLabel: null };
  return {
    state: {
      ...state,
      items: state.items.filter((i) => i.id !== id),
      tombstones: withGraves(state, { [id]: { kind: "item", at } }),
    },
    undoLabel: "Deleted an item",
  };
}

/** Deletes a note and everything that came from it, in one undoable step. */
export function removeNote(state: AppState, id: string, at: string): Change {
  if (!state.notes.some((n) => n.id === id)) return { state, undoLabel: null };
  const doomed = state.items.filter((i) => i.noteId === id);
  const graves: Record<string, Tombstone> = { [id]: { kind: "note", at } };
  for (const i of doomed) graves[i.id] = { kind: "item", at };
  return {
    state: {
      ...state,
      notes: state.notes.filter((n) => n.id !== id),
      items: state.items.filter((i) => i.noteId !== id),
      tombstones: withGraves(state, graves),
    },
    undoLabel: `Deleted a note and ${plural(doomed.length, "item")}`,
  };
}

export function bulkPatch(state: AppState, ids: Set<string>, patch: Partial<ActionItem>, label: string): Change {
  if (!ids.size) return { state, undoLabel: null };
  return { state: { ...state, items: state.items.map((i) => (ids.has(i.id) ? { ...i, ...patch } : i)) }, undoLabel: label };
}

export function bulkRemove(state: AppState, ids: Set<string>, at: string): Change {
  if (!ids.size) return { state, undoLabel: null };
  const graves: Record<string, Tombstone> = {};
  for (const id of ids) graves[id] = { kind: "item", at };
  return {
    state: { ...state, items: state.items.filter((i) => !ids.has(i.id)), tombstones: withGraves(state, graves) },
    undoLabel: `Deleted ${plural(ids.size, "item")}`,
  };
}

export function bulkComplete(state: AppState, ids: Set<string>, todayISO: string, nowISO: string, makeId: () => string): Change {
  if (!ids.size) return { state, undoLabel: null };
  let items = state.items;
  for (const id of ids) {
    if (items.find((i) => i.id === id)?.status === "done") continue;
    items = completeItem(items, id, todayISO, nowISO, makeId).items;
  }
  return { state: { ...state, items }, undoLabel: `Completed ${plural(ids.size, "item")}` };
}

/**
 * Saves a note and its items, merging any that repeat a task from an earlier
 * note. The merge is worked out here rather than inside a React state updater:
 * doing it there is what made the "n tasks merged" count always read zero.
 */
export function saveNote(state: AppState, note: Note, items: ActionItem[]): { state: AppState; merged: number } {
  const { items: mergedItems, merged } = mergeItems(state.items, items);
  return { state: { ...state, notes: [note, ...state.notes], items: mergedItems }, merged };
}

/** Clears everything except the name, which is a preference rather than data. */
export function clearAll(state: AppState, at: string): Change {
  const graves: Record<string, Tombstone> = {};
  for (const n of state.notes) graves[n.id] = { kind: "note", at };
  for (const i of state.items) graves[i.id] = { kind: "item", at };
  return {
    state: { ...state, notes: [], items: [], vectors: {}, tombstones: withGraves(state, graves) },
    undoLabel: `Deleted ${plural(state.notes.length, "note")} and ${plural(state.items.length, "item")}`,
  };
}
