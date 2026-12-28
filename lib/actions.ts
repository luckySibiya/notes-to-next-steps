/**
 * Every change that can alter or destroy saved data, as pure functions.
 *
 * These used to live inside the page component, which meant the operations
 * that can lose someone's notes — deleting a note and its items, clearing
 * everything, merging on save — were the only part of the app with no tests,
 * because reaching them needed a rendered React tree.
 *
 * Taking `AppState` in and returning a new one makes them ordinary functions
 * to test, and keeps every destructive path in one file rather than scattered
 * through a component.
 */
import { completeItem, mergeItems } from "./organise";
import type { AppState } from "./store";
import type { ActionItem, Note } from "./types";

/** A change, plus what to call it if the user wants it back. */
export interface Change {
  state: AppState;
  /** Describes what happened, for the undo toast. null means not worth an undo step. */
  undoLabel: string | null;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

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

export function removeItem(state: AppState, id: string): Change {
  if (!state.items.some((i) => i.id === id)) return { state, undoLabel: null };
  return {
    state: {
      ...state,
      items: state.items.filter((i) => i.id !== id),
    },
    undoLabel: "Deleted an item",
  };
}

/** Deletes a note and everything that came from it, in one undoable step. */
export function removeNote(state: AppState, id: string): Change {
  if (!state.notes.some((n) => n.id === id)) return { state, undoLabel: null };
  const doomed = state.items.filter((i) => i.noteId === id);
  return {
    state: {
      ...state,
      notes: state.notes.filter((n) => n.id !== id),
      items: state.items.filter((i) => i.noteId !== id),
    },
    undoLabel: `Deleted a note and ${plural(doomed.length, "item")}`,
  };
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
export function clearAll(state: AppState): Change {
  return {
    state: { ...state, notes: [], items: [], vectors: {} },
    undoLabel: `Deleted ${plural(state.notes.length, "note")} and ${plural(state.items.length, "item")}`,
  };
}
