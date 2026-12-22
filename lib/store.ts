/**
 * Saves notes and items in the browser (localStorage). This keeps the app free
 * to host and private by default: nothing is stored on a server. The trade-off
 * is that data lives in one browser, so Export/Import is provided as a backup.
 */
import type { ActionItem, Note } from "./types";

const KEY = "notes-to-next-steps:v1";

export interface AppState {
  myName: string;
  notes: Note[];
  items: ActionItem[];
}

export const EMPTY_STATE: AppState = { myName: "", notes: [], items: [] };

export function loadState(): AppState {
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return EMPTY_STATE;
    return parseState(JSON.parse(raw));
  } catch {
    return EMPTY_STATE;
  }
}

export function saveState(state: AppState): boolean {
  try {
    window.localStorage.setItem(KEY, JSON.stringify(state));
    return true;
  } catch {
    return false; // storage full or blocked (e.g. some private browsing modes)
  }
}

/** Accepts saved or imported data and drops anything malformed. */
export function parseState(data: unknown): AppState {
  if (!data || typeof data !== "object") return EMPTY_STATE;
  const d = data as Partial<AppState>;
  const notes = Array.isArray(d.notes) ? d.notes.filter((n) => n && typeof n.id === "string" && typeof n.text === "string") : [];
  const noteIds = new Set(notes.map((n) => n.id));
  const items = Array.isArray(d.items)
    ? d.items.filter((i) => i && typeof i.id === "string" && typeof i.task === "string" && noteIds.has(i.noteId)).map((i) => ({ ...i, flags: Array.isArray(i.flags) ? i.flags : [] }))
    : [];
  return { myName: typeof d.myName === "string" ? d.myName : "", notes, items };
}

export function newId(prefix: string): string {
  const rand = typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${Date.now().toString(36)}${rand}`;
}
