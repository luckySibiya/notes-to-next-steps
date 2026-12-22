import { describe, expect, it } from "vitest";
import { findDate, formatDue, resolvePhrase } from "@/lib/dates";

// 2027-01-04 is a Monday.
const MON = "2027-01-04";

describe("findDate", () => {
  it.each([
    ["by Friday", "2027-01-08"],
    ["on Wednesday", "2027-01-06"],
    ["Monday", MON], // same day counts as this Monday
    ["next Tuesday", "2027-01-12"],
    ["next Friday", "2027-01-15"],
    ["tomorrow", "2027-01-05"],
    ["by EOD", MON],
    ["end of the week", "2027-01-08"],
    ["end of the month", "2027-01-31"],
    ["in 3 days", "2027-01-07"],
    ["next week", "2027-01-11"],
    ["12 January", "2027-01-12"],
    ["Jan 20th", "2027-01-20"],
    ["8/2/2027", "2027-02-08"], // day/month, as written in South Africa
    ["2027-03-01", "2027-03-01"],
    ["before the 15th", "2027-01-15"],
  ])("%s -> %s", (phrase, expected) => {
    expect(findDate(`Please do it ${phrase} thanks`, MON)?.date).toBe(expected);
  });

  it("rolls a day/month with no year into next year when written in December", () => {
    expect(resolvePhrase("by 5 Jan", "2026-12-28")).toBe("2027-01-05");
    expect(resolvePhrase("before the 3rd", "2026-12-28")).toBe("2027-01-03");
  });

  it("does not read ordinary words as weekdays", () => {
    expect(findDate("I sat with Thabo in the sun", MON)).toBeNull();
    expect(findDate("I sat with Thabo, due Friday", MON)?.date).toBe("2027-01-08");
  });

  it("marks vague phrases as ambiguous instead of guessing", () => {
    const m = findDate("look at a cheaper contract soon", MON);
    expect(m?.date).toBeNull();
    expect(m?.ambiguous).toBe(true);
  });

  it("rejects impossible dates", () => {
    expect(findDate("by 31/2", MON)).toBeNull();
  });
});

describe("formatDue", () => {
  it("labels relative days", () => {
    expect(formatDue(MON, MON)).toBe("Today");
    expect(formatDue("2027-01-05", MON)).toBe("Tomorrow");
    expect(formatDue(null, MON)).toBe("No date");
    expect(formatDue("2027-01-01", MON)).toContain("3 days late");
  });
});
