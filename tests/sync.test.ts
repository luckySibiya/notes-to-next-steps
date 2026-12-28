import { describe, expect, it } from "vitest";
import { mergeCollection, mergeState, mergeTombstones, itemToRow, rowToItem, noteToRow, rowToNote, stampOf } from "@/lib/sync";
import type { AppState } from "@/lib/store";
import type { ActionItem, Note } from "@/lib/types";

const T1 = "2027-01-01T10:00:00.000Z";
const T2 = "2027-01-02T10:00:00.000Z";
const T3 = "2027-01-03T10:00:00.000Z";

function note(over: Partial<Note> = {}): Note {
  return { id: "n1", title: "Note", text: "body", project: null, noteDate: "2027-01-01", summary: "s", source: "rules", createdAt: T1, updatedAt: T1, ...over };
}
function item(over: Partial<ActionItem> = {}): ActionItem {
  return {
    id: "i1", noteId: "n1", task: "Pay the rent", owner: "me", dueDate: "2027-01-05", dueText: null,
    priority: "medium", status: "open", project: null, evidence: "", flags: [], createdAt: T1, updatedAt: T1, ...over,
  };
}
function state(over: Partial<AppState> = {}): AppState {
  return { myName: "Lucky", notes: [note()], items: [item()], vectors: {}, tombstones: {}, ...over };
}

describe("merging one collection", () => {
  it("takes the newer side of a conflict", () => {
    const local = [item({ task: "Local wins", updatedAt: T3 })];
    const remote = [item({ task: "Remote is older", updatedAt: T2 })];
    expect(mergeCollection(local, remote, {})[0].task).toBe("Local wins");

    const local2 = [item({ task: "Local is older", updatedAt: T1 })];
    const remote2 = [item({ task: "Remote wins", updatedAt: T2 })];
    expect(mergeCollection(local2, remote2, {})[0].task).toBe("Remote wins");
  });

  it("keeps rows only one side has", () => {
    const merged = mergeCollection([item({ id: "a" })], [item({ id: "b" })], {});
    expect(merged.map((i) => i.id).sort()).toEqual(["a", "b"]);
  });

  it("falls back to createdAt for rows saved before sync existed", () => {
    expect(stampOf({ id: "x", createdAt: T1 })).toBe(T1);
    // A local row with no updatedAt must not beat a genuinely newer remote one.
    const merged = mergeCollection(
      [item({ task: "Old local", updatedAt: undefined, createdAt: T1 })],
      [item({ task: "New remote", updatedAt: T2 })],
      {},
    );
    expect(merged[0].task).toBe("New remote");
  });

  it("settles ties in favour of the remote copy so devices converge", () => {
    const merged = mergeCollection([item({ task: "local" })], [item({ task: "remote" })], {});
    expect(merged[0].task).toBe("remote");
  });

  it("removes a row deleted elsewhere", () => {
    const merged = mergeCollection([item()], [item()], { i1: { kind: "item", at: T2 } });
    expect(merged).toEqual([]);
  });

  it("revives a row edited after it was deleted elsewhere", () => {
    // Deleted on the phone at T2, but edited on the laptop at T3: the edit is newer.
    const merged = mergeCollection([item({ task: "Edited later", updatedAt: T3 })], [], { i1: { kind: "item", at: T2 } });
    expect(merged).toHaveLength(1);
    expect(merged[0].task).toBe("Edited later");
  });

  it("keeps a row deleted at the same instant it was edited deleted", () => {
    // A tie here must resolve one way every time, or the row flaps between devices.
    expect(mergeCollection([item({ updatedAt: T2 })], [], { i1: { kind: "item", at: T2 } })).toEqual([]);
  });
});

describe("merging tombstones", () => {
  it("keeps every delete either side knows about", () => {
    const merged = mergeTombstones({ a: { kind: "item", at: T1 } }, { b: { kind: "note", at: T2 } });
    expect(Object.keys(merged).sort()).toEqual(["a", "b"]);
  });

  it("keeps the later timestamp when both sides deleted the same row", () => {
    const merged = mergeTombstones({ a: { kind: "item", at: T1 } }, { a: { kind: "item", at: T3 } });
    expect(merged.a.at).toBe(T3);
  });
});

