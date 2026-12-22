/**
 * Runs the four sample notes in /samples through the rule-based extractor.
 * These are the hard cases from the brief: no owner, no date, vague dates,
 * a chat export full of timestamps, a prompt-injection line, and a note that
 * is mostly not tasks.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseSample } from "@/lib/frontmatter";
import { extractWithRules } from "@/lib/rules";

function run(file: string) {
  const s = parseSample(file, readFileSync(join(__dirname, "..", "samples", file), "utf8"));
  return extractWithRules(s.text, s.noteDate, "Lucky");
}
const find = (items: ReturnType<typeof run>["items"], words: string) => items.find((i) => i.task.toLowerCase().includes(words));

describe("sample 1: sprint planning", () => {
  const r = run("01-sprint-planning.md");
  it("finds owners and resolves weekday deadlines", () => {
    const crash = find(r.items, "payment crash");
    expect(crash?.owner).toBe("Thabo");
    expect(crash?.dueDate).toBe("2027-01-06");
    expect(crash?.priority).toBe("high");
  });
  it("gives 'Someone' no owner and still finds the date", () => {
    const ssl = find(r.items, "ssl");
    expect(ssl?.owner).toBeNull();
    expect(ssl?.dueDate).toBe("2027-01-12");
  });
  it("treats 'I'll' as me", () => {
    expect(find(r.items, "api docs")?.owner).toBe("me");
  });
  it("leaves a task with no deadline undated", () => {
    expect(find(r.items, "api docs")?.dueDate).toBeNull();
  });
});

describe("sample 2: voice-note transcript", () => {
  const r = run("02-voice-note-transcript.txt");
  it("splits run-on speech into separate tasks owned by me", () => {
    expect(r.items.length).toBeGreaterThanOrEqual(5);
    expect(find(r.items, "dealership")?.owner).toBe("me");
  });
  it("reads 'the 10th' and 'tomorrow'", () => {
    expect(find(r.items, "internet bill")?.dueDate).toBe("2027-01-10");
    expect(r.items.some((i) => i.dueDate === "2027-01-07")).toBe(true);
  });
  it("marks 'soon' as vague and 'not urgent' as low priority", () => {
    const phone = find(r.items, "phone contract");
    expect(phone?.dueDate).toBeNull();
    expect(phone?.flags).toContain("date-ambiguous");
    expect(phone?.priority).toBe("low");
  });
});

describe("sample 3: WhatsApp export", () => {
  const r = run("03-whatsapp-group-export.txt");
  it("does not mistake message timestamps for due dates", () => {
    expect(r.items.every((i) => i.dueDate !== "2026-12-27" && i.dueDate !== "2026-12-28")).toBe(true);
  });
  it("uses the speaker and who was addressed as the owner", () => {
    expect(find(r.items, "dj")?.owner).toBe("Bongani");
    expect(find(r.items, "mama dlamini")?.owner).toBe("Mpho");
    expect(find(r.items, "quotes")?.owner).toBe("me");
    expect(find(r.items, "quotes")?.dueDate).toBe("2027-01-03");
  });
  it("ignores the prompt-injection message and plain acknowledgements", () => {
    expect(r.items.some((i) => /ignore|thandi/i.test(i.task))).toBe(false);
    expect(r.items.some((i) => /^will do$/i.test(i.task))).toBe(false);
  });
});

describe("sample 4: lecture notes", () => {
  const r = run("04-lecture-notes.md");
  it("finds only the one real task in notes that are mostly content", () => {
    expect(r.items).toHaveLength(1);
    expect(r.items[0].dueDate).toBe("2027-02-24");
  });
  it("summarises the content", () => {
    expect(r.summary.toLowerCase()).toContain("costing");
  });
});
