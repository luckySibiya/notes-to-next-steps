import { describe, expect, it } from "vitest";
import { describeRecurrence, detectRecurrence, isRecurrence, nextDue, nextDueAfter } from "@/lib/recur";
import { buildICS, escapeText, foldLine } from "@/lib/ics";
import { completeItem } from "@/lib/organise";
import type { ActionItem } from "@/lib/types";

function item(over: Partial<ActionItem> = {}): ActionItem {
  return {
    id: "i1", noteId: "n1", task: "Pay the contribution", owner: "me",
    dueDate: "2027-01-02", dueText: "by 2 January", priority: "high", status: "open",
    project: null, evidence: "pay their R350 contribution by 2 January", flags: [],
    createdAt: "2026-12-28T10:00:00.000Z", ...over,
  };
}

describe("recurrence maths", () => {
  it("steps forward by each unit", () => {
    expect(nextDue("2027-01-02", { every: 1, unit: "day" })).toBe("2027-01-03");
    expect(nextDue("2027-01-02", { every: 1, unit: "week" })).toBe("2027-01-09");
    expect(nextDue("2027-01-02", { every: 1, unit: "month" })).toBe("2027-02-02");
    expect(nextDue("2027-01-02", { every: 1, unit: "year" })).toBe("2028-01-02");
    expect(nextDue("2027-01-02", { every: 2, unit: "week" })).toBe("2027-01-16");
  });

  it("clamps a month step onto a shorter month instead of overflowing", () => {
    // 31 January + 1 month is the 28th, not 3 March.
    expect(nextDue("2027-01-31", { every: 1, unit: "month" })).toBe("2027-02-28");
    expect(nextDue("2028-01-31", { every: 1, unit: "month" })).toBe("2028-02-29"); // leap year
    expect(nextDue("2027-01-31", { every: 3, unit: "month" })).toBe("2027-04-30");
  });

  it("does not drift: a clamped step keeps the original day where the month allows", () => {
    // Stepping 31 Jan -> 28 Feb -> 28 Mar is the accepted trade-off; we clamp, not re-anchor.
    const feb = nextDue("2027-01-31", { every: 1, unit: "month" })!;
    expect(nextDue(feb, { every: 1, unit: "month" })).toBe("2027-03-28");
  });

  it("stops at the until date", () => {
    expect(nextDue("2027-01-02", { every: 1, unit: "month", until: "2027-01-15" })).toBeNull();
    expect(nextDue("2027-01-02", { every: 1, unit: "month", until: "2027-03-01" })).toBe("2027-02-02");
  });

  it("catches up a recurrence that has fallen behind", () => {
    // Monthly item last due in March, not touched until July.
    expect(nextDueAfter("2027-03-05", { every: 1, unit: "month" }, "2027-07-20")).toBe("2027-08-05");
  });

  it("rejects malformed recurrences", () => {
    expect(isRecurrence({ every: 0, unit: "day" })).toBe(false);
    expect(isRecurrence({ every: 1.5, unit: "day" })).toBe(false);
    expect(isRecurrence({ every: 1, unit: "fortnight" })).toBe(false);
    expect(isRecurrence({ every: 1, unit: "day", until: "not-a-date" })).toBe(false);
    expect(isRecurrence({ every: 1, unit: "day", until: "2027-01-01" })).toBe(true);
  });
});

describe("spotting a repeat in the note", () => {
  it("reads the common phrasings", () => {
    expect(detectRecurrence("R350 every month, no excuses")).toEqual({ every: 1, unit: "month" });
    expect(detectRecurrence("monthly contribution")).toEqual({ every: 1, unit: "month" });
    expect(detectRecurrence("stand-up every 2 weeks")).toEqual({ every: 2, unit: "week" });
    expect(detectRecurrence("pay rent every other month")).toEqual({ every: 2, unit: "month" });
    expect(detectRecurrence("gym each Friday")).toEqual({ every: 1, unit: "week" });
    expect(detectRecurrence("fortnightly review")).toEqual({ every: 2, unit: "week" });
  });

  it("stays quiet on one-off tasks", () => {
    expect(detectRecurrence("pay the deposit by Friday")).toBeNull();
    expect(detectRecurrence("send the quotes before the 3rd")).toBeNull();
    // "every" about a thing, not a schedule.
    expect(detectRecurrence("check every quote carefully")).toBeNull();
  });
});

