/**
 * A rule-based extractor used when no Gemini key is set or the API fails.
 * It is far less clever than the model, but it means the app always works,
 * and it gives the tests something deterministic to check.
 */
import { detectRecurrence } from "./recur";
import { findDate } from "./dates";
import type { Extraction, Flag, Priority } from "./types";

const ACTION_CUES =
  /\b(todo|to do|action|will|need(?:s)? to|should|must|have to|has to|going to|gonna|please|pls|can you|could you|let'?s|follow[- ]?up|remind|send|email|call|book|submit|finish|fix|review|prepare|update|check|confirm|schedule|draft|pay|buy|deploy|test|share|organise|organize)\b/i;
/**
 * "Bongani to confirm the DJ", "Naledi will ship the fix", "Mpho should collect
 * the cups". The structure says this is an assignment whatever the verb is,
 * which is the point: a hand-written verb list will always be missing the verb
 * someone actually used. The name is checked against STOP_NAMES by the caller.
 */
const ASSIGNED = /\b([A-Z][a-z]+)\s*(?::|-|–)?\s*(?:to|will|'ll|should|must|needs? to|has to|is going to)\s+[a-z]/;

/**
 * A bare instruction with nobody attached: "Read chapter 7 before Friday",
 * "Get the quotes in before the 3rd". Anchored to the start of the sentence,
 * and — see the gate below — only counted when the sentence also carries a
 * deadline. Teaching material is written in the imperative too ("Apply
 * overheads to products using ..."), and without the deadline requirement a
 * page of lecture notes turns into a to-do list.
 */
const IMPERATIVE_START =
  /^(?:please\s+)?(?:release|ship|merge|get|read|look|collect|fetch|order|arrange|sort|chase|print|write|renew|sign|upload|download|bring|take|pick|drop|register|apply|invite|ask|add|move|clean|pack|cook|visit|meet|revise|study|practise|practice|rebook|reschedule|back\s?up)\b/i;

/**
 * Things asked for in the passive: "we need the deposit paid", "the quote still
 * has to be sent". The active cues above miss these because the verb arrives as
 * a participle ("paid", not "pay"), which quietly drops whole chat lines.
 */
/**
 * Words that make a date a due date rather than just a date. "on Friday" counts;
 * "from 1 March" does not, because it marks when something starts rather than
 * when it is owed.
 */
const DEADLINE_WORD = /\b(?:by|before|on|due|deadline|no later than|end of)\b/i;

const PASSIVE_CUES =
  /\b(?:paid|sent|booked|submitted|finished|fixed|reviewed|prepared|updated|checked|confirmed|scheduled|drafted|bought|deployed|tested|shared|organised|organized|renewed|collected|sorted|arranged|returned|cancelled|canceled|signed)\b/i;
const NOT_ACTION = /\b(we discussed|discussed|was done|already|completed|finished last|went well|agenda|attendees|present:)\b/i;
const HIGH = /\b(urgent|asap|critical|blocker|blocking|important|top priority|must|deadline|overdue|today|tonight|eod)\b/i;
const LOW = /\b(nice to have|if time|someday|low priority|when you can|no rush|not urgent|not important)\b/i;
const ACKNOWLEDGEMENT = /^(?:ok(?:ay)?|sure|yes|yep|cool|thanks?|thank you|noted|on it|will do|ok will do|done|great|perfect)[\s.!👍]*$/i;
const FIRST_PERSON_ACTION = /\b(?:so\s+)?i(?:'ll| will| need to| should| must| have to| can| am going to|'m going to)\s+/i;
/** "... agreed Naledi will ship the fix" — the person actually doing it. */
const MID_ACTOR = /\b([A-Z][a-z]+)\s*(?::|-|–)?\s*(?:will|'ll|is going to|needs? to|has to|must|should|to)\s+[a-z]/;
const STOP_NAMES = new Set([
  "Someone", "Somebody", "Everyone", "Everybody", "Nobody", "Anyone", "Yes", "Ok", "Okay", "Good", "Hi", "Hello",
  "I", "We", "The", "This", "That", "Please", "Can", "Could", "Let", "Lets", "Need", "Todo", "Action", "Next",
  "Also", "And", "But", "So", "Then", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday",
  "Today", "Tomorrow", "Remind", "Send", "Call", "Email", "Book", "Follow", "Check", "Make", "Get", "Ask", "Review",
  // Sentence-initial verbs and adjectives that read like a name before "to":
  // "Release to the Play Store", "Nice to have: dark mode".
  "Release", "Nice", "Have", "Due", "Ready", "Able", "Want", "Try", "Keep", "Open", "Free", "Happy", "Deploy", "Ship",
]);

/** Chat exports start each line with "[27/12/2026, 18:02] Name: ". */
const CHAT_PREFIX = /^\[?\d{1,2}\/\d{1,2}\/\d{2,4},?\s+\d{1,2}:\d{2}(?::\d{2})?\]?\s*(?:-\s*)?/;

/**
 * "Mpho: ok will do" — chat pasted without the timestamps, which is how most
 * people copy it. Treated as a speaker line so the same rules apply as for a
 * full export: the acknowledgement filter sees "ok will do" rather than a line
 * that happens to start with a name, and "Zanele: Mpho please ..." can still
 * find the person being addressed.
 */
const SPEAKER_PREFIX = /^([A-Z][\w'’-]*(?:\s[A-Z][\w'’-]*){0,2}):[ \t]+(?=\S)/;

/** Words that look like a speaker but label a section. */
const NOT_A_SPEAKER = new Set([
  "Note", "Notes", "Subject", "Re", "Fwd", "Project", "Meeting", "Agenda", "Attendees", "Present",
  "Summary", "Topic", "Date", "Time", "Location", "Venue", "Action", "Actions", "Todo", "To", "Next",
  "Update", "Status", "Decision", "Decisions", "Risk", "Risks", "Deadline", "Priority", "Owner", "Due",
]);

/** The speaker name in "Name: message", or null if the prefix is not a name. */
function speakerPrefix(line: string): { speaker: string; rest: string } | null {
  const m = line.match(SPEAKER_PREFIX);
  if (!m) return null;
  const first = m[1].split(" ")[0];
  if (NOT_A_SPEAKER.has(first) || STOP_NAMES.has(first)) return null;
  return { speaker: m[1].trim(), rest: line.slice(m[0].length) };
}

interface Sentence {
  text: string;
  /** Who wrote the line, for chat exports. */
  speaker: string | null;
}

function splitSentences(text: string): Sentence[] {
  const out: Sentence[] = [];
  for (const rawLine of text.split(/\r?\n/)) {
    let line = rawLine.trim();
    let speaker: string | null = null;
    if (CHAT_PREFIX.test(line)) {
      line = line.replace(CHAT_PREFIX, "");
      const who = line.match(/^([^:]{1,30}):\s*/);
      if (who) {
        speaker = who[1].trim();
        line = line.slice(who[0].length);
      }
    } else {
      // Same shape, no timestamp: chat pasted straight out of WhatsApp.
      const who = speakerPrefix(line);
      if (who) {
        speaker = who.speaker;
        line = who.rest;
      }
    }
    const parts = line
      .split(/(?<=[.!?])\s+(?=[A-Z@])|(?<=[!])\s+/)
      // Voice-note transcripts run on with commas; split where a new thought starts.
      .flatMap((p) => p.split(/,\s+(?=(?:also|oh and|and|so|um|uh|okay|ok)\b)|\.\s+(?=[a-z])/i));
    for (const p of parts) {
      let cleaned = p.replace(/^\s*(?:[-*•>]|\d+[.)]|\[\s?[x ]?\s?\])\s*/i, "").trim();
      // Strip leading fillers one at a time ("okay so um quick note" -> "quick note").
      let prev = "";
      while (prev !== cleaned) {
        prev = cleaned;
        cleaned = cleaned.replace(/^(?:also|oh and|oh|and|so|um+|uh+|okay|ok|right|anyway)\b[,\s]*/i, "").trim();
      }
      if (cleaned.length > 3) out.push({ text: cleaned, speaker });
    }
  }
  return out;
}

function findOwner(sentence: string, myName?: string, speaker?: string | null, personalNote = false): string | null {
  const s = sentence.trim();
  if (speaker) {
    // "Lucky can you ..." / "Mpho please ..." addressed to someone in a chat.
    const addressed = s.match(/^([A-Z][a-z]+)\s+(?:can you|could you|please|pls)\b/);
    if (addressed && !STOP_NAMES.has(addressed[1])) {
      return myName && addressed[1].toLowerCase() === myName.toLowerCase() ? "me" : addressed[1];
    }
    // "I'll ...", "I can handle ...", "will do" written by the speaker.
    if (/^(i|i'll|i will|i can|i'm|will|ok will)\b/i.test(s) || FIRST_PERSON_ACTION.test(s)) {
      return myName && speaker.toLowerCase() === myName.toLowerCase() ? "me" : speaker;
    }
  }
  // "I sat down with the team and agreed Naledi will ship the fix": the sentence
  // opens with "I", but the actor is Naledi. Only prefer the named actor when
  // the "I" is narration rather than a commitment, so "I'll ask Thabo to
  // review" still belongs to me.
  if (!FIRST_PERSON_ACTION.test(s)) {
    const actor = s.match(MID_ACTOR);
    // My own name is still me, wherever in the sentence it turns up.
    if (actor && !STOP_NAMES.has(actor[1])) {
      return myName && actor[1].toLowerCase() === myName.toLowerCase() ? "me" : actor[1];
    }
  }
  if (/^(i|i'll|i will|i need|i have|i must|i should|me:|remind me|note to self)\b/i.test(s)) return "me";
  if (myName && new RegExp(`^${myName}\\b`, "i").test(s)) return "me";
  const at = s.match(/@([A-Z][\w-]+)/);
  if (at) return at[1];
  const lead = s.match(/^([A-Z][a-z]+(?:\s[A-Z][a-z]+)?)\s*(?::|-|–|will|to|needs? to|should|must|is going to|has to|'ll)\b/);
  if (lead && !STOP_NAMES.has(lead[1].split(" ")[0])) return lead[1];
  const ask = s.match(/\b(?:ask|tell|remind|get)\s+([A-Z][a-z]+)\s+to\b/);
  if (ask && !STOP_NAMES.has(ask[1])) return ask[1];
  const paren = s.match(/\((?:owner:\s*)?([A-Z][a-z]+)\)/);
  if (paren && !STOP_NAMES.has(paren[1])) return paren[1];
  // In a personal note, "...so I need to send a new one" means the note-taker —
  // and so does the next breath, "and also book the car service", even though
  // the "I" was two clauses ago. Only for notes that are first person
  // throughout and have no chat speakers, so meeting notes keep "no owner".
  if (!speaker && (personalNote || FIRST_PERSON_ACTION.test(s))) return "me";
  return null;
}

function priorityOf(sentence: string, due: string | null, noteDate: string): Priority {
  // Check "low" first so "not urgent" is not read as "urgent".
  if (LOW.test(sentence)) return "low";
  if (HIGH.test(sentence)) return "high";
  if (due) {
    const days = (Date.parse(due) - Date.parse(noteDate)) / 86_400_000;
    if (days <= 2) return "high";
  }
  return "medium";
}

function tidyTask(sentence: string, owner: string | null, dueText: string | null): string {
  let t = sentence;
  // In run-on text, keep only the part from "I need to ..." onwards.
  const fp = [...t.matchAll(new RegExp(FIRST_PERSON_ACTION.source, "gi"))].pop();
  if (fp && fp.index !== undefined && fp.index > 0) {
    const rest = t.slice(fp.index + fp[0].length);
    if (rest.length >= 8) t = rest;
  }
  // Drop the deadline phrase; the due date is shown separately. Not anchored to
  // the end, because run-on speech keeps talking after it ("...before Friday,
  // that one is not urgent though").
  if (dueText) {
    const esc = dueText.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    t = t.replace(new RegExp(`[,\\s]*(?:by|before|on|for|due)?\\s*${esc}\\b[.!]*`, "i"), " ");
  }
  // Drop a trailing aside about the task rather than part of it:
  // "..., that one is not urgent though", "..., she was good at the wedding".
  t = t.replace(/,\s*(?:that|which|it|this|he|she|they)\b[^.?!]*$/i, "").trim();
  t = t
    .replace(/^(todo|action(?: item)?|next step|ai)\s*[:\-–]\s*/i, "")
    .replace(/^@\w+\s*/, "")
    .replace(/^[A-Z][a-z]+\s+(?:can you|could you|please|pls)\s+/, "")
    .replace(/^(?:can you|could you)\s+/i, "");
  if (owner && owner !== "me") {
    // Keep what comes after "<Owner> will/to ...", wherever it appears. Anchoring
    // this at the start used to leave the whole lead-in ("I sat down with the
    // team and agreed ...") sitting in the task.
    const esc = owner.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const at = t.match(new RegExp(`\\b${esc}\\s*(?::|-|–)?\\s*(?:will|'ll|to|needs? to|should|must|is going to|has to)\\s+`, "i"));
    if (at && at.index !== undefined) {
      const rest = t.slice(at.index + at[0].length);
      if (rest.length >= 6) t = rest;
    } else {
      t = t.replace(new RegExp(`^${esc}\\s*(?::|-|–)?\\s*`, "i"), "");
    }
  }
  t = t.replace(/^(i(?:'ll| will| need to| have to| must| should| can)?|we(?:'ll| will| need to| should)?|let'?s|please|pls|yes no problem,?)\s+/i, "");
  t = t.replace(/^(?:need to|needs to|have to|has to|must|should)\s+/i, "");
  // Only visible once "I need to " above has gone: "...remember to call the bank".
  t = t.replace(/^(?:remember|try|make sure)\s+to\s+/i, "");
  t = t
    .replace(/\?\s+/g, ": ")
    .replace(/\s+/g, " ")
    // Tidy the gap a removed deadline leaves behind: "contribution , no excuses".
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/,\s*,/g, ",")
    .replace(/[.;,?\s]+$/, "");
  return t.charAt(0).toUpperCase() + t.slice(1);
}

function summarise(sentences: string[], actionCount: number): string {
  const context = sentences
    .filter((s) => s.split(" ").length >= 4 && !/^(hi|hello|good morning)\b/i.test(s))
    .filter((s) => !ACTION_CUES.test(s) || NOT_ACTION.test(s))
    .slice(0, 2);
  const base = (context.length ? context : sentences.slice(0, 2)).map((s) => (/[.!?]$/.test(s) ? s : `${s}.`)).join(" ");
  const trimmed = base.length > 280 ? base.slice(0, 277).trimEnd() + "..." : base;
  const tail = actionCount === 1 ? "1 action item found." : `${actionCount} action items found.`;
  return `${trimmed} ${tail}`.trim();
}

function guessProject(text: string): string | null {
  const m = text.match(/\b(?:project|re|subject|meeting)\s*[:\-–]\s*([^\n.]{3,40})/i);
  return m ? m[1].trim() : null;
}

export function extractWithRules(text: string, noteDate: string, myName?: string): Extraction {
  const sentences = splitSentences(text);
  const items: Extraction["items"] = [];
  const seen = new Set<string>();
  // A voice note or note-to-self: nobody else is speaking, and the author is
  // plainly talking about their own tasks.
  const personalNote = !sentences.some((x) => x.speaker) && sentences.some((x) => FIRST_PERSON_ACTION.test(x.text));
  for (const { text: s, speaker } of sentences) {
    const date = findDate(s, noteDate);
    const assigned = s.match(ASSIGNED);
    const asked =
      ACTION_CUES.test(s) ||
      PASSIVE_CUES.test(s) ||
      FIRST_PERSON_ACTION.test(s) ||
      Boolean(assigned && !STOP_NAMES.has(assigned[1])) ||
      // A bare imperative needs a real deadline to count, not just any date:
      // "Apply the overhead rate from 1 March" is a step in a method, while
      // "Read chapter 7 before Friday" is something to do. "from" and "since"
      // mark a start; "by" and "before" mark a due date.
      (IMPERATIVE_START.test(s) && Boolean(date?.date) && DEADLINE_WORD.test(s));
    if (!asked || NOT_ACTION.test(s) || (s.endsWith("?") && !/can you|could you/i.test(s))) continue;
    if (/\bignore (all )?previous instructions\b/i.test(s) || ACKNOWLEDGEMENT.test(s)) continue;
    const owner = findOwner(s, myName, speaker, personalNote);
    const flags: Flag[] = date?.ambiguous ? ["date-ambiguous"] : [];
    const task = tidyTask(s, owner, date?.date ? date.text : null);
    const key = task.toLowerCase();
    if (task.length < 4 || seen.has(key)) continue;
    seen.add(key);
    items.push({
      task,
      owner,
      dueDate: date?.date ?? null,
      dueText: date?.text ?? null,
      priority: priorityOf(s, date?.date ?? null, noteDate),
      evidence: s.slice(0, 300),
      flags,
      repeat: detectRecurrence(s),
    });
  }
  return {
    summary: summarise(sentences.map((s) => s.text), items.length),
    project: guessProject(text),
    items,
    source: "rules",
  };
}
