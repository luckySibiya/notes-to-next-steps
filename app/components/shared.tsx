"use client";

/** Pieces shared by more than one view: flag wording, the owner label, the due
 *  chip and the item list itself. */
import { useState } from "react";
import type { ActionItem, Flag, Note, Priority } from "@/lib/types";
import { bucketOf } from "@/lib/organise";
import { describeRecurrence } from "@/lib/recur";
import { formatDue, isValidISO } from "@/lib/dates";

export const FLAG_TEXT: Record<Flag, string> = {
  "owner-not-in-note": "AI named an owner who isn't in the note, so it was removed",
  "date-not-in-note": "AI gave a date the note doesn't mention, so it was removed",
  "evidence-not-found": "Couldn't find this in the note; check it",
  "date-ambiguous": "The deadline is vague; set a date if you know it",
};

export const FLAG_SHORT: Record<Flag, string> = {
  "owner-not-in-note": "owner removed",
  "date-not-in-note": "date removed",
  "evidence-not-found": "check wording",
  "date-ambiguous": "vague date",
};

export function todayLocal(): string {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
}

export function ownerLabel(owner: string | null, myName: string): string {
  if (owner === "me") return myName ? `${myName} (me)` : "Me";
  return owner ?? "No owner";
}

export function DueChip({ item, today }: { item: ActionItem; today: string }) {
  const b = bucketOf(item, today);
  const cls = item.status === "done" ? "chip" : b === "overdue" ? "chip late" : b === "today" || b === "tomorrow" ? "chip soon" : "chip";
  return <span className={cls} title={item.dueText ? `From the note: "${item.dueText}"` : undefined}>{formatDue(item.dueDate, today)}</span>;
}

/** Selection state, passed down only when the list is in select mode. */

export interface Selection {
  selected: Set<string>;
  onToggleSelect: (id: string) => void;
}

export function ItemList({
  items, today, myName, noteById, onToggle, onUpdate, onDelete, editable, empty,
}: {
  items: ActionItem[]; today: string; myName: string; noteById: Map<string, Note>;
  onToggle: (i: ActionItem) => void; onUpdate: (id: string, p: Partial<ActionItem>) => void; onDelete?: (id: string) => void;
  editable?: boolean; empty: string;
}) {
  // Which row has its controls open. One at a time, so the list stays calm.
  const [openId, setOpenId] = useState<string | null>(null);
  if (!items.length) return empty ? <p className="empty">{empty}</p> : null;
  return (
    <ul className="items">
      {items.map((item) => {
        const note = noteById.get(item.noteId);
        return (
          <li key={item.id} className={item.status}>
              <input type="checkbox" checked={item.status === "done"} onChange={() => onToggle(item)} aria-label={`Mark "${item.task}" ${item.status === "done" ? "not done" : "done"}`} />
            <div className="item-main">
              <button
                className="task task-button"
                aria-expanded={openId === item.id}
                onClick={() => setOpenId(openId === item.id ? null : item.id)}
                title="Change owner, date or priority"
              >
                {item.task}
              </button>
              <div className="meta chips">
                <span className={item.owner === "me" ? "chip me" : "chip"}>{ownerLabel(item.owner, myName)}</span>
                <DueChip item={item} today={today} />
                {item.priority !== "medium" && <span className={`chip ${item.priority}`}>{item.priority === "high" ? "High" : "Low"}</span>}
                {item.project && <span className="chip">{item.project}</span>}
                {item.flags.map((f) => <span key={f} className="chip flag" title={FLAG_TEXT[f]}>{FLAG_SHORT[f]}</span>)}
                {note && <span className="chip" title={note.summary}>from: {note.title}</span>}
                {item.repeat && <span className="chip repeat" title="This comes round again; ticking it off opens the next one">↻ {describeRecurrence(item.repeat)}</span>}
                {item.alsoIn?.length ? <span className="chip" title="The same task came up in other notes, so it was merged">+{item.alsoIn.length} more note{item.alsoIn.length > 1 ? "s" : ""}</span> : null}
              </div>
              {openId === item.id && (
                <div className="row-edit">
                  <label className="sr-only" htmlFor={`p-${item.id}`}>Priority</label>
                  <select id={`p-${item.id}`} value={item.priority} onChange={(e) => onUpdate(item.id, { priority: e.target.value as Priority })}>
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                  <label className="sr-only" htmlFor={`o-${item.id}`}>Owner</label>
                  <input id={`o-${item.id}`} placeholder="Owner" defaultValue={item.owner === "me" ? "me" : item.owner ?? ""}
                    onBlur={(e) => onUpdate(item.id, { owner: e.target.value.trim() || null })} />
                  <label className="sr-only" htmlFor={`d-${item.id}`}>Due date</label>
                  <input id={`d-${item.id}`} type="date" defaultValue={item.dueDate ?? ""}
                    onChange={(e) => onUpdate(item.id, { dueDate: isValidISO(e.target.value) ? e.target.value : null })} />
                  {onDelete && <button className="link danger" onClick={() => onDelete(item.id)}>Delete</button>}
                </div>
              )}
              {editable && (
                <div className="review-edit">
                  <input aria-label="Owner" placeholder="Owner" defaultValue={item.owner === "me" ? "me" : item.owner ?? ""}
                    onBlur={(e) => onUpdate(item.id, { owner: e.target.value.trim() || null, flags: item.flags.filter((f) => f !== "owner-not-in-note") })} />
                  <input aria-label="Due date" type="date" defaultValue={item.dueDate ?? ""}
                    onChange={(e) => onUpdate(item.id, { dueDate: isValidISO(e.target.value) ? e.target.value : null, flags: item.flags.filter((f) => f !== "date-ambiguous" && f !== "date-not-in-note") })} />
                </div>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

/* ---------- Add notes ---------- */
