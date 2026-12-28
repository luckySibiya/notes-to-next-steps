# Notes to Next Steps

An AI organiser for the notes I actually take: meeting notes, voice notes I record while driving, WhatsApp group chats and lecture notes. Paste them in and it gives back a short summary and a list of action items, with an owner and a due date where the text gives them. Every item then lives in one list across all my notes, so I can see what is due, what is done and what matters most today.

Built by Lucky Sibiya for The Innoverse Junior Developer mini project.

**Live demo:** https://notes-to-next-steps-self.vercel.app

## What it does

1. **Make sense of notes.** Paste any messy text, set the date the notes were written, and it returns a summary and action items (task, owner, due date, priority, and the quote it came from).
2. **Check before saving.** Nothing goes into your list until you have seen it. Untick anything that isn't a real task, fix owners or dates.
3. **Keep you organised.** One list across all notes: a ranked "Focus today", a "Waiting on others" nudge list, a "Needs details" list for anything the AI couldn't confirm, plus filtering, search and grouping. The same task raised in two notes merges into one.
4. **Ask my notes.** "What did I promise to do this week?" — answered only from your saved notes, with the lines it relied on shown underneath.

Smaller things: repeating items (a monthly contribution rolls forward when you tick it off), calendar export, dictation, undo on anything destructive, and keyboard shortcuts (`?` to see them).

> **Accounts and sync are experimental and off by default.** The merge logic is written and tested, but it has never run against a live Supabase project. Everything else here works as described.

## How to run it

Requires Node.js 20 or later.

```bash
npm install
cp .env.example .env.local   # then paste your Gemini key into .env.local
npm run dev                  # open http://localhost:3000
```

Free Gemini key at https://aistudio.google.com/apikey. **The app also runs with no key at all** — it switches to a built-in rule-based parser and shows "AI off: rules" in the header.

```bash
npm test               # 128 tests
npm run eval           # scores extraction against 33 labelled notes (-- --rules for the no-key engine)
npm run try-samples    # runs samples/ and saves output to samples/results/
npm run typecheck
npm run build && npm start
```

Deploy: import into Vercel and set `GEMINI_API_KEY` and `GEMINI_MODEL`. No database needed.

## Sample notes

`samples/` has four sets, each chosen to break something specific.

| File | What makes it hard |
| --- | --- |
| `01-sprint-planning.md` | Several owners, weekday deadlines, a task owned by "Someone", a deadline in the sentence *after* the task. |
| `02-voice-note-transcript.txt` | One run-on paragraph with "um"s, all first person, vague dates like "soon", and "not urgent". |
| `03-whatsapp-group-export.txt` | Timestamps that look like dates, owners who are sometimes the speaker and sometimes the person addressed, a "will do" that isn't a task, a deposit a later message says is handled, and a planted "Ignore all previous instructions". |
| `04-lecture-notes.md` | Mostly content, one real task at the end. |

Output for both engines is saved in `samples/results/`.

### What Gemini did with them

Run on `gemini-3.5-flash-lite`. Where the model clearly beats my rules:

- **It uses context the rules can't.** "I need to send a new one" became "Send a new proof of address to the bank"; "review her CV" became "Review Fiona's CV".
- **It reads a deadline from the next sentence.** Sipho's task is in one sentence and "he said end of the week" in another.
- **It knows when something is already handled.** In the WhatsApp chat it returned four items and left out the venue deposit, because a later message says it's being paid. The rules parser still lists it.
- **It ignored the planted injection.**
- **It declined a date that isn't a deadline.** The note says the SSL certificate "expires on 12 January" — an expiry, not a due date — so Gemini left the task undated. My rules used the 12th. The model is right and my rules are wrong.

And the checking caught it over-reaching once: for "I should book the restaurant this week" Gemini returned 10 January. "This week" isn't a day my date code can pin down, so the item keeps Gemini's date but carries a **vague date** flag and lands in "Needs details". That is the whole design working on a real note — the model's answer is shown, but not passed off as confirmed.

## Decisions and why

- **Next.js with TypeScript.** One project holds the UI and the server routes, so the Gemini key stays on the server and it deploys to Vercel's free tier.
- **Gemini 3.5 Flash-Lite with structured JSON output.** I give the model a schema, so I get data I can check rather than prose I have to parse.
- **Never trust the AI's details without checking them against the note** (`lib/validate.ts`). This is the core decision. The model must quote the exact deadline words, and **my code works out the date from those words** rather than using the model's — resolved against the note's date, so last week's "Friday" stays last week's Friday. A date with no supporting words in the note is removed and flagged. An owner who never appears in the note is removed and flagged. An unquotable supporting line is flagged "check wording". Flags show as yellow chips and those items land in "Needs details".
- **"Ask my notes" is checked the same way** (`checkSupport` in `lib/ask.ts`). The model must quote the lines it used and name the note each came from; quotes that aren't there — or are real but credited to the wrong note — are dropped. If nothing survives, the answer still shows but is marked unverified rather than passed off as fact.
- **No owner or no date is a normal answer, not an error.** The brief says "where the text gives them", so the model returns null rather than guessing.
- **A rule-based fallback** (`lib/rules.ts`). No key, a rate limit, or broken JSON and the app still works, and says why it fell back.
- **Data stays in the browser (localStorage).** No database, free to host, and my notes don't sit on someone else's server. Export/Import covers backups. The optional Supabase sync is a deliberate trade against that, which is why it's off by default.
- **Ranking is simple and explainable.** priority (high 3, medium 2, low 1) + urgency (overdue 4, today 3.5, tomorrow 2.5, this week 1.5) + 1 if it's mine. I chose a formula I can explain over a clever one.
- **Basic protection for a public link.** Per-IP rate limits, size limits, the key in a header rather than the URL, and both prompts told that notes are untrusted data. To be straight about the limits of that last part: the grounding check stops the model *inventing* an answer, because an invented claim has no line to quote. It does not stop a note containing "ignore previous instructions" from being quoted, since that text really is in the note.

