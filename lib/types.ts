import type { Recurrence } from "./recur";

export type Priority = "high" | "medium" | "low";
export type Status = "open" | "done";

/** Where an action item's details came from, and anything we could not confirm. */
export type Flag =
  | "owner-not-in-note" // the AI named an owner who never appears in the note
  | "date-not-in-note" // the AI gave a due date but the note has no matching date phrase
  | "evidence-not-found" // the AI's supporting quote is not in the note
  | "date-ambiguous"; // the note mentions a date we could not pin to a day

export interface ActionItem {
  id: string;
  noteId: string;
  task: string;
  /** null when the note gives no owner. "me" means the note-taker. */
  owner: string | null;
  /** ISO date (YYYY-MM-DD) or null when the note gives no date. */
  dueDate: string | null;
  /** The exact words in the note that set the due date, e.g. "by Friday". */
  dueText: string | null;
  priority: Priority;
  status: Status;
  project: string | null;
  /** A short quote from the note that supports this item. */
  evidence: string;
  flags: Flag[];
  createdAt: string;
  /** Stamped by the database when sync is on; absent for purely local rows. */
  updatedAt?: string;
  completedAt?: string;
  /** Other notes that raised the same task (set when duplicates are merged). */
  alsoIn?: string[];
  /** Set when this is an obligation that comes round again, e.g. a monthly contribution. */
  repeat?: Recurrence | null;
  /** The item this one rolled forward from, so a repeat keeps its history. */
  repeatOf?: string;
}

export interface Note {
  id: string;
  title: string;
  text: string;
  project: string | null;
  /** The day the note was written. Relative dates ("Friday") are resolved against it. */
  noteDate: string;
  summary: string;
  source: "gemini" | "rules";
  createdAt: string;
  /** Stamped by the database when sync is on; absent for purely local rows. */
  updatedAt?: string;
}

/** What the extractor returns for one note, before it is stored. */
export interface Extraction {
  summary: string;
  project: string | null;
  items: Array<Omit<ActionItem, "id" | "noteId" | "status" | "createdAt" | "project">>;
  source: "gemini" | "rules";
  /** Set when Gemini was tried and failed, so the UI can say why it fell back. */
  warning?: string;
}

export interface ExtractRequest {
  text: string;
  noteDate: string;
  myName?: string;
}
