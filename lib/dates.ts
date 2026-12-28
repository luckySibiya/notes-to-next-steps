/**
 * Turns date phrases found in notes ("by Friday", "next Tuesday", "8 Jan",
 * "end of the month") into real calendar days, relative to the day the note
 * was written. All maths is done in UTC on whole days so time zones never
 * shift a due date by one.
 */

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const WEEKDAY_SHORT: Record<string, number> = {
  sun: 0, mon: 1, tue: 2, tues: 2, wed: 3, thu: 4, thur: 4, thurs: 4, fri: 5, sat: 6,
};
const MONTHS: Record<string, number> = {
  jan: 0, january: 0, feb: 1, february: 1, mar: 2, march: 2, apr: 3, april: 3, may: 4,
  jun: 5, june: 5, jul: 6, july: 6, aug: 7, august: 7, sep: 8, sept: 8, september: 8,
  oct: 9, october: 9, nov: 10, november: 10, dec: 11, december: 11,
};

export function toISO(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function parseISO(iso: string): Date {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export function addDays(iso: string, days: number): string {
  const d = parseISO(iso);
  d.setUTCDate(d.getUTCDate() + days);
  return toISO(d);
}

export function daysBetween(fromISO: string, toISOStr: string): number {
  return Math.round((parseISO(toISOStr).getTime() - parseISO(fromISO).getTime()) / 86_400_000);
}

export function isValidISO(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = parseISO(s);
  return !Number.isNaN(d.getTime()) && toISO(d) === s;
}

function weekdayIndex(word: string): number | null {
  const w = word.toLowerCase();
  const full = WEEKDAYS.indexOf(w);
  if (full >= 0) return full;
  return WEEKDAY_SHORT[w] ?? null;
}

/** The next given weekday on or after ref (strictly after if `after` is true). */
function nextWeekday(refISO: string, target: number, after: boolean): string {
  const ref = parseISO(refISO);
  let diff = (target - ref.getUTCDay() + 7) % 7;
  if (diff === 0 && after) diff = 7;
  return addDays(refISO, diff);
}

/** Picks the year for a day/month with no year: the next time that date comes round. */
function withYear(refISO: string, month: number, day: number, year?: number): string | null {
  const ref = parseISO(refISO);
  let y = year ?? ref.getUTCFullYear();
  if (year !== undefined && year < 100) y = 2000 + year;
  const d = new Date(Date.UTC(y, month, day));
  if (d.getUTCMonth() !== month) return null; // e.g. 31 Feb
  if (year === undefined && daysBetween(refISO, toISO(d)) < -60) {
    // "5 Jan" written in late December means next January.
    d.setUTCFullYear(y + 1);
  }
  return toISO(d);
}

export interface DateMatch {
  date: string | null;
  text: string;
  /** True when the phrase is clearly a date but too vague to pin to a day ("soon", "next month"). */
  ambiguous?: boolean;
}

const WD = "(mon(?:day)?|tue(?:s|sday)?|wed(?:nesday)?|thu(?:r|rs|rsday)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)";
const MON =
  "(jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";

type Rule = { re: RegExp; resolve: (m: RegExpMatchArray, ref: string) => string | null; ambiguous?: boolean };

const RULES: Rule[] = [
  // 2027-01-08
  { re: /\b(\d{4})-(\d{2})-(\d{2})\b/, resolve: (m) => (isValidISO(m[0]) ? m[0] : null) },
  // 8 January 2027, 8th Jan, 8 Jan '27
  {
    re: new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MON}\\.?(?:,?\\s+'?(\\d{2,4}))?\\b`, "i"),
    resolve: (m, ref) => withYear(ref, MONTHS[m[2].toLowerCase()], Number(m[1]), m[3] ? Number(m[3]) : undefined),
  },
  // January 8, Jan 8th 2027
  {
    re: new RegExp(`\\b${MON}\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s+(\\d{4}))?\\b`, "i"),
    resolve: (m, ref) => withYear(ref, MONTHS[m[1].toLowerCase()], Number(m[2]), m[3] ? Number(m[3]) : undefined),
  },
  // 8/1/2027 or 8/1 (South African day/month order)
  {
    re: /\b(\d{1,2})\/(\d{1,2})(?:\/(\d{2,4}))?\b/,
    resolve: (m, ref) => {
      const day = Number(m[1]);
      const month = Number(m[2]) - 1;
      if (month < 0 || month > 11 || day < 1) return null;
      return withYear(ref, month, day, m[3] ? Number(m[3]) : undefined);
    },
  },
  // "the 15th", "before the 3rd": the next time that day of the month comes round
  {
    // Skip "the 15th of January", which the day-month rule handles with the right month.
    re: new RegExp(`\\bthe (\\d{1,2})(?:st|nd|rd|th)\\b(?!\\s+(?:of\\s+)?${MON}\\b)`, "i"),
    resolve: (m, ref) => {
      const day = Number(m[1]);
      if (day < 1 || day > 31) return null;
      const r = parseISO(ref);
      for (let add = 0; add < 3; add++) {
        const d = new Date(Date.UTC(r.getUTCFullYear(), r.getUTCMonth() + add, day));
        if (d.getUTCDate() === day && toISO(d) >= ref) return toISO(d);
      }
      return null;
    },
  },
  { re: /\bday after tomorrow\b/i, resolve: (_m, ref) => addDays(ref, 2) },
  { re: /\b(tomorrow|tmrw|tmr)\b/i, resolve: (_m, ref) => addDays(ref, 1) },
  { re: /\b(today|tonight|eod|end of (?:the )?day|this afternoon|this morning)\b/i, resolve: (_m, ref) => ref },
  { re: /\bin (\d{1,2}) days?\b/i, resolve: (m, ref) => addDays(ref, Number(m[1])) },
  { re: /\bin (\d{1,2}) weeks?\b/i, resolve: (m, ref) => addDays(ref, 7 * Number(m[1])) },
  { re: /\bin (a|one) week\b/i, resolve: (_m, ref) => addDays(ref, 7) },
  {
    re: /\b(?:end of (?:the |this )?week|eow)\b/i,
    resolve: (_m, ref) => nextWeekday(ref, 5, false),
  },
  {
    re: /\b(?:end of (?:the |this )?month|eom)\b/i,
    resolve: (_m, ref) => {
      const d = parseISO(ref);
      return toISO(new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)));
    },
  },
  // "next Friday" = the Friday of next week
  {
    re: new RegExp(`\\bnext\\s+${WD}\\b`, "i"),
    resolve: (m, ref) => {
      const target = weekdayIndex(m[1]);
      if (target === null) return null;
      const refDay = parseISO(ref).getUTCDay();
      const daysToNextMonday = ((8 - refDay) % 7) || 7;
      const nextMonday = addDays(ref, daysToNextMonday);
      return addDays(nextMonday, (target + 6) % 7);
    },
  },
  { re: /\bnext week\b/i, resolve: (_m, ref) => nextWeekday(ref, 1, true) },
  // "this Friday", "by Friday", "on Fri", "Friday"
  {
    re: new RegExp(`\\b(?:this\\s+|by\\s+|on\\s+|before\\s+)?${WD}\\b`, "i"),
    resolve: (m, ref) => {
      const hasPrefix = /^(this|by|on|before)\s/i.test(m[0]);
      // Bare short forms collide with ordinary words ("I sat with", "the sun"), so need a prefix.
      if (!hasPrefix && m[1].length <= 3) return null;
      const target = weekdayIndex(m[1]);
      return target === null ? null : nextWeekday(ref, target, false);
    },
  },
  // Vague phrases: we know it is about time, but not which day.
  { re: /\b(asap|soon|next month|later this (?:week|month)|sometime|at some point)\b/i, resolve: () => null, ambiguous: true },
];

