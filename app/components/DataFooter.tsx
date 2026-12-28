"use client";

import { useRef, useState } from "react";
import type { AppState } from "@/lib/store";
import { EMPTY_STATE, parseState } from "@/lib/store";
import { buildICS } from "@/lib/ics";
import { todayLocal } from "./shared";

export function DataFooter({ state, setState, onReplayTour }: { state: AppState; setState: (s: AppState) => void; onReplayTour: () => void }) {
  const fileRef = useRef<HTMLInputElement>(null);
  // Whole days since the last backup; Infinity when there has never been one.
  const daysAgo = state.lastExportedAt
    ? Math.floor((Date.now() - Date.parse(state.lastExportedAt)) / 86_400_000)
    : Infinity;
  // How long the oldest note has existed. Without this the warning fires the
  // moment a first note is saved, which tells someone their brand new note is
  // already at risk and reads as nagging rather than useful.
  const oldestNoteAgeDays = state.notes.length
    ? Math.floor((Date.now() - Math.min(...state.notes.map((n) => Date.parse(n.createdAt) || Date.now()))) / 86_400_000)
    : 0;
  const unbackedFor = Math.min(daysAgo, oldestNoteAgeDays);
  const staleBackup = state.notes.length > 0 && unbackedFor >= 7;
  const [msg, setMsg] = useState<string | null>(null);

  /** Hands the browser a file. Shared by the JSON backup and the calendar export. */
  function download(blob: Blob, filename: string) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportCalendar() {
    const ics = buildICS(state.items, {
      stamp: new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, ""),
      noteTitles: new Map(state.notes.map((n) => [n.id, n.title])),
    });
    if (!ics) {
      setMsg("Nothing to export: no item has a due date yet.");
      return;
    }
    download(new Blob([ics], { type: "text/calendar;charset=utf-8" }), `notes-to-next-steps-${todayLocal()}.ics`);
  }

  function exportData() {
    const at = new Date().toISOString();
    download(new Blob([JSON.stringify({ ...state, lastExportedAt: at }, null, 2)], { type: "application/json" }), `notes-to-next-steps-${todayLocal()}.json`);
    // Remembered so the footer can say how long ago, and nag when it has been
    // a while. Clearing browser data is the realistic way these notes die.
    setState({ ...state, lastExportedAt: at });
  }

  async function importData(file: File) {
    try {
      const parsed = parseState(JSON.parse(await file.text()));
      if (!parsed.notes.length) throw new Error("No notes found in that file.");
      if (!window.confirm(`Replace your current data with ${parsed.notes.length} notes and ${parsed.items.length} items from this file?`)) return;
      setState(parsed);
      setMsg("Imported.");
    } catch (e) {
      setMsg(`Couldn't import: ${(e as Error).message}`);
    }
  }

  return (
    <>
      {staleBackup && (
        <div className="notice warn backup-nag">
          <span>
            {state.lastExportedAt
              ? `Last backup was ${daysAgo} days ago. These notes live only in this browser — clearing its data deletes them.`
              : `You haven't backed up in the ${unbackedFor} days these notes have been here. They live only in this browser, so clearing its data deletes them.`}
          </span>
          <button className="link" onClick={exportData}>Download a backup</button>
        </div>
      )}
      <footer className="foot">
      <span>
          Your notes are saved in this browser only.
          {state.notes.length > 0 && (
            <> {state.lastExportedAt ? `Backed up ${daysAgo === 0 ? "today" : daysAgo === 1 ? "yesterday" : `${daysAgo} days ago`}.` : oldestNoteAgeDays >= 7 ? "Never backed up." : ""}</>
          )}
        </span>
      <button className="link" onClick={onReplayTour}>Show the tour</button>
      <button onClick={exportData} disabled={!state.notes.length}>Export</button>
      <button onClick={exportCalendar} disabled={!state.items.some((i) => i.dueDate)} title="Download deadlines as a calendar file for Google Calendar, Apple Calendar or Outlook">
        Add to calendar
      </button>
      <button onClick={() => fileRef.current?.click()}>Import</button>
      <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importData(e.target.files[0])} />
      <button className="danger" disabled={!state.notes.length} onClick={() => window.confirm("Delete all notes and items in this browser?") && setState({ ...EMPTY_STATE, myName: state.myName })}>
        Clear all
      </button>
      {msg && <span>{msg}</span>}
    </footer>
    </>
  );
}
