/**
 * Repeating items. A stokvel contribution or a monthly rent payment is one
 * obligation that comes round again, not a new task each time, so ticking one
 * off rolls the next occurrence forward instead of ending it.
 *
 * All date maths goes through `lib/dates`, which works in whole UTC days, so a
 * time zone can never shift a due date by one.
 */
import { addDays, isValidISO, parseISO, toISO } from "./dates";

export type RecurUnit = "day" | "week" | "month" | "year";

export interface Recurrence {
  /** Repeat every N units. 1 = every day/week/month/year. */
  every: number;
  unit: RecurUnit;
  /** Stop repeating after this date (inclusive). null = forever. */
  until?: string | null;
}

const UNIT_WORD: Record<RecurUnit, [string, string]> = {
  day: ["day", "days"],
  week: ["week", "weeks"],
  month: ["month", "months"],
  year: ["year", "years"],
};

/** "Every month", "Every 2 weeks" — what the chip in the UI reads. */
export function describeRecurrence(r: Recurrence): string {
  const [one, many] = UNIT_WORD[r.unit];
  const base = r.every === 1 ? `Every ${one}` : `Every ${r.every} ${many}`;
  return r.until ? `${base}, until ${r.until}` : base;
}

export function isRecurrence(v: unknown): v is Recurrence {
  if (!v || typeof v !== "object") return false;
  const r = v as Partial<Recurrence>;
  return (
    typeof r.every === "number" &&
    Number.isInteger(r.every) &&
    r.every >= 1 &&
    r.every <= 365 &&
    (r.unit === "day" || r.unit === "week" || r.unit === "month" || r.unit === "year") &&
    (r.until == null || isValidISO(r.until))
  );
}

/**
 * Adds months keeping the day of the month where it exists, clamping where it
 * does not: 31 January + 1 month is 28 February, not 3 March.
 */
function addMonths(iso: string, months: number): string {
  const d = parseISO(iso);
  const day = d.getUTCDate();
  const target = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return toISO(target);
}

/** The occurrence after `fromISO`, or null once the recurrence has run out. */
export function nextDue(fromISO: string, r: Recurrence): string | null {
  if (!isValidISO(fromISO) || !isRecurrence(r)) return null;
  let next: string;
  switch (r.unit) {
    case "day":
      next = addDays(fromISO, r.every);
      break;
    case "week":
      next = addDays(fromISO, r.every * 7);
      break;
    case "month":
      next = addMonths(fromISO, r.every);
      break;
    case "year":
      next = addMonths(fromISO, r.every * 12);
      break;
  }
  if (r.until && next > r.until) return null;
  return next;
}

/**
 * Catches a due date that has fallen several periods behind, so a monthly item
 * left untouched since March lands on the next one still to come rather than
 * on April. Returns null if the recurrence has ended.
 */
export function nextDueAfter(fromISO: string, r: Recurrence, todayISO: string): string | null {
  let next = nextDue(fromISO, r);
  // Bounded so a daily recurrence years behind cannot spin: 500 steps is well
  // past any realistic backlog, and the last value is still a valid date.
  for (let i = 0; next && next < todayISO && i < 500; i++) {
    const after = nextDue(next, r);
    if (!after) break;
    next = after;
  }
  return next;
}

const NUMBER_WORD: Record<string, number> = { a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, six: 6 };

/**
 * Spots a repeat written into the note itself ("every month", "each Friday",
 * "monthly"). Deliberately narrow: a missed recurrence is a small annoyance,
 * but a wrongly repeating task keeps coming back forever.
 */
export function detectRecurrence(text: string): Recurrence | null {
  const t = text.toLowerCase();

  // "monthly", "weekly", "daily", "annually"
  const plain: Array<[RegExp, RecurUnit]> = [
    [/\bdaily\b/, "day"],
    [/\bweekly\b/, "week"],
    [/\bfortnightly\b/, "week"],
    [/\bmonthly\b/, "month"],
    [/\b(?:yearly|annually)\b/, "year"],
  ];
  for (const [re, unit] of plain) {
    if (re.test(t)) return { every: /fortnightly/.test(t) ? 2 : 1, unit };
  }

  // "every month", "every 2 weeks", "each week", "every other month"
  const m = t.match(/\b(?:every|each)\s+(other\s+)?(\d+|a|an|one|two|three|four|six)?\s*(day|week|month|year)s?\b/);
  if (m) {
    const every = m[1] ? 2 : m[2] ? (NUMBER_WORD[m[2]] ?? Number(m[2])) : 1;
    if (Number.isInteger(every) && every >= 1 && every <= 365) return { every, unit: m[3] as RecurUnit };
  }

  // "every Friday", "each Monday" -> weekly
  if (/\b(?:every|each)\s+(?:mon|tue|wed|thu|fri|sat|sun)/.test(t)) return { every: 1, unit: "week" };

  return null;
}
