# Demo video — shot list and narration

A 4½-minute screen recording, narrated live. **Bold** is what you click or
type. Quote blocks are what you say.

The event runs on its own clock, so everything is timed from the moment you
press Upload.

---

## Set-up, before you record

**File:** `samples/recording-roster.xlsx`

It is the supplied test file with two changes, so that one short run shows
every rule working:

| | Guest | Address | Role in the demo |
|---|---|---|---|
| G001 | Aastha panday **(VIP)** | `aasthapandey214@gmail.com` | Says nothing. Two reminders, then an escalation |
| G002 | Shakshi Agarwal | `agarwalshakshi06@gmail.com` | "Maybe", then yes with a plus-one and a dietary need |
| G003 | Anshu Tolasaria | `anshutolasaria67@gmail.com` | Accepts late and alone — gets waitlisted |

Event: **EV-01**, capacity **2**, reminder gap **1 min**, window **3 min**,
host `anshutolasaria67+host@gmail.com`.

Capacity 2 against 3 guests is the point: it is what makes the waitlist happen.

**Tabs, left to right:**

1. The app — https://basil-brass-rsvp-indol.vercel.app
2. Host inbox — your Gmail, searching `+host`
3. Aastha's inbox
4. Shakshi's inbox
5. GitHub — https://github.com/anshutolasaria/basil-brass-rsvp

Keep `samples/bad-missing-guest-fields.xlsx` somewhere you can drag it fast.

> **The one thing that must not slip.** Shakshi's "yes" has to arrive **before**
> G003's "yes". Seats go in reply order, so if G003 replies first, G003 gets
> the seat and Shakshi is waitlisted — the opposite of the story you're
> telling. Keep to the order below.

**The clock:** invitations at 0, reminder 1 at +1 min, reminder 2 at +2 min,
window closes at +3 min.

---

## 0:00 — The problem *(20 seconds)*

**Show** the app's home page.

> "Basil & Brass is an events agency in Pune — fifteen events a month, up to a
> hundred and twenty guests each. Today one person emails the whole list,
> chases whoever goes quiet, and keeps a tally by hand. The headcount is wrong
> about one event in three, and every time it's wrong the caterer over-orders,
> which costs them forty to sixty thousand rupees.
>
> So I built the agent that does the chasing. The host uploads one file. That's
> the whole job."

---

## 0:20 — The file *(20 seconds)*

**Open** `recording-roster.xlsx` for a couple of seconds.

> "Two sheets. Guests — ID, name, email, VIP. And the event — capacity, the
> host's email, and two timers.
>
> Aastha is a VIP. Shakshi's VIP cell is blank, which means no. The sheet is
> called 'event' in lower case — headings and sheet names are matched
> case-insensitively, so that's fine.
>
> Three guests, a room that holds two. That's deliberate, and you'll see why."

---

## 0:40 — Upload. The clock starts. *(20 seconds)*

**Drag** the file onto the upload card.

> "It validates the whole file before anything is sent. If there's a single
> problem, nothing goes to any guest — I'll show you that at the end."

The dashboard opens by itself.

> "Three guests, two seats, and the window closes in three minutes. It's
> already warning me that someone will be waitlisted. That countdown is live
> and this page refreshes itself — I won't touch it."

---

## 1:00 — The invitation *(25 seconds)*

**Switch** to Shakshi's inbox. Open the invitation.

> "Here's the invitation. It says the event is today — the owner wants the
> headcount within two hours, so a reply tomorrow is worthless.
>
> The subject starts with the event ID in brackets. That's how a reply gets
> matched back to the right event.
>
> Two buttons: yes, and sorry I can't. No 'maybe' button on purpose — the host
> needs a decision. Tapping one opens a reply already written, which they can
> edit. It still comes back as an ordinary email.
>
> And it asks who's coming *with* you — never 'how many of you in total'.
> Ask people to count themselves and half of them will, half won't, and your
> headcount is out by one per party."

*(Reminder 1 goes to Aastha and G003 around now.)*

---

## 1:25 — A reply that isn't an answer *(25 seconds)*

**In Shakshi's inbox, Reply** with:

```
maybe, let me check and get back to you
```

**Send.** **Switch** to the dashboard. **Click** "Check inbox now".

> "That's the reply nobody wants — not a yes, not a no. This is exactly where a
> hand-kept tally goes wrong, because you either guess or you chase.
>
> The agent reads the mailbox over IMAP, hands the text to Gemini, and gets
> back structured data. It's marked that unclear, and sent one clarifying
> email."

**Click** Shakshi's row to expand it.

> "You can see the raw reply and the JSON the model returned. Nothing hidden."