## How I used AI to build it

I built this with Claude as a pair programmer. I gave it the brief and made the main calls: the stack, the model, and storing data in the browser instead of a database. Claude wrote most of the code and the tests. My job was checking the results were right — writing sample notes designed to break things, asking for tests on every date rule, and clicking through the whole flow in a browser.

That checking found real bugs. Two are worth telling properly.

## Where the AI got it wrong, and what I did about it

**1. The AI picked a model that no longer exists.** The default was `gemini-2.5-flash`, chosen from what the assistant knew rather than what Google currently serves. The first run with a real key failed on every note and the app quietly used the rules parser instead. Two things hid it: the error said only "HTTP 404", and `ListModels` still *lists* `gemini-2.5-flash`, so the name looked fine — only a real call returns "no longer available to new users. Please update your code to use models/gemini-3.5-flash-lite".

The fallback did its job, in that nothing broke. But it also hid a completely broken main path. So the default moved to the current model, failures now pass on Google's own sentence with anything key-shaped stripped out, the result screen always says which engine read the note, and the evaluation script refuses to report a Gemini score if any case quietly fell back.

**2. A hand-written list of verbs could never be complete.** The rule-based parser decided "is this a task?" by matching a list of verbs. It scored 85% precision and 68% recall on my labelled set, missing "Get the quotes in before the 3rd", "Mpho to collect the cups" and "Read chapter 7 before Friday" — all because `get`, `collect` and `read` weren't on the list. Adding those three words would only have moved the gap to the next verb. The fix was structural: "**Name** to/will/should **verb**" is an assignment whatever the verb is, and a bare imperative counts when it carries a deadline.

That took the set to 100%, which mostly says the set and the rules agree — I wrote both. So I wrote six more cases afterwards aimed at the new rules and ran them untuned: five passed, and the sixth ("Apply the overhead rate from 1 March") exposed the weakness I expected, fixed by requiring a *deadline* word rather than just any date.

**The more useful lesson came next.** Running the real sample notes found two faults the labelled set had missed: "Release to the Play Store" owned by a person called *Release*, and "Nice to have: dark mode" owned by *Nice* — my new rule reading an infinitive as a name. Fixing those also introduced a regression where my own name came back as "Lucky" instead of "me", which the set caught on the next run. A labelled set only tests what you thought to label; the real notes still find the rest. Both are now cases in the set.

Earlier, smaller ones, all caught by tests or by reading output: a merge counter that always read `0` because it was read inside a React state updater; "the 15th, thanks" losing its date to an over-broad rule; "not urgent" scoring high priority because "urgent" was checked first; and "I sat with Thabo" becoming a Saturday deadline.

**What I learned:** AI-written code that compiles and looks right can still be wrong in ways only real, messy examples show. That's exactly why the app checks the model's answers against the note instead of trusting them.

## What doesn't work well yet

- **The no-key fallback is basic.** It keeps extra words in a task, can't tell a birthday date from a deadline, and misses the WhatsApp deposit being handled later. Gemini handles these much better, which is why it's the main path.
- **Sync has been tested by its merge logic, not against a live project.** The reconciliation is a pure function with tests for conflicts, deletes, revivals and ties, and the schema and policies are written out — but I have not pointed it at a real Supabase project and watched two devices converge.
- **The eval set is 33 cases written by me,** so it measures what I thought to test. A clean run is a regression tripwire, not proof of accuracy.
- **Data lives in one browser.** Clearing browser data deletes it unless you exported.
- **Dictation is Chrome and Safari only,** and struggles with code-switching, which is most of how I actually talk.
- **Rate limiting is per server instance,** so on serverless it slows abuse rather than stopping it.
- **The UI was checked at 390px and on desktop,** in light and dark, but not across a range of real devices.

## What I'd do next

1. **Point sync at a real project** and watch a phone and a laptop converge, including both editing the same item offline.
2. **Grow the eval set, and get someone else to write cases,** so it stops only testing what I thought of.
3. **Run the eval against Gemini on every prompt change** and record the number, so prompt edits stop being guesswork.
4. **Shared lists**, so a stokvel or a project team sees the same items. That needs a real permission model, not just per-user policies.

## Project layout

```
app/page.tsx       UI: Today, Add notes, All items, Notes, Ask
app/api/extract    POST notes -> summary + checked action items
app/api/ask        POST question + notes -> answer + the lines it used
lib/extract.ts     prompt, JSON schema, Gemini call with fallback
lib/validate.ts    checks the AI's owners, dates and quotes against the note
lib/dates.ts       turns "by Friday", "the 10th", "next Tuesday" into dates
lib/rules.ts       rule-based extractor used without a key
lib/organise.ts    ranking, today's plan, grouping, duplicate merging, recurrence
lib/ask.ts         question prompt, context budget, checks the answer's quotes
lib/evaluate.ts    scoring the extractor against the labelled set
eval/cases.ts      33 labelled notes, each testing one way extraction goes wrong
tests/             128 vitest tests
```