describe("merging whole state", () => {
  it("drops items whose note was deleted, rather than leaving orphans", () => {
    const local = state({
      notes: [],
      items: [item()],
      tombstones: { n1: { kind: "note", at: T2 } },
    });
    const merged = mergeState(local, { notes: [], items: [item()], tombstones: {} });
    expect(merged.notes).toEqual([]);
    expect(merged.items).toEqual([]);
  });

  it("takes the newer name", () => {
    const local = state({ myName: "Lucky", myNameUpdatedAt: T1 });
    const merged = mergeState(local, { notes: [], items: [], tombstones: {}, myName: "L. Sibiya", myNameUpdatedAt: T2 });
    expect(merged.myName).toBe("L. Sibiya");

    const local2 = state({ myName: "Lucky", myNameUpdatedAt: T3 });
    const merged2 = mergeState(local2, { notes: [], items: [], tombstones: {}, myName: "Old", myNameUpdatedAt: T2 });
    expect(merged2.myName).toBe("Lucky");
  });

  it("drops cached vectors for notes that did not survive", () => {
    const local = state({ vectors: { n1: { fp: "x", v: [1] }, gone: { fp: "y", v: [2] } } });
    const merged = mergeState(local, { notes: [note()], items: [], tombstones: {} });
    expect(Object.keys(merged.vectors ?? {})).toEqual(["n1"]);
  });

  it("is stable: merging the result again changes nothing", () => {
    const local = state({ items: [item({ id: "a" }), item({ id: "b" })] });
    const remote = { notes: [note()], items: [item({ id: "c" })], tombstones: { b: { kind: "item" as const, at: T2 } } };
    const once = mergeState(local, remote);
    const twice = mergeState(once, { notes: once.notes, items: once.items, tombstones: once.tombstones ?? {} });
    expect(twice.items.map((i) => i.id).sort()).toEqual(once.items.map((i) => i.id).sort());
    expect(twice.notes).toEqual(once.notes);
  });

  it("converges whichever side merges first", () => {
    const a = state({ items: [item({ id: "a", task: "from A", updatedAt: T2 })] });
    const b = state({ items: [item({ id: "a", task: "from B", updatedAt: T3 })] });
    const aThenB = mergeState(a, { notes: b.notes, items: b.items, tombstones: {} });
    const bThenA = mergeState(b, { notes: a.notes, items: a.items, tombstones: {} });
    // Both land on the newer edit regardless of who synced first.
    expect(aThenB.items[0].task).toBe("from B");
    expect(bThenA.items[0].task).toBe("from B");
  });
});

describe("row mapping", () => {
  it("round-trips a note without losing anything", () => {
    const n = note({ project: "Stokvel" });
    const back = rowToNote({ ...noteToRow(n, "u1"), updated_at: T1, deleted_at: null });
    expect(back).toEqual(n);
  });

  it("round-trips an item including repeat and merge history", () => {
    const i = item({ repeat: { every: 1, unit: "month" }, alsoIn: ["n2"], repeatOf: "i0", completedAt: T2, status: "done" });
    const back = rowToItem({ ...itemToRow(i, "u1"), updated_at: T1, deleted_at: null });
    expect(back).toEqual(i);
  });

  it("maps absent optionals to null for the database and back to undefined", () => {
    const row = itemToRow(item(), "u1");
    expect(row.repeat).toBeNull();
    expect(row.also_in).toEqual([]);
    expect(row.repeat_of).toBeNull();
    const back = rowToItem({ ...row, updated_at: T1, deleted_at: null });
    expect(back.alsoIn).toBeUndefined();
    expect(back.repeatOf).toBeUndefined();
  });

  it("survives a malformed flags column rather than crashing the merge", () => {
    const row = { ...itemToRow(item(), "u1"), updated_at: T1, deleted_at: null, flags: null as never };
    expect(rowToItem(row).flags).toEqual([]);
  });
});
