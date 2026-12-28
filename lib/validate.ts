/**
 * The AI is good at reading messy text but it sometimes invents details:
 * an owner who is not in the note, or a due date the note never gave.
 * Everything the AI returns passes through here before it is stored, and
 * anything we cannot confirm from the note itself is removed or flagged.
 */
import { findDate, isValidISO, resolvePhrase } from "./dates";
import { detectRecurrence, type Recurrence } from "./recur";
import type { Flag, Priority } from "./types";

export interface RawItem {
  task?: unknown;
  owner?: unknown;
  dueText?: unknown;
  dueDate?: unknown;
  priority?: unknown;
  evidence?: unknown;
}

export interface CleanItem {
  task: string;
  owner: string | null;
  dueDate: string | null;
  dueText: string | null;
  priority: Priority;
  evidence: string;
  flags: Flag[];
  /** Worked out from the note's own words, not from the model. */
  repeat: Recurrence | null;
}

const FIRST_PERSON = /^(i|me|myself|my|mine|self|yours truly)$/i;
const NO_OWNER = /^(none|null|n\/a|na|unknown|unassigned|tbd|tbc|team|everyone|all|someone|-)?$/i;

export function normaliseSpace(s: string): string {
  return s
    .toLowerCase()
    .replace(/[\u2018\u2019]/g, "'")
    // Quotation marks are dropped rather than kept. A model asked to quote a
    // line often wraps the whole thing in quotes, and keeping them meant
    // `"thabo` never matched `thabo`, so a perfectly good verbatim quote was
    // rejected and the answer was marked unverified.
    .replace(/[\u201c\u201d"]/g, " ")
    .replace(/[^\p{L}\p{N}'/:.-]+/gu, " ")
    .trim();
}

/** True if `quote` appears in `text`, ignoring case, punctuation and spacing. */
export function quoteInText(quote: string, text: string): boolean {
  const q = normaliseSpace(quote);
  if (!q) return false;
  const t = normaliseSpace(text);
  if (t.includes(q)) return true;
  // Models often trim or lightly reword long quotes; accept if most of the words line up in order.
  const words = q.split(" ").filter((w) => w.length > 2);
  if (words.length < 4) return false;
  let hits = 0;
  let from = 0;
  for (const w of words) {
    const at = t.indexOf(w, from);
    if (at >= 0) {
      hits++;
      from = at + w.length;
    }
  }
  return hits / words.length >= 0.8;
}

function nameAppears(name: string, text: string): boolean {
  const t = normaliseSpace(text);
  // Match on any part of the name so "Thabo" in the note confirms "Thabo M."
  return normaliseSpace(name)
    .split(" ")
    .filter((p) => p.length > 1)
    .some((part) => new RegExp(`(^|[^\\p{L}])${part.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^\\p{L}]|$)`, "u").test(t));
}

export function cleanOwner(owner: unknown, noteText: string, myName: string | undefined, flags: Flag[]): string | null {
  if (typeof owner !== "string") return null;
  const o = owner.trim().replace(/^@/, "");
  if (NO_OWNER.test(o)) return null;
  if (FIRST_PERSON.test(o)) return "me";
  if (myName && normaliseSpace(o) === normaliseSpace(myName)) return "me";
  if (!nameAppears(o, noteText)) {
    flags.push("owner-not-in-note");
    return null;
  }
  return o;
}

export function cleanDue(
  dueText: unknown,
  dueDate: unknown,
  noteText: string,
  noteDate: string,
  flags: Flag[],
): { dueDate: string | null; dueText: string | null } {
  const phrase = typeof dueText === "string" && dueText.trim() ? dueText.trim() : null;
  const aiDate = isValidISO(dueDate) ? dueDate : null;

  if (phrase && quoteInText(phrase, noteText)) {
    // The phrase is really in the note, so resolve it ourselves instead of trusting
    // the model's arithmetic (models often get "next Friday" wrong by a week).
    const ours = resolvePhrase(phrase, noteDate);
    if (ours) return { dueDate: ours, dueText: phrase };
    const found = findDate(phrase, noteDate);
    if (found?.ambiguous) {
      flags.push("date-ambiguous");
      return { dueDate: null, dueText: phrase };
    }
    // A real date phrase we cannot parse (e.g. "after the audit"): keep the AI's date, but flag it.
    if (aiDate) {
      flags.push("date-ambiguous");
      return { dueDate: aiDate, dueText: phrase };
    }
    return { dueDate: null, dueText: phrase };
  }

  if (aiDate) {
    // A date with no supporting words in the note is most likely invented.
    flags.push("date-not-in-note");
    return { dueDate: null, dueText: null };
  }
  return { dueDate: null, dueText: null };
}

export function cleanPriority(p: unknown): Priority {
  return p === "high" || p === "low" ? p : "medium";
}

export function cleanItem(raw: RawItem, noteText: string, noteDate: string, myName?: string): CleanItem | null {
  const task = typeof raw.task === "string" ? raw.task.trim().replace(/\s+/g, " ") : "";
  if (task.length < 3) return null;
  const flags: Flag[] = [];
  const evidence = typeof raw.evidence === "string" ? raw.evidence.trim() : "";
  if (!evidence || !quoteInText(evidence, noteText)) flags.push("evidence-not-found");
  const owner = cleanOwner(raw.owner, noteText, myName, flags);
  const { dueDate, dueText } = cleanDue(raw.dueText, raw.dueDate, noteText, noteDate, flags);
  return {
    task: task.charAt(0).toUpperCase() + task.slice(1),
    owner,
    dueDate,
    dueText,
    priority: cleanPriority(raw.priority),
    evidence: evidence.slice(0, 300),
    flags,
    // Derived from the note like the due date is, rather than taken on the model's word.
    repeat: detectRecurrence(evidence || task),
  };
}

export function cleanItems(raw: unknown, noteText: string, noteDate: string, myName?: string): CleanItem[] {
  if (!Array.isArray(raw)) return [];
  const out: CleanItem[] = [];
  const seen = new Set<string>();
  for (const r of raw) {
    if (!r || typeof r !== "object") continue;
    const item = cleanItem(r as RawItem, noteText, noteDate, myName);
    if (!item) continue;
    const key = normaliseSpace(item.task).replace(/[.\s]+$/, "");
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(item);
  }
  return out.slice(0, 30);
}
