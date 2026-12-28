/**
 * Exports items that have a due date as an .ics calendar file, so deadlines
 * land in Google Calendar, Apple Calendar or Outlook alongside everything else.
 *
 * Items become all-day VEVENTs rather than VTODOs. VTODO is the semantically
 * correct type, but Google Calendar ignores it on import, and a deadline that
 * does not appear is worse than one modelled slightly loosely. A repeating item
 * exports as a single event with an RRULE instead of one event per occurrence.
 */
import { addDays } from "./dates";
import type { Recurrence } from "./recur";
import type { ActionItem } from "./types";

const FREQ: Record<Recurrence["unit"], string> = { day: "DAILY", week: "WEEKLY", month: "MONTHLY", year: "YEARLY" };

/** RFC 5545 §3.3.11: backslash, semicolon and comma are escaped; newlines become \n. */
export function escapeText(s: string): string {
  return s
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/**
 * RFC 5545 §3.1: no line may exceed 75 octets. Continuations begin with one
 * space. Folding counts UTF-8 bytes, not characters, and never splits one
 * character across a fold.
 */
export function foldLine(line: string): string {
  const enc = new TextEncoder();
  if (enc.encode(line).length <= 75) return line;
  const out: string[] = [];
  let current = "";
  let bytes = 0;
  // Continuation lines carry a leading space, so they can hold 74 octets of content.
  let limit = 75;
  for (const char of line) {
    const size = enc.encode(char).length;
    if (bytes + size > limit) {
      out.push(current);
      current = "";
      bytes = 0;
      limit = 74;
    }
    current += char;
    bytes += size;
  }
  if (current) out.push(current);
  return out.join("\r\n ");
}

function rrule(r: Recurrence): string {
  const parts = [`FREQ=${FREQ[r.unit]}`];
  if (r.every > 1) parts.push(`INTERVAL=${r.every}`);
  if (r.until) parts.push(`UNTIL=${r.until.replace(/-/g, "")}`);
  return `RRULE:${parts.join(";")}`;
}

function describeItem(item: ActionItem, noteTitle?: string): string {
  const bits: string[] = [];
  bits.push(`Owner: ${item.owner === "me" ? "me" : item.owner ?? "nobody yet"}`);
  bits.push(`Priority: ${item.priority}`);
  if (item.dueText) bits.push(`From the note: "${item.dueText}"`);
  if (item.evidence) bits.push(`"${item.evidence}"`);
  if (noteTitle) bits.push(`Note: ${noteTitle}`);
  if (item.flags.length) bits.push(`Unconfirmed: ${item.flags.join(", ")}`);
  return bits.join("\n");
}

export interface IcsOptions {
  /** Used to build stable UIDs so re-importing updates events rather than duplicating them. */
  domain?: string;
  /** DTSTAMP for every event. Passed in so output is deterministic and testable. */
  stamp?: string;
  noteTitles?: Map<string, string>;
}

/**
 * Returns an .ics document, or null when nothing has a due date — there is no
 * point handing someone an empty calendar file.
 */
export function buildICS(items: ActionItem[], opts: IcsOptions = {}): string | null {
  const dated = items.filter((i) => i.dueDate);
  if (!dated.length) return null;

  const domain = opts.domain ?? "notes-to-next-steps.local";
  const stamp = opts.stamp ?? "19700101T000000Z";

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Notes to Next Steps//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "X-WR-CALNAME:Notes to Next Steps",
  ];

  for (const item of dated) {
    const due = item.dueDate as string;
    const start = due.replace(/-/g, "");
    // DTEND is exclusive for all-day events, so a one-day event ends the next day.
    const end = addDays(due, 1).replace(/-/g, "");
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${item.id}@${domain}`);
    lines.push(`DTSTAMP:${stamp}`);
    lines.push(`DTSTART;VALUE=DATE:${start}`);
    lines.push(`DTEND;VALUE=DATE:${end}`);
    lines.push(`SUMMARY:${escapeText(item.task)}`);
    lines.push(`DESCRIPTION:${escapeText(describeItem(item, opts.noteTitles?.get(item.noteId)))}`);
    if (item.project) lines.push(`CATEGORIES:${escapeText(item.project)}`);
    lines.push(`STATUS:${item.status === "done" ? "CANCELLED" : "CONFIRMED"}`);
    if (item.repeat) lines.push(rrule(item.repeat));
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return lines.map(foldLine).join("\r\n") + "\r\n";
}
