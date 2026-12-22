import { describe, expect, it } from "vitest";
import { bucketOf, mergeItems, planDay, similarity, sortByImportance } from "@/lib/organise";
import type { ActionItem } from "@/lib/types";

const TODAY = "2027-01-06";
let n = 0;
function item(p: Partial<ActionItem>): ActionItem {
  n++;
  return {
    id: `i${n}`, noteId: "n1", task: `Task ${n}`, owner: "me", dueDate: null, dueText: null, priority: "medium",
    status: "open", project: null, evidence: "", flags: [], createdAt: `2027-01-01T00:00:0${n % 10}Z`, ...p,
  };
}

describe("bucketOf", () => {
  it("groups by how soon things are due", () => {
    expect(bucketOf({ dueDate: "2027-01-05" }, TODAY)).toBe("overdue");
    expect(bucketOf({ dueDate: TODAY }, TODAY)).toBe("today");
    expect(bucketOf({ dueDate: "2027-01-07" }, TODAY)).toBe("tomorrow");
    expect(bucketOf({ dueDate: "2027-01-12" }, TODAY)).toBe("week");
    expect(bucketOf({ dueDate: "2027-02-01" }, TODAY)).toBe("later");
    expect(bucketOf({ dueDate: null }, TODAY)).toBe("nodate");
  });
});

describe("sortByImportance and planDay", () => {
  const overdueHigh = item({ task: "Overdue high", dueDate: "2027-01-04", priority: "high" });
  const todayLow = item({ task: "Today low", dueDate: TODAY, priority: "low" });
  const laterMed = item({ task: "Later", dueDate: "2027-03-01" });
  const othersLate = item({ task: "Thabo's late item", owner: "Thabo", dueDate: "2027-01-05" });
  const othersLater = item({ task: "Thabo later", owner: "Thabo", dueDate: "2027-02-01" });
  const done = item({ task: "Done", status: "done", dueDate: "2027-01-01", priority: "high" });
  const all = [laterMed, todayLow, overdueHigh, othersLate, othersLater, done];

  it("puts overdue high-priority work first", () => {
    expect(sortByImportance(all, TODAY)[0].task).toBe("Overdue high");
  });

  it("plans my day from open items that are mine or unassigned", () => {
    const plan = planDay(all, TODAY);
    expect(plan.focus.map((i) => i.task)).toEqual(["Overdue high", "Today low", "Later"]);
    expect(plan.waitingOnOthers.map((i) => i.task)).toEqual(["Thabo's late item"]);
  });

  it("does not repeat focus items under 'needs details'", () => {
    const focusNoOwner = item({ task: "Unassigned urgent", owner: null, dueDate: TODAY, priority: "high" });
    const flagged = item({ task: "Flagged later", owner: "Thabo", dueDate: "2027-03-01", flags: ["evidence-not-found"] });
    const plan = planDay([focusNoOwner, flagged], TODAY);
    expect(plan.focus.map((i) => i.task)).toContain("Unassigned urgent");
    expect(plan.needsDetails.map((i) => i.task)).toEqual(["Flagged later"]);
  });
});

describe("rateLimited", () => {
  it("blocks after the limit within the window and frees up after it", async () => {
    const { rateLimited } = await import("@/lib/ratelimit");
    const t = 1_000_000;
    for (let k = 0; k < 3; k++) expect(rateLimited("ip-test", 3, 60_000, t + k)).toBe(false);
    expect(rateLimited("ip-test", 3, 60_000, t + 10)).toBe(true);
    expect(rateLimited("ip-test", 3, 60_000, t + 61_000)).toBe(false);
  });
});

describe("mergeItems", () => {
  it("merges the same task raised in two notes, keeping the earlier date and higher priority", () => {
    const first = item({ task: "Send the brand colours to the designer", owner: "Sipho", dueDate: "2027-01-10", noteId: "n1" });
    const again = item({ task: "Send brand colours to the designer", owner: "Sipho", dueDate: "2027-01-08", priority: "high", noteId: "n2" });
    const { items, merged } = mergeItems([first], [again]);
    expect(merged).toBe(1);
    expect(items).toHaveLength(1);
    expect(items[0].dueDate).toBe("2027-01-08");
    expect(items[0].priority).toBe("high");
    expect(items[0].alsoIn).toEqual(["n2"]);
  });

  it("does not merge different owners or finished tasks", () => {
    const a = item({ task: "Review the release notes", owner: "Thabo" });
    const b = item({ task: "Review the release notes", owner: "Naledi" });
    const doneOne = item({ task: "Pay the internet bill", status: "done" });
    const c = item({ task: "Pay the internet bill" });
    expect(mergeItems([a, doneOne], [b, c]).items).toHaveLength(4);
  });

  it("scores similar wording", () => {
    expect(similarity("Book the restaurant for Mom", "book restaurant for mom")).toBeGreaterThan(0.75);
    expect(similarity("Book the restaurant", "Pay the internet bill")).toBeLessThan(0.2);
  });
});
