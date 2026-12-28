"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import type { ActionItem, Extraction, Note, Priority } from "@/lib/types";
import type { AppState } from "@/lib/store";
import { newId } from "@/lib/store";
import { formatDue, isValidISO } from "@/lib/dates";
import { BUCKET_LABELS, BUCKET_ORDER, bucketOf, ownersOf, planDay, projectsOf, sortByImportance, type Bucket } from "@/lib/organise";
import { FLAG_TEXT, FLAG_SHORT, ItemList, ownerLabel, todayLocal, type Selection } from "./shared";

export function TodayView({
  state, today, noteById, onToggle, onUpdate, goAdd, goNotes,
}: {
  state: AppState; today: string; noteById: Map<string, Note>;
  onToggle: (i: ActionItem) => void; onUpdate: (id: string, p: Partial<ActionItem>) => void; goAdd: () => void; goNotes: () => void;
}) {
  const plan = planDay(state.items, today);
  const open = state.items.filter((i) => i.status === "open");
  const overdue = open.filter((i) => bucketOf(i, today) === "overdue").length;
  const dueToday = open.filter((i) => bucketOf(i, today) === "today").length;
  const doneThisWeek = state.items.filter((i) => i.status === "done" && i.completedAt && Date.now() - Date.parse(i.completedAt) < 7 * 86_400_000).length;

  if (!state.items.length) {
    // Two different situations, and telling someone to "add your first notes"
    // when they have just added one reads as though it was lost.
    const noteCount = state.notes.length;
    return (
      <div className="panel">
        <h2>{noteCount ? "No action items yet" : "Nothing here yet"}</h2>
        <p className="empty">
          {noteCount
            ? `Your ${noteCount === 1 ? "note is" : `${noteCount} notes are`} saved — ${noteCount === 1 ? "it" : "they"} just didn't contain anything to do. Today's plan fills up as soon as a note has a task in it.`
            : "Add your first notes and your plan for the day will appear here."}
        </p>
        <div className="actions">
          <button className="primary" onClick={goAdd}>Add notes</button>
          {noteCount > 0 && <button className="link" onClick={goNotes}>See saved notes</button>}
        </div>
      </div>
    );
  }

  return (
    <>
      <div className="stats">
        <div className="stat"><b>{open.length}</b><span>open items</span></div>
        <div className="stat"><b style={{ color: overdue ? "var(--danger)" : undefined }}>{overdue}</b><span>overdue</span></div>
        <div className="stat"><b>{dueToday}</b><span>due today</span></div>
        <div className="stat"><b>{doneThisWeek}</b><span>done in the last 7 days</span></div>
      </div>

      <div className="panel">
        <h2>Focus today</h2>
        <p className="muted">Your most important open items: yours or unassigned, ranked by priority and how soon they're due.</p>
        <ItemList items={plan.focus} today={today} myName={state.myName} noteById={noteById} onToggle={onToggle} onUpdate={onUpdate} empty="Nothing urgent for you. Nice." />
      </div>

      <div className="panel">
        <h2>Waiting on others</h2>
        <p className="muted">Other people's items due by tomorrow or already late; worth a nudge.</p>
        <ItemList items={plan.waitingOnOthers} today={today} myName={state.myName} noteById={noteById} onToggle={onToggle} onUpdate={onUpdate} empty="No one owes you anything urgent." />
      </div>

      {plan.needsDetails.length > 0 && (
        <div className="panel">
          <h2>Needs details</h2>
          <p className="muted">Items with no owner, or where the AI's answer couldn't be confirmed from the note. Fill in the gaps.</p>
          <ItemList items={plan.needsDetails} today={today} myName={state.myName} noteById={noteById} onToggle={onToggle} onUpdate={onUpdate} editable empty="" />
        </div>
      )}
    </>
  );
}

/* ---------- Item list ---------- */