---

## 1:50 — The plus-one and the dietary need *(25 seconds)*

**In Shakshi's inbox**, reply to the clarification with:

```
Yes I'll be there, bringing my wife, we're both vegetarian
```

**Send.** **Switch** to the dashboard. **Click** "Check inbox now".

> "Now watch two numbers. Seats go to two, not one — 'bringing my wife' is one
> extra person, and the agent counts heads, not replies. And vegetarian times
> *two*, because it applies to her as well.
>
> That's the kitchen summary on the right, building live."

---

## 2:15 — The room fills, and over-fills *(25 seconds)*

**Switch** to your own inbox, find the invitation addressed to **Anshu
Tolasaria**, reply with:

```
Yes, coming - just me
```

**Send.** **Switch** to the dashboard. **Click** "Check inbox now".

> "A third acceptance — and now three people want two seats. The bar says three
> of two.
>
> At the close it resolves that: each party needs one seat plus whoever they're
> bringing. VIPs get seats first, then everyone else in the order they replied.
> A party is seated only if the *whole* party fits — nobody gets split up.
> Shakshi replied first, so her two seats are safe, and this one won't fit."

**Point at** the "Needs the host" box.

> "And Aastha is a VIP who's gone quiet through both reminders. The agent won't
> silently drop a VIP from the headcount, and it won't silently add one. The
> host gets told separately."

---

## 2:45 — The window closes *(35 seconds)*

**Wait** for the countdown to hit zero. **Switch** to the host inbox.

> "Window closed. Two emails to the host, in this order."

**Open** the ESCALATION email.

> "First the escalation. 'This VIP has not replied. They are NOT counted in the
> headcount. This is your call.'"

**Open** `[EV-01] Final headcount`.

> "Then the headcount.
>
> One line per guest, in spreadsheet order. Aastha, no reply, zero. Shakshi,
> attending, two. And the third guest, waitlisted, zero — the room held two and
> it was full.
>
> Total headcount two, which is actual people. Vegetarian, two.
>
> And underneath, the VIP who isn't in that number, said again in plain words."

**Switch** to Shakshi's... no — **switch to your own inbox** and show the
waitlist email.

> "And the guest who didn't fit was told plainly — not left to find out on the
> night."

---

## 3:20 — A broken file *(25 seconds)*

**Click** "New event". **Drag** `samples/bad-missing-guest-fields.xlsx`.

> "Last thing — what happens when the file's wrong, because it will be.
>
> It doesn't crash, and it doesn't stop at the first problem. It finds all of
> them and names the sheet, the row, and the guest ID for each one.
>
> And not one guest was emailed. The host gets a single email saying the list
> wasn't processed and what to fix. A broken upload can't half-send an event."

---

## 3:45 — Repo and deployment *(25 seconds)*

**Switch** to GitHub.

> "The code's public on GitHub. README with the architecture, the email rules,
> the API, and a section listing every assumption I made where the brief left
> room. Three hundred and forty-eight tests, including one that runs a whole
> event on a fake clock in milliseconds."

**Scroll** to the app's footer, **point at** the build number. **Switch** to
Vercel, **point at** the latest commit.

> "Build number in the footer, same commit deployed from main. What you've just
> watched is the code that's in that repo."

---

## 4:10 — Close *(15 seconds)*

> "One file in. Every guest emailed, every reply read in their own words, the
> quiet ones chased, the room kept inside its capacity, a VIP escalated instead
> of guessed at, and a headcount the host can book against.
>
> And it goes to the host only. The brief said the owner wanted it sent
> straight to the caterer — but it also said the system never contacts the
> caterer. So it doesn't. There's no caterer field anywhere in this
> application."

---

## What the report will say

Verified by simulating the run, so you can check yourself on the day:

```
G001 | NO_REPLY | 0
G002 | ATTENDING | 2
G003 | WAITLISTED | 0

Total headcount: 2

Dietary requirements:
Vegetarian: 2
```

---

## If something slips

- **A reply hasn't shown:** press "Check inbox now" once and give it a few
  seconds. Gmail's IMAP index can lag.
- **You fell behind the clock:** let it close anyway and narrate the host
  inbox afterwards. The agent doesn't need you watching.
- **G003 replied before Shakshi:** the waitlist lands on the wrong person. Say
  so honestly — it still demonstrates reply-order seating — or re-run.
- **Gemini is rate-limited:** the dashboard will say a reply was read by "the
  keyword parser". Say so out loud: it's a designed fallback, not a failure.
- **You want another take:** the closed event has a "Run this again" button
  that re-invites the same list without the file.
