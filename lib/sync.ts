/**
 * Reconciling the browser's copy with the cloud copy.
 *
 * The rules, deliberately boring:
 *   - Every note and item carries `updatedAt`. On a clash the later one wins.
 *   - A delete is a tombstone with its own timestamp, not a missing row.
 *     Without that, "this row is gone" and "this device has not seen that row
 *     yet" look identical, and every sync resurrects deleted items.
 *   - `updatedAt` is stamped by the database, not the device, so a laptop with
 *     a wrong clock cannot win a conflict it should have lost.
 *
 * The merge is a pure function so the awkward cases can be tested without a
 * network or a database.
 */
import type { AppState, Tombstone } from "./store";
import type { ActionItem, Note } from "./types";

export interface Syncable {
  id: string;
  updatedAt?: string;
  createdAt: string;
}

/** Treats a missing updatedAt as the creation time, for rows saved before sync existed. */
export function stampOf(row: Syncable): string {
  return row.updatedAt ?? row.createdAt;
}

/**
 * Merges one collection. Later timestamp wins; a tombstone at or after a row's
 * timestamp removes it. Ties go to the remote copy, so two devices that have
 * both "changed" a row to the same instant converge rather than ping-pong.
 */
export function mergeCollection<T extends Syncable>(
  local: T[],
  remote: T[],
  tombstones: Record<string, Tombstone>,
): T[] {
  const byId = new Map<string, T>();
  for (const row of local) byId.set(row.id, row);
  for (const row of remote) {
    const mine = byId.get(row.id);
    if (!mine || stampOf(row) >= stampOf(mine)) byId.set(row.id, row);
  }
  const out: T[] = [];
  for (const row of byId.values()) {
    const grave = tombstones[row.id];
    // A row edited after it was deleted elsewhere is a genuine revival, and the
    // later edit wins — the same rule as any other conflict.
    if (grave && grave.at >= stampOf(row)) continue;
    out.push(row);
  }
  return out;
}

/** Keeps the later of two tombstone sets, so a delete is never forgotten. */
export function mergeTombstones(a: Record<string, Tombstone>, b: Record<string, Tombstone>): Record<string, Tombstone> {
  const out: Record<string, Tombstone> = { ...a };
  for (const [id, t] of Object.entries(b)) {
    if (!out[id] || t.at > out[id].at) out[id] = t;
  }
  return out;
}

export interface RemoteState {
  notes: Note[];
  items: ActionItem[];
  tombstones: Record<string, Tombstone>;
  myName?: string;
  myNameUpdatedAt?: string;
}

/**
 * The whole reconciliation. Returns the state both sides should end up at.
 * Items whose note has gone are dropped, so a deleted note cannot leave
 * orphans behind that the database's foreign key would reject anyway.
 */
export function mergeState(local: AppState, remote: RemoteState): AppState {
  const tombstones = mergeTombstones(local.tombstones ?? {}, remote.tombstones);
  const notes = mergeCollection(local.notes, remote.notes, tombstones);
  const noteIds = new Set(notes.map((n) => n.id));
  const items = mergeCollection(local.items, remote.items, tombstones).filter((i) => noteIds.has(i.noteId));

  // The name is a single field with no history, so the newer side simply wins.
  const localNameAt = local.myNameUpdatedAt ?? "";
  const remoteNameAt = remote.myNameUpdatedAt ?? "";
  const myName = remoteNameAt > localNameAt ? remote.myName ?? local.myName : local.myName;

  // Vectors are a cache, not data: keep the local ones for notes that survived
  // and let anything missing be recomputed rather than synced.
  const vectors = Object.fromEntries(Object.entries(local.vectors ?? {}).filter(([id]) => noteIds.has(id)));

  return {
    myName,
    myNameUpdatedAt: remoteNameAt > localNameAt ? remoteNameAt : local.myNameUpdatedAt,
    notes: notes.sort((a, b) => b.noteDate.localeCompare(a.noteDate) || b.createdAt.localeCompare(a.createdAt)),
    items,
    vectors,
    tombstones,
  };
}

/* ---------------------------------------------------------------- mapping */

/** Row shapes as they sit in Postgres (snake_case, dates as ISO strings). */
export interface NoteRow {
  id: string;
  user_id: string;
  title: string;
  body: string;
  project: string | null;
  note_date: string;
  summary: string;
  source: "gemini" | "rules";
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface ItemRow {
  id: string;
  user_id: string;
  note_id: string;
  task: string;
  owner: string | null;
  due_date: string | null;
  due_text: string | null;
  priority: ActionItem["priority"];
  status: ActionItem["status"];
  project: string | null;
  evidence: string;
  flags: ActionItem["flags"];
  repeat: ActionItem["repeat"];
  also_in: string[];
  repeat_of: string | null;
  created_at: string;
  completed_at: string | null;
  updated_at: string;
  deleted_at: string | null;
}

export function noteToRow(n: Note, userId: string): Omit<NoteRow, "updated_at" | "deleted_at"> {
  return {
    id: n.id,
    user_id: userId,
    title: n.title,
    body: n.text,
    project: n.project,
    note_date: n.noteDate,
    summary: n.summary,
    source: n.source,
    created_at: n.createdAt,
  };
}

export function rowToNote(r: NoteRow): Note {
  return {
    id: r.id,
    title: r.title,
    text: r.body,
    project: r.project,
    noteDate: r.note_date,
    summary: r.summary,
    source: r.source,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function itemToRow(i: ActionItem, userId: string): Omit<ItemRow, "updated_at" | "deleted_at"> {
  return {
    id: i.id,
    user_id: userId,
    note_id: i.noteId,
    task: i.task,
    owner: i.owner,
    due_date: i.dueDate,
    due_text: i.dueText,
    priority: i.priority,
    status: i.status,
    project: i.project,
    evidence: i.evidence,
    flags: i.flags,
    repeat: i.repeat ?? null,
    also_in: i.alsoIn ?? [],
    repeat_of: i.repeatOf ?? null,
    created_at: i.createdAt,
    completed_at: i.completedAt ?? null,
  };
}

export function rowToItem(r: ItemRow): ActionItem {
  return {
    id: r.id,
    noteId: r.note_id,
    task: r.task,
    owner: r.owner,
    dueDate: r.due_date,
    dueText: r.due_text,
    priority: r.priority,
    status: r.status,
    project: r.project,
    evidence: r.evidence,
    flags: Array.isArray(r.flags) ? r.flags : [],
    repeat: r.repeat ?? null,
    alsoIn: Array.isArray(r.also_in) && r.also_in.length ? r.also_in : undefined,
    repeatOf: r.repeat_of ?? undefined,
    createdAt: r.created_at,
    completedAt: r.completed_at ?? undefined,
    updatedAt: r.updated_at,
  };
}