/** Finds the first date phrase in `text` and resolves it against the note date. */
export function findDate(text: string, refISO: string): DateMatch | null {
  let best: { index: number; match: DateMatch } | null = null;
  for (const rule of RULES) {
    const global = new RegExp(rule.re.source, rule.re.flags.includes("g") ? rule.re.flags : rule.re.flags + "g");
    for (const m of text.matchAll(global)) {
      if (m.index === undefined) continue;
      const date = rule.resolve(m, refISO);
      if (!date && !rule.ambiguous) continue;
      const candidate: DateMatch = { date, text: m[0].trim(), ambiguous: rule.ambiguous && !date };
      // Prefer the earliest phrase in the sentence; on a tie keep the more specific (earlier) rule.
      if (!best || m.index < best.index) best = { index: m.index, match: candidate };
      break;
    }
  }
  return best?.match ?? null;
}

/** Resolves a phrase the AI quoted (e.g. "by Friday") using the same rules. */
export function resolvePhrase(phrase: string, refISO: string): string | null {
  return findDate(phrase, refISO)?.date ?? null;
}

export function formatDue(iso: string | null, todayISO: string): string {
  if (!iso) return "No date";
  const diff = daysBetween(todayISO, iso);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  const d = parseISO(iso);
  const label = d.toLocaleDateString("en-ZA", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  if (diff < 0) return `${label} (${-diff} days late)`;
  return label;
}

/** "Mon, 4 Jan" — a plain calendar date, with no relative wording. */
export function formatDate(iso: string): string {
  if (!isValidISO(iso)) return iso;
  const d = parseISO(iso);
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getUTCDay()]}, ${d.getUTCDate()} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][d.getUTCMonth()]}`;
}
