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
  it("removes it and leaves a tombstone so other devices learn about it", () => {
    const { state: next, undoLabel } = a.removeItem(state(), "i1", AT);
    expect(next.items).toEqual([]);
    expect(next.tombstones?.i1).toEqual({ kind: "item", at: AT });
    expect(undoLabel).toBe("Deleted an item");
  });

  it("leaves the note alone", () => {
    expect(a.removeItem(state(), "i1", AT).state.notes).toHaveLength(1);
  });

  it("does nothing, and offers no undo, for an id that isn't there", () => {
    const before = state();
    const { state: next, undoLabel } = a.removeItem(before, "nope", AT);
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
    const { state: next } = a.removeNote(start, "n1", AT);
    expect(next.notes.map((n) => n.id)).toEqual(["n2"]);
    expect(next.items.map((i) => i.id)).toEqual(["i3"]);
  });

  it("tombstones the note and every item it owned", () => {
    const { state: next } = a.removeNote(start, "n1", AT);
    expect(next.tombstones?.n1).toEqual({ kind: "note", at: AT });
    expect(next.tombstones?.i1).toEqual({ kind: "item", at: AT });
    expect(next.tombstones?.i2).toEqual({ kind: "item", at: AT });
    // The surviving note's item must not be marked deleted.
    expect(next.tombstones?.i3).toBeUndefined();
  });

  it("counts the items in the undo label, so the toast is honest", () => {
    expect(a.removeNote(start, "n1", AT).undoLabel).toBe("Deleted a note and 2 items");
    expect(a.removeNote(start, "n2", AT).undoLabel).toBe("Deleted a note and 1 item");
  });

  it("does nothing for a note that isn't there", () => {
    const { state: next, undoLabel } = a.removeNote(start, "gone", AT);
    expect(next).toBe(start);
    expect(undoLabel).toBeNull();
  });
});

describe("bulk changes", () => {
  const start = state({ items: [item(), item({ id: "i2" }), item({ id: "i3" })] });

  it("deletes only the selected items", () => {
    const { state: next } = a.bulkRemove(start, new Set(["i1", "i3"]), AT);
    expect(next.items.map((i) => i.id)).toEqual(["i2"]);
    expect(Object.keys(next.tombstones ?? {}).sort()).toEqual(["i1", "i3"]);
  });

  it("patches only the selected items", () => {
    const { state: next } = a.bulkPatch(start, new Set(["i2"]), { priority: "high" }, "Changed priority");
    expect(next.items.find((i) => i.id === "i2")?.priority).toBe("high");
    expect(next.items.find((i) => i.id === "i1")?.priority).toBe("medium");
  });

  it("refuses to do anything with an empty selection", () => {
    expect(a.bulkRemove(start, new Set(), AT).state).toBe(start);
    expect(a.bulkPatch(start, new Set(), { priority: "high" }, "x").state).toBe(start);
    expect(a.bulkComplete(start, new Set(), TODAY, AT, () => "x").state).toBe(start);
  });

  it("completes a selection without double-completing what is already done", () => {
    const mixed = state({ items: [item(), item({ id: "i2", status: "done", completedAt: AT })] });
    const { state: next } = a.bulkComplete(mixed, new Set(["i1", "i2"]), TODAY, AT, () => "new");
    expect(next.items.filter((i) => i.status === "done")).toHaveLength(2);
    // Nothing was spawned, so the count is unchanged.
    expect(next.items).toHaveLength(2);
  });

  it("rolls each repeating item in the selection forward exactly once", () => {
    let n = 0;
    const repeating = state({
      items: [
        item({ repeat: { every: 1, unit: "month" } }),
        item({ id: "i2", repeat: { every: 1, unit: "month" } }),
      ],
    });
    const { state: next } = a.bulkComplete(repeating, new Set(["i1", "i2"]), TODAY, AT, () => `new${++n}`);
    expect(next.items.filter((i) => i.status === "done")).toHaveLength(2);
    expect(next.items.filter((i) => i.status === "open")).toHaveLength(2);
    expect(next.items.filter((i) => i.dueDate === "2027-02-10")).toHaveLength(2);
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
    const { state: next, undoLabel } = a.clearAll(state({ myName: "Lucky" }), AT);
    expect(next.notes).toEqual([]);
    expect(next.items).toEqual([]);
    expect(next.myName).toBe("Lucky");
    expect(undoLabel).toBe("Deleted 1 note and 1 item");
  });

  it("tombstones everything it removed", () => {
    const { state: next } = a.clearAll(state(), AT);
    expect(Object.keys(next.tombstones ?? {}).sort()).toEqual(["i1", "n1"]);
  });
});

describe("undo restores exactly what was there", () => {
  it("round-trips a note deletion", () => {
    const before = state({ notes: [note(), note({ id: "n2" })], items: [item(), item({ id: "i2", noteId: "n2" })] });
    const { state: after } = a.removeNote(before, "n1", AT);
    expect(after.notes).toHaveLength(1);
    // The page keeps the previous state and puts it back; this is that contract.
    expect(before.notes).toHaveLength(2);
    expect(before.items).toHaveLength(2);
  });

  it("never mutates the state it was given", () => {
    const before = state({ items: [item(), item({ id: "i2" })] });
    const snapshot = JSON.stringify(before);
    a.removeItem(before, "i1", AT);
    a.bulkRemove(before, new Set(["i1", "i2"]), AT);
    a.removeNote(before, "n1", AT);
    a.clearAll(before, AT);
    a.bulkPatch(before, new Set(["i1"]), { priority: "high" }, "x");
    expect(JSON.stringify(before)).toBe(snapshot);
  });
});
