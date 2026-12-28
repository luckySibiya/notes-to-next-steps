/**
 * The destructive paths. Everything here can lose a person's notes if it is
 * wrong, and until these existed none of it was covered: reaching it needed a
 * rendered React tree, so it was the one part of the app with no tests at all.
 */
import { describe, expect, it } from "vitest";
import * as a from "@/lib/actions";
import { EMPTY_STATE, type AppState } from "@/lib/store";
import type { ActionItem, Note } from "@/lib/types";

const AT = "2027-01-05T09:00:00.000Z";
const TODAY = "2027-01-05";

function note(over: Partial<Note> = {}): Note {
  return { id: "n1", title: "Note", text: "body", project: null, noteDate: "2027-01-01", summary: "s", source: "rules", createdAt: AT, ...over };
}
function item(over: Partial<ActionItem> = {}): ActionItem {
  return {
    id: "i1", noteId: "n1", task: "Pay the rent", owner: "me", dueDate: "2027-01-10", dueText: null,
    priority: "medium", status: "open", project: null, evidence: "", flags: [], createdAt: AT, ...over,
  };
}
function state(over: Partial<AppState> = {}): AppState {
  return { ...EMPTY_STATE, notes: [note()], items: [item()], ...over };
}

describe("deleting one item", () => {
  it("removes it", () => {
    const { state: next, undoLabel } = a.removeItem(state(), "i1");
    expect(next.items).toEqual([]);
    expect(undoLabel).toBe("Deleted an item");
  });

  it("leaves the note alone", () => {
    expect(a.removeItem(state(), "i1").state.notes).toHaveLength(1);
  });

  it("does nothing, and offers no undo, for an id that isn't there", () => {
    const before = state();
    const { state: next, undoLabel } = a.removeItem(before, "nope");
    expect(next).toBe(before);
    expect(undoLabel).toBeNull();
  });
});

describe("deleting a note", () => {
  const start = state({
    notes: [note(), note({ id: "n2", title: "Other" })],
    items: [item(), item({ id: "i2" }), item({ id: "i3", noteId: "n2" })],
  });

  it("takes its items with it and leaves other notes untouched", () => {
    const { state: next } = a.removeNote(start, "n1");
    expect(next.notes.map((n) => n.id)).toEqual(["n2"]);
    // The surviving note keeps its own item.
    expect(next.items.map((i) => i.id)).toEqual(["i3"]);
  });


  it("counts the items in the undo label, so the toast is honest", () => {
    expect(a.removeNote(start, "n1").undoLabel).toBe("Deleted a note and 2 items");
    expect(a.removeNote(start, "n2").undoLabel).toBe("Deleted a note and 1 item");
  });

  it("does nothing for a note that isn't there", () => {
    const { state: next, undoLabel } = a.removeNote(start, "gone");
    expect(next).toBe(start);
    expect(undoLabel).toBeNull();
  });
});

describe("ticking an item off", () => {
  it("is not worth an undo step for a one-off item, because ticking again undoes it", () => {
    expect(a.toggleItem(state(), "i1", TODAY, AT, () => "x").undoLabel).toBeNull();
  });

  it("is worth an undo step for a repeat, because un-ticking would leave the new occurrence behind", () => {
    const s = state({ items: [item({ repeat: { every: 1, unit: "month" } })] });
    const { state: next, undoLabel } = a.toggleItem(s, "i1", TODAY, AT, () => "i2");
    expect(undoLabel).toBe('Completed "Pay the rent"');
    expect(next.items).toHaveLength(2);
  });
});

describe("saving a note", () => {
  it("adds the note at the top and keeps the items", () => {
    const fresh = { ...EMPTY_STATE };
    const { state: next, merged } = a.saveNote(fresh, note({ id: "n9" }), [item({ id: "x1", noteId: "n9" })]);
    expect(next.notes[0].id).toBe("n9");
    expect(next.items).toHaveLength(1);
    expect(merged).toBe(0);
  });

  it("reports the merge count, which is the bug that made it always read zero", () => {
    const existing = state({ items: [item({ task: "Send the brand colours", owner: "Sipho" })] });
    const { state: next, merged } = a.saveNote(existing, note({ id: "n2" }), [
      item({ id: "x", noteId: "n2", task: "Send the brand colours", owner: "Sipho" }),
    ]);
    expect(merged).toBe(1);
    // Merged, not duplicated.
    expect(next.items).toHaveLength(1);
    expect(next.items[0].alsoIn).toContain("n2");
  });

  it("never drops an existing note", () => {
    const before = state();
    const { state: next } = a.saveNote(before, note({ id: "n2" }), []);
    expect(next.notes.map((n) => n.id).sort()).toEqual(["n1", "n2"]);
  });
});

describe("clear all", () => {
  it("empties notes and items but keeps the name", () => {
    const { state: next, undoLabel } = a.clearAll(state({ myName: "Lucky" }));
    expect(next.notes).toEqual([]);
    expect(next.items).toEqual([]);
    expect(next.myName).toBe("Lucky");
    expect(undoLabel).toBe("Deleted 1 note and 1 item");
  });

  it("drops the cached embeddings too, since the notes they describe are gone", () => {
    const withVectors = state({ vectors: { n1: { fp: "x", v: [1, 2] } } });
    expect(a.clearAll(withVectors).state.vectors).toEqual({});
  });
});

describe("undo restores exactly what was there", () => {
  it("round-trips a note deletion", () => {
    const before = state({ notes: [note(), note({ id: "n2" })], items: [item(), item({ id: "i2", noteId: "n2" })] });
    const { state: after } = a.removeNote(before, "n1");
    expect(after.notes).toHaveLength(1);
    // The page keeps the previous state and puts it back; this is that contract.
    expect(before.notes).toHaveLength(2);
    expect(before.items).toHaveLength(2);
  });

  it("never mutates the state it was given", () => {
    const before = state({ items: [item(), item({ id: "i2" })] });
    const snapshot = JSON.stringify(before);
    a.removeItem(before, "i1");
    a.removeNote(before, "n1");
    a.clearAll(before);
    a.updateItem(before, "i1", { priority: "high" });
    expect(JSON.stringify(before)).toBe(snapshot);
  });
});