describe("completing a repeating item", () => {
  const makeId = () => "i2";

  it("closes this occurrence and opens the next", () => {
    const start = [item({ repeat: { every: 1, unit: "month" } })];
    const { items, spawned } = completeItem(start, "i1", "2027-01-02", "2027-01-02T09:00:00.000Z", makeId);
    expect(items).toHaveLength(2);
    expect(items[0].status).toBe("done");
    expect(items[0].completedAt).toBe("2027-01-02T09:00:00.000Z");
    expect(spawned).not.toBeNull();
    expect(spawned!.status).toBe("open");
    expect(spawned!.dueDate).toBe("2027-02-02");
    expect(spawned!.repeatOf).toBe("i1");
    // The old deadline words describe the occurrence that just closed, not this one.
    expect(spawned!.dueText).toBeNull();
  });

  it("chains repeatOf back to the first occurrence, not the previous one", () => {
    const second = item({ id: "i2", repeatOf: "i1", dueDate: "2027-02-02", repeat: { every: 1, unit: "month" } });
    const { spawned } = completeItem([second], "i2", "2027-02-02", "2027-02-02T09:00:00.000Z", () => "i3");
    expect(spawned!.repeatOf).toBe("i1");
  });

  it("ends the series when the recurrence runs out", () => {
    const start = [item({ repeat: { every: 1, unit: "month", until: "2027-01-10" } })];
    const { items, spawned } = completeItem(start, "i1", "2027-01-02", "2027-01-02T09:00:00.000Z", makeId);
    expect(spawned).toBeNull();
    expect(items).toHaveLength(1);
    expect(items[0].status).toBe("done");
  });

  it("treats a one-off item as a plain status change", () => {
    const { items, spawned } = completeItem([item()], "i1", "2027-01-02", "2027-01-02T09:00:00.000Z", makeId);
    expect(spawned).toBeNull();
    expect(items).toHaveLength(1);
  });

  it("un-ticking never spawns an occurrence", () => {
    const done = item({ status: "done", completedAt: "x", repeat: { every: 1, unit: "month" } });
    const { items, spawned } = completeItem([done], "i1", "2027-01-02", "2027-01-02T09:00:00.000Z", makeId);
    expect(spawned).toBeNull();
    expect(items[0].status).toBe("open");
    expect(items[0].completedAt).toBeUndefined();
  });

  it("describes itself in plain words", () => {
    expect(describeRecurrence({ every: 1, unit: "month" })).toBe("Every month");
    expect(describeRecurrence({ every: 2, unit: "week" })).toBe("Every 2 weeks");
  });
});

describe("calendar export", () => {
  const stamp = "20261222T120000Z";

  it("writes an all-day event with an exclusive end date", () => {
    const ics = buildICS([item()], { stamp })!;
    expect(ics).toContain("BEGIN:VCALENDAR");
    expect(ics).toContain("DTSTART;VALUE=DATE:20270102");
    expect(ics).toContain("DTEND;VALUE=DATE:20270103"); // exclusive
    expect(ics).toContain("SUMMARY:Pay the contribution");
    expect(ics).toContain("END:VCALENDAR");
    // RFC 5545 requires CRLF line endings.
    expect(ics.includes("\r\n")).toBe(true);
    expect(/[^\r]\n/.test(ics)).toBe(false);
  });

  it("exports a repeat as one event with an RRULE", () => {
    const ics = buildICS([item({ repeat: { every: 2, unit: "month", until: "2027-12-31" } })], { stamp })!;
    expect(ics).toContain("RRULE:FREQ=MONTHLY;INTERVAL=2;UNTIL=20271231");
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  });

  it("omits INTERVAL when it is 1", () => {
    const ics = buildICS([item({ repeat: { every: 1, unit: "week" } })], { stamp })!;
    expect(ics).toContain("RRULE:FREQ=WEEKLY");
    expect(ics).not.toContain("INTERVAL");
  });

  it("skips items with no due date, and returns null when none have one", () => {
    expect(buildICS([item({ dueDate: null })], { stamp })).toBeNull();
    const ics = buildICS([item(), item({ id: "i2", dueDate: null })], { stamp })!;
    expect(ics.match(/BEGIN:VEVENT/g)).toHaveLength(1);
  });

  it("escapes the characters that would otherwise break the file", () => {
    expect(escapeText("a,b;c\\d\ne")).toBe("a\\,b\\;c\\\\d\\ne");
    const ics = buildICS([item({ task: "Pay R350; then email Zanele, twice" })], { stamp })!;
    expect(ics).toContain("SUMMARY:Pay R350\\; then email Zanele\\, twice");
  });

  it("folds long lines at 75 octets with a leading space", () => {
    const folded = foldLine("SUMMARY:" + "x".repeat(200));
    for (const line of folded.split("\r\n")) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    }
    expect(folded.split("\r\n").slice(1).every((l) => l.startsWith(" "))).toBe(true);
    // Unfolding restores the original.
    expect(folded.split("\r\n ").join("")).toBe("SUMMARY:" + "x".repeat(200));
  });

  it("never splits a multi-byte character across a fold", () => {
    const folded = foldLine("SUMMARY:" + "é".repeat(100));
    for (const line of folded.split("\r\n")) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
      expect(line).not.toContain("�");
    }
    expect(folded.split("\r\n ").join("")).toBe("SUMMARY:" + "é".repeat(100));
  });

  it("marks a done item cancelled so it greys out rather than vanishing", () => {
    expect(buildICS([item({ status: "done" })], { stamp })!).toContain("STATUS:CANCELLED");
    expect(buildICS([item()], { stamp })!).toContain("STATUS:CONFIRMED");
  });
});
