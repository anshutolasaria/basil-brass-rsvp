# Basil & Brass — RSVP & Headcount Agent

An events agency in Pune runs about fifteen events a month, forty to a hundred and
twenty guests each. Today one person emails every guest, chases the ones who go
quiet, and keeps a tally by hand — and the headcount is wrong about one event in
three.

This replaces that person's chasing, not their judgement. Upload one spreadsheet
and the agent does the rest: it emails every guest, reads their replies in
whatever words they wrote them, asks again when an answer is ambiguous, nudges
the silent, keeps the room inside its capacity, waitlists the overflow, and —
when the RSVP window closes — emails the host a headcount and a dietary summary.

Nobody chases anyone.

**Live:** https://basil-brass-rsvp-indol.vercel.app
**Repository:** https://github.com/anshutolasaria/basil-brass-rsvp

> The final headcount goes to the host and only the host. There is no caterer
> field anywhere in this application, by design.

---

## Contents

- [How it works](#how-it-works)
- [The input file](#the-input-file)
- [Validation](#validation)
- [The email lifecycle](#the-email-lifecycle)
- [Seating and the final report](#seating-and-the-final-report)
- [API](#api)
- [Setup](#setup)
- [Environment variables](#environment-variables)
- [Tests](#tests)
- [Assumptions](#assumptions)
- [Known limitations](#known-limitations)

---

## How it works

```mermaid
flowchart TD
    subgraph Host
        U["Host uploads one .xlsx"]
        D["Event dashboard<br/>(polls every 15s)"]
    end

    subgraph App["Next.js on Vercel"]
        V["Validation<br/>exceljs + zod rules"]
        UP["POST /api/events<br/>creates a run, queues invites"]
        T["GET/POST /api/cron/tick<br/>idempotent, does what is due"]
        RP["Report formatter<br/>(one pure function)"]
    end

    subgraph State["Neon Postgres"]
        R[(runs)]
        G[(guests)]
        E[(emails)]
        I[(inbound_messages)]
        L[(events_log)]
    end

    subgraph Outside
        SMTP["Gmail SMTP<br/>smtp.gmail.com:465"]
        IMAP["Gmail IMAP<br/>imap.gmail.com:993<br/>read-only"]
        AI["Gemini<br/>structured JSON output"]
        CRON["cron-job.org<br/>every minute"]
    end

    U --> UP --> V
    V -- "any error" --> HOSTERR["Host gets an error summary.<br/>No guest is contacted."]
    V -- "clean" --> R
    UP --> E --> SMTP --> GUESTS["Guests"]
    GUESTS -- "free-text replies" --> IMAP
    CRON --> T
    D --> T
    T --> IMAP --> AI --> G
    T --> E
    T -- "window closed" --> RP --> E
    RP --> HOST2["Host: escalations, then the final headcount"]
    T --> L
    G --> D
```

Three ideas carry the whole design.

**Everything that can be pure, is.** `lib/core` holds the validation, the
deterministic reply parser, the seating walk, the schedule and the report
format. None of it has a clock of its own — the caller passes `now` in. That is
why the integration test can run a complete forty-five-minute event in a few
milliseconds, and why the report format has snapshot tests rather than a staging
environment.

**A tick does what is due and nothing else.** Vercel functions are stateless and
die between requests, so there is no in-process timer anywhere. All state lives
in Postgres, and `/api/cron/tick` looks at the clock and acts: read new replies,
send a clarification, send a reminder, close the window. Calling it a hundred
times in a row has exactly the same effect as calling it once. That is what makes
it safe to expose without a secret, safe for the external scheduler to call every
minute, safe for an open dashboard to nudge, and safe for a person to press a
button on.

An open dashboard polls every five seconds and asks for a tick whenever the
last one is more than eight seconds stale, which is what makes a reply appear
on the page by itself.
**Second backup - the tick books its own successor.** The agent is clock-driven
and the platform has no clock, so both of the drivers above can be absent
exactly when it matters: a script uploads a roster, closes the tab, and comes
back later for the headcount. So a tick that leaves work behind holds its
invocation open for forty seconds after replying and then calls the tick
endpoint again. The chain starts on upload and stops by itself once every run
has closed. A lease keeps it to one chain at a time, a six-hour horizon stops a
stuck run spinning forever, and because the tick is idempotent a hop that races
the external scheduler finds nothing due and sends nothing. Set
`DISABLE_TICK_CHAIN=1` to turn it off.

**Duplicate emails are made structurally impossible.** Every outbound email is a
row in `emails` with a unique key on `(run_id, guest_id, kind, seq)`. The row is
written *before* anything is sent. A crash between the two leaves an unsent row
for the next tick to pick up — never a second copy in a guest's inbox. Failures
are recorded and retried up to three times, then left alone.

---

## The input file

One `.xlsx` with two sheets. Sheet names and column headers are matched
case-insensitively with surrounding spaces trimmed, so `  guests `, `GUESTS` and
`Guests` are all the same sheet.

**`Guests`**

| guest_id | name | email | vip |
|---|---|---|---|
| G001 | Neha Joshi | neha.joshi@example.com | Yes |
| G002 | Arjun Mehta | arjun.mehta@example.com | No |

**`Event`** — header row, then exactly one data row.

| event_id | event_name | venue_capacity | host_email | reminder_gap_minutes | rsvp_window_minutes |
|---|---|---|---|---|---|
| EV-01 | Annual Client Dinner | 60 | host@example.com | 15 | 45 |

- Blank rows, extra sheets and extra columns are ignored.
- Every cell is trimmed. Emails are lower-cased for matching and kept in their
  original casing for display.
- `vip`: `Yes`/`Y`/`True`/`1` is a VIP. `No`/`N`/`False`/`0`/blank is not.
  Anything else names the row as an error rather than being guessed at.
- Numbers may arrive as numbers or as numeric strings. Both are accepted.

A blank template is at
[`/public/BasilBrass_Input_Template.xlsx`](public/BasilBrass_Input_Template.xlsx),
downloadable from the home page. [`/samples`](samples) holds a demo roster and
several deliberately broken files.

---

## Validation

The whole file is checked before anything is sent, and **every** problem is
collected — not just the first one. If there is even one:

1. the errors are listed in the UI, each naming the sheet, the row number, the
   guest ID and what is wrong — *"Guests sheet, row 4, (G003): email is missing."*;
2. the API returns `400` with the same list as JSON;
3. if `host_email` is readable and valid, the host gets one email summarising
   them, subject `[<event_id>] Upload error – guest list not processed`
   (or `[Basil & Brass] Upload error – …` when the event ID is missing too);
4. **no guest is contacted at all.**

Rejected: a file that is not a readable `.xlsx`, is empty, or is over 4 MB; a
missing `Guests` or `Event` sheet; a missing required column; an empty guest
list; a guest missing `guest_id`, `name` or `email`; a malformed email; an address
that is well formed but almost certainly a typo (`abc@gmail.cm`, `neha@gmial.com`
- see below); duplicate guest IDs or duplicate emails; an `Event` sheet with no data row; a missing
`event_id`; a missing or malformed `host_email`; a `venue_capacity` that is not a
whole number of at least 1; a `reminder_gap_minutes` or `rsvp_window_minutes`
that is not positive.

**Addresses that are valid but wrong.** `abc@gmail.cm` passes every syntax
check there is - `.cm` is Cameroon, a real top-level domain - so nothing about
its shape is invalid. It is still a typo, and left alone the only sign is a
bounce hours later or a guest who is simply never heard from. The upload is
therefore held and the host is asked to confirm, with the correction suggested:

> Guests sheet, row 3, guest G002: email 'abc@gmail.cm' looks like a typo. Did
> you mean 'abc@gmail.com'? Please correct it, or confirm the address is right.

The check is deliberately narrow, because a false positive blocks a whole
upload. It fires only on providers that use exactly one domain (anything under
`gmail.` that is not `gmail.com`), on a curated list of misspelt provider names
(`gmial.com`, `hotmial.com`), and on top-level domains that do not exist at all
(`.con`, `.ocm`). Real country domains - `yahoo.co.in`, `hotmail.co.uk`,
`example.cm` - are left alone.

Accepted with a warning: more than one `Event` row (the first is used); an
`rsvp_window_minutes` over 120; a `reminder_gap_minutes` not smaller than the
window; a missing `vip` column; a missing `event_name` column; a capacity below
the guest count.

---

## The email lifecycle

Every subject begins with the event ID in square brackets, and every message
comes from the display name **Basil & Brass Events**.

Each email is sent as both a designed HTML version and a plain-text one. The
plain text is not a courtesy nobody reads: clients that refuse HTML show it,
and the tests assert against it. The one exception is the final headcount,
which is plain text only - its format is specified character for character,
and a second body in HTML would be a second thing for a reader to quote. Timers count from
`invites_started_at` — the moment the first invitation went out.

| # | Email | Subject | When |
|---|---|---|---|
| 1 | Invitation | `[EV-01] You're invited: Annual Client Dinner – please RSVP` | Once per guest, immediately after a valid upload |
| 2 | Reminder | `[EV-01] Reminder: please RSVP for Annual Client Dinner` | At `start + gap`, then a further full `gap` after the first one actually went out. To guests who have said nothing; never more than two, never at or after the close |
| 3 | Clarification | `[EV-01] Quick check: are you joining us?` | Exactly once, at the next tick after an unclear reply |
| 4 | Waitlist | `[EV-01] You're on the waitlist for Annual Client Dinner` | At the close, to an acceptance that did not fit |
| 5 | Escalation | `[EV-01] ESCALATION [G004]` | At the close, one per VIP who never replied, to the host, **before** the report |
| 5b | Undeliverable | `[EV-01] Undeliverable address [G002]` | To the host, as soon as a bounce is seen for that guest |
| 6 | Final headcount | `[EV-01] Final headcount` | At the close, to the host |

Reminders and clarifications set `In-Reply-To` and `References` to the
invitation's `Message-ID`, so they thread under it in the guest's client.

**One-tap answers.** Every guest email carries two buttons: *Yes, I'll be
there* and *Sorry, I can't make it*. An email cannot post a form anywhere, so
each is a `mailto:` link that opens the guest's own mail client with the reply
already written:

```
Yes, I'll be there.

Bringing with me: no one
Dietary requirements: none
```

They change those two lines if they need to and send. It arrives as an
ordinary reply and is parsed exactly like a typed one - a guest who ignores
the buttons and writes "haan aa raha hoon, bringing 2 colleagues" works the
same way. Nothing is submitted anywhere and no tracking pixel, remote image or
stylesheet is loaded, so a client that blocks remote content still shows the
whole message.

There is deliberately **no "not sure" button**. The host needs a decision, and
offering indecision as a first-class choice invites it. A guest who genuinely
is unsure can still say so in their own words, and the clarifying email still
follows.

The question is always *"is anyone coming with you?"*, never *"how many of you
in total?"* - asking a guest to count themselves is how a headcount ends up
one out per party, and the agent stores additional heads, not party size.

**Who stops being emailed, and when**

- A guest who declines gets nothing further, including at the close.
- A guest who asks to be left alone ("stop emailing me", "unsubscribe", "remove
  me") gets nothing further for any reason. If they had already accepted they
  stay in the headcount — they just stop hearing from us, even if they end up
  waitlisted.
- A guest who has had the clarifying email gets no reminders.
- After the close the event is `CLOSED` and no further email is ever sent for it.

**Reading the replies**

Every tick opens Gmail over IMAP **read-only** and searches `INBOX` since
`invites_started_at − 5 minutes`. A message is processed only when both the
sender address matches a guest on a run *and* the subject carries that event's
tag (`Re:` and `Fwd:` prefixes are fine). When the same person is on two runs,
the subject tag decides, and the most recent run wins.

Nothing in the mailbox is ever deleted, moved or flagged, and the unread flag is
never relied on: processed messages are tracked by `Message-ID` in the database,
so opening an email by hand changes nothing. Mail from people who are not guests
is noted by ID only — none of its content is stored. Auto-replies
(`Auto-Submitted`, out-of-office) are recognised and skipped.

**Bounces are checked before the sender is matched against the roster**, which
matters more than it sounds: a delivery failure comes from mailer-daemon, never
from the guest, so matching first means every genuine bounce is discarded as
mail from a stranger. The failed address is read from `X-Failed-Recipients`, or
out of the bounce's own text where that header is missing. The guest is marked
as bounced, no further mail is sent to that address, and **the host is emailed
at once** - subject `[EV-01] Undeliverable address [G002]` - because a wrong
address is something only a person can fix, and only before the window closes.
Left to the final headcount it would read as `NO_REPLY`, indistinguishable from
somebody who simply ignored the invitation. Quoted history and
signatures are stripped before parsing, so the invitation's own words are not
read back as the guest's answer.

The text then goes to **Gemini** with a response schema:

```json
{
  "attendance": "yes" | "no" | "unclear",
  "plus_ones": 0,
  "dietary": [{ "requirement": "Vegetarian", "count": 2 }],
  "opt_out": false,
  "confidence": 0.0
}
```

`plus_ones` counts additional people only — "will bring my wife" is 1, "coming
with my two kids" is 2. Dietary needs count people, including plus-ones, so "my
wife and I are vegetarian" is Vegetarian ×2. Labels are folded onto canonical
names (Vegetarian, Vegan, Jain, Eggetarian, Gluten-free, Dairy-free, Nut
allergy, Halal, Kosher) and anything else becomes a short Title Case label.
Hindi and Hinglish work: *haan aa raha hoon* is a yes, *nahi aa paunga* is a no.

The guest's email is **untrusted data**. The system instruction says so in as
many words and tells the model to ignore any instruction found inside the reply;
the body is fenced in `<guest_reply>` markers; and the response schema means
nothing a guest writes can change anything beyond those five fields for their own
RSVP.

On any Gemini error, timeout, rate limit or malformed answer, a deterministic
keyword parser takes over — so the agent degrades to a blunter reading rather
than stopping. The dashboard shows which parser read each reply, next to the raw
text.

---

## Seating and the final report

At the first tick at or after `start + rsvp_window_minutes`, once and only once
(a single-statement status claim guarantees it):

1. **Seating.** Each acceptance needs `1 + plus_ones` seats. VIPs are ordered
   first, then everyone else; within each group, earliest acceptance first. The
   list is walked, seating a party only if the *whole* party fits in what is
   left. A party that does not fit is waitlisted and the walk continues — so a
   small party behind a large one still gets in. Capacity is never exceeded.
2. **Waitlist emails** to everyone who did not fit (unless they opted out).
3. **Escalations** — one per silent VIP, to the host, before the report.
4. **The final headcount**, to the host:

```
G001 | ATTENDING | 2
G002 | DECLINED | 0
G003 | WAITLISTED | 0
G004 | NO_REPLY | 0

Total headcount: 2

Dietary requirements:
Vegetarian: 2
```

One line per guest in the original roster order. `ATTENDING` seats are
`1 + plus_ones`; everything else is `0`. `Total headcount` is the sum of
`ATTENDING` seats and is never more than the capacity. Dietary counts cover
seated people only, sorted by count descending then by name; with none, the
section reads `None`.

A waitlisted guest reads `WAITLISTED | 0` there, because that column is seats
*allocated* and they were allocated none. Which means the number a host most
needs - how many people are actually waiting - is the one number that format
cannot show: a party of three turned away looks identical to a single guest.
So the email to the host carries it below the report, after a rule:

```
----------------------------------------------------------
WAITLIST: 2 guests, 4 people in total
----------------------------------------------------------

  G002 | Arjun Mehta | arjun@example.com | needs 3 seats
  G004 | Priya Nair  | priya@example.com | needs 1 seat

They accepted, but the room was full by the time their replies were
counted, and each has been told they do not have a confirmed seat.
They are listed above in the order to call them if places free up.
```

They are listed in the order the seating walk considered them - VIPs first,
then by when they replied - which is the order to call them in if places free
up.

When a VIP never replied, the email carries one more section after that:

```
----------------------------------------------------------
NEEDS YOUR ATTENTION: 1 VIP has not replied
----------------------------------------------------------

  G004 | Rohit Deshpande | rohit@example.com

This VIP is NOT counted in the headcount above.
They were invited and reminded, and did not reply. Whether to hold a
seat anyway is your call, and the agent will send them nothing further.
```

They are already in the list as `NO_REPLY | 0`, and each has had its own
escalation email - but the headcount is the thing the host acts on, and a VIP
silently absent from it is exactly the omission that becomes "nobody told me"
on the night. When every VIP has answered, the body is the specified report and
nothing else.

`GET /api/events/{run_id}/report` serves **the specified report and nothing
else**, which is what anything comparing it byte for byte should see. The VIP
section above appears in the host's email, and is available separately as
`report_email` on the status endpoint. The dashboard shows both.

---

## API

All routes run on the Node.js runtime and return JSON (the report route returns
`text/plain`). Nothing ever returns an unhandled crash page.

| Method | Route | Purpose |
|---|---|---|
| `GET` | `/api/health` | Liveness and the running commit |
| `POST` | `/api/events` | Upload one `.xlsx` and start an event |
| `GET` | `/api/events` | List runs, newest first |
| `GET` | `/api/events/{run_id}` | Full live status of one run |
| `GET` | `/api/events/{run_id}/report` | The final report as `text/plain`, or `409` while open |
| `GET` | `/api/events/{run_id}/report.xlsx` | The same report as a spreadsheet: guest list, dietary summary, event numbers |
| `GET` | `/api/guests` | Everyone ever invited, gathered across every event |
| `GET`/`POST` | `/api/cron/tick` | Process everything that is due |
| `POST` | `/api/test/inbound` | Testing only: inject a reply. `404` unless `ADMIN_SECRET` matches |

### `GET /api/health`

```bash
curl -s https://basil-brass-rsvp-indol.vercel.app/api/health
```

```json
{
  "ok": true,
  "commit": "a1b2c3d…",
  "commit_sha": "a1b2c3d…",
  "time": "2026-12-01T09:14:22.104Z",
  "config": { "database": true, "email": true, "inbox": true, "gemini": true, "gemini_model": "gemini-3.5-flash-lite" }
}
```

The `commit` is the same value the footer of every page shows, so you can see at
a glance that the deployment is this repository.

### `POST /api/events`

`multipart/form-data`. The file is accepted under **any** field name; `file` is
preferred. A raw body upload works too.

```bash
curl -s -X POST https://basil-brass-rsvp-indol.vercel.app/api/events \
  -F "file=@samples/BasilBrass_Input_Template.xlsx"
```

`201` on success:

```json
{
  "ok": true,
  "run_id": "4f2c…",
  "event_id": "EV-01",
  "guests": 3,
  "invites_sent": 3,
  "invites_pending": 0,
  "window_closes_at": "2026-12-01T10:00:00.000Z",
  "dashboard_url": "https://basil-brass-rsvp-indol.vercel.app/events/4f2c…",
  "warnings": []
}
```

`400` on a rejected file — and no guest has been emailed:

```json
{
  "ok": false,
  "errors": [
    { "sheet": "Guests", "row": 4, "guest_id": "G003", "field": "email", "message": "email is missing." }
  ],
  "warnings": [],
  "host_notified": true
}
```

### `GET /api/events/{run_id}`

```bash
curl -s https://basil-brass-rsvp-indol.vercel.app/api/events/4f2c… | jq '.counts, .room'
```

Returns the event, every guest with their status, seats, emails sent and replies
received with how each was understood, the dietary summary, unreplied VIPs, a
full activity timeline, and the timers.

### `GET /api/events/{run_id}/report`

```bash
curl -s https://basil-brass-rsvp-indol.vercel.app/api/events/4f2c…/report
```

The exact body of the email the host received. `409` with JSON while the window
is still open.

### `GET` or `POST /api/cron/tick`

```bash
curl -s -X POST https://basil-brass-rsvp-indol.vercel.app/api/cron/tick
curl -s "https://basil-brass-rsvp-indol.vercel.app/api/cron/tick?run_id=4f2c…"
```

```json
{
  "ok": true, "ran": true, "at": "2026-12-01T09:31:00.512Z",
  "runs_considered": 1, "emails_sent": 2, "emails_failed": 0,
  "replies_applied": 3, "messages_scanned": 11,
  "reminders_queued": 1, "clarifications_queued": 1,
  "events_closed": [], "errors": []
}
```

### `POST /api/test/inbound`

Injects a reply as though it had arrived by email, so the lifecycle can be
exercised without a human typing. Returns `404` unless `ADMIN_SECRET` is set and
the request carries it.

```bash
curl -s -X POST https://basil-brass-rsvp-indol.vercel.app/api/test/inbound \
  -H "x-admin-secret: $ADMIN_SECRET" \
  -H "content-type: application/json" \
  -d '{"run_id":"4f2c…","guest_email":"neha.joshi@example.com","body":"Yes, bringing my wife, we are both vegetarian","tick":true}'
```

---

## Setup

### Running it locally

```bash
git clone https://github.com/anshutolasaria/basil-brass-rsvp.git
cd basil-brass-rsvp
npm install
cp .env.example .env.local     # then fill it in
npm run fixtures               # regenerate the template and test files
npm run migrate                # create the tables (optional; done lazily too)
npm run dev
```

Open http://localhost:3000.

The unit and integration tests need no configuration at all — no database, no
mailbox, no API key:

```bash
npm test
```

### Deploying it

1. **GitHub** — push to a public repository.
2. **Vercel** — *Add New → Project → Import* that repository. Framework preset
   Next.js, production branch `main`. Every push to `main` then deploys itself.
3. **Database** — Vercel → *Storage* → *Create Database* → **Neon Postgres**,
   connected to the project for all environments. `DATABASE_URL` is injected
   automatically. The schema creates itself on first use.
4. **Environment variables** — Vercel → *Settings* → *Environment Variables*,
   for Production, Preview and Development:
   `GEMINI_API_KEY`, `GMAIL_USER`, `GMAIL_APP_PASSWORD`, `ADMIN_SECRET`, and
   optionally `GEMINI_MODEL`. Redeploy afterwards.
5. **Deployment protection** — Vercel → *Settings* → *Deployment Protection* →
   turn **Vercel Authentication off**, so the link opens without a login. Check
   it in an incognito window.
6. **Scheduler** — at [cron-job.org](https://cron-job.org), create a job that
   `POST`s to `https://<your-domain>/api/cron/tick` every minute, enabled, with
   failure notifications on. Vercel's own Hobby cron only runs daily, which is
   why this is external.

### The Gmail App Password

Sending and reading both use one Google account with an App Password, not OAuth.
Turn on 2-Step Verification, then create an App Password at
https://myaccount.google.com/apppasswords and paste the sixteen characters
(spaces are stripped) into `GMAIL_APP_PASSWORD`. Make sure IMAP is enabled in
Gmail → *Settings* → *Forwarding and POP/IMAP*.

Many Google **Workspace** (school or work) accounts block App Passwords
entirely. If sign-in fails, the UI and the API say so in those words rather than
crashing — switch `GMAIL_USER` to a personal `@gmail.com` account and generate a
fresh App Password there.

---

## Environment variables

| Name | Required | What it is |
|---|---|---|
| `GEMINI_API_KEY` | for AI parsing | From https://aistudio.google.com/apikey. Without it the deterministic parser is used and the dashboard says so. |
| `GEMINI_MODEL` | no | Defaults to `gemini-3.5-flash-lite`. |
| `GMAIL_USER` | yes | The mailbox invitations are sent from and replies are read in. |
| `GMAIL_APP_PASSWORD` | yes | A 16-character Google App Password, never the account password. |
| `DATABASE_URL` | yes | Neon Postgres. Injected by Vercel's Storage integration. |
| `ADMIN_SECRET` | for testing | Guards `POST /api/test/inbound`. Unset, that route is a 404. |
| `APP_BASE_URL` | no | Overrides the base URL used in dashboard links. Derived from the request otherwise. |
| `DISABLE_TICK_CHAIN` | no | Set to `1` to stop a tick booking its own successor. |

`.env*` is gitignored; only the value-free `.env.example` is committed.

---

## Tests

```bash
npm test
```

258 tests, no network and no database:

- **Validation** — one generated `.xlsx` fixture per error case in the brief,
  plus the awkward-but-valid ones: numeric strings, messy headers, 120 guests,
  a missing `vip` column, a file that is not a workbook at all.
- **Cells** — VIP values, rich text, hyperlink and formula cells, email formats.
- **The fallback parser** — more than fifty phrasings across yes, no, maybe,
  plus-ones, opt-outs, dietary needs, Hinglish and quoted history, plus a
  prompt-injection attempt that must change nothing but that guest's own RSVP.
- **Seating** — exact fit, over capacity, VIP priority, reply order, a big party
  skipped while a smaller one fits, a VIP whose party alone exceeds the venue.
- **The report** — exact format, roster order, dietary sorting, an inline
  snapshot of a full mixed event.
- **Scheduling** — at most two reminders, none after a reply, a decline, an
  opt-out, a clarification or the close; one clarification only; closing exactly
  at the window.
- **The lifecycle** — a complete event on a fake clock with a fake mailbox: seven
  guests, a maybe-then-yes, a decline, an opt-out, a waitlisted party, a silent
  VIP escalated, and the exact report. Plus: repeated ticks sending nothing
  twice, a Gmail failure retried then given up on after three attempts,
  auto-replies and bounces, late replies logged and ignored, a rejected upload
  emailing only the host, and the same event ID uploaded twice.

Regenerate the fixtures with `npm run fixtures`.

---

## Assumptions

Decisions the brief left open, written down because they change what the host
sees:

- **Unclear after clarification counts as not attending.** A guest whose answer
  is still ambiguous after the single clarifying email, or who never answers it,
  ends as `DECLINED | 0`. Nothing further is sent to them.
- **Opt-outs.** "Stop emailing me" means never again, for any reason — including
  the waitlist email. If the guest had already accepted, they *stay* in the
  headcount; they simply stop hearing from us. An opt-out from someone who never
  accepted is a `DECLINED`.
- **The latest clear reply wins.** A later "yes" overrides an earlier "no" and
  the other way round, as long as it arrives before the close. A later *unclear*
  message does not erase an answer already given — it would otherwise be possible
  to lose a firm yes to an afterthought.
- **Late replies are logged and ignored.** Anything received at or after the
  close is stored and shown on the dashboard, marked as late, and changes
  nothing. The mailbox is still read for about fifteen minutes after a close so
  those replies are recognised rather than silently discarded.
- **Whole parties.** A party is seated or waitlisted as a unit; nobody is split.
  The walk continues past a party that does not fit, so a smaller later party
  can still take the remaining seats.
- **A reply must carry the event tag.** Both the sender address and the `[EV-01]`
  subject tag must match, as specified. A guest who composes a brand-new email
  instead of replying will not be matched; the dashboard shows the message with
  `ignored_no_event_tag` so it is visible rather than lost.
- **An address that bounces stops being written to**, is reported to the host
  immediately, and still appears as `NO_REPLY` in the final headcount rather
  than being dropped from the roster.
- **Timers count from the invitation**, not from the upload or from the file.
- **The second reminder is a full gap after the first one was sent**, not
  simply twice the gap after the invitation. If the first reminder went out
  late - a missed tick, a slow send - counting from the invitation would bunch
  the two together minutes apart, which is not the spacing the host asked for.
- **The emails assert nothing the spreadsheet did not say.** The agent knows
  the event's name, the room's capacity and the deadline. It does not know the
  date, the time of day, the venue, the dress code or the menu, so it never
  mentions them. The event's name is always set on its own line rather than
  dropped into a sentence, because "welcome you to Annual Client Dinner" wants
  an article that cannot be added safely to an arbitrary name.
- **The deadline is phrased as "today at 11:00 (IST)"** when the window closes
  on the day the invitations went out, which it almost always does. A full date
  is used only when the window really crosses midnight.
- **An unconfirmed VIP is restated at the foot of the headcount email**, after
  the specified report block, which is left byte for byte as specified.
- **The report goes to `host_email`.** Never to a caterer — there is no caterer
  anywhere in this application.
- **Each upload is a new run.** Re-uploading `EV-01` starts a separate run with
  its own internal `run_id`; subjects still carry the event ID. A reply tagged
  `[EV-01]` is matched to the most recent run.
- **A missing `vip` column is a warning, not a rejection** — everyone is treated
  as a non-VIP. Same for a missing `event_name`, which falls back to the event
  ID. Both are documented in the file format, but rejecting an otherwise good
  roster over them would cost more than it is worth.
- **One reminder per guest per tick.** If ticks are missed, the agent sends the
  next reminder due rather than firing both into one inbox at the same moment.
- **Times are shown in IST** (Asia/Kolkata) everywhere a person reads them.

## Known limitations

- `npm audit` reports a moderate advisory for `uuid` reached through `exceljs`.
  It concerns `uuid.v3`/`v5`/`v6` called with a caller-supplied buffer; `exceljs`
  calls `uuid.v4()` with no buffer, so it is not reachable here. Fixing it means
  downgrading `exceljs` to a major version that cannot read these files.
- The Hobby plan's own cron runs at most daily, so minute-by-minute processing
  depends on the external scheduler. An open dashboard is the backup: it triggers
  a tick whenever the last one was more than sixty seconds ago.
- Gmail's IMAP search has one-second resolution and a short indexing delay, so a
  reply usually appears within one tick and occasionally takes two.
