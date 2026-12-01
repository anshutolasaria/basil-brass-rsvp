# Demo video script

A narration script for the screen recording. Everything in **bold** is what you
click. Everything in a quote block is what you say out loud.

The event runs on its own clock, so this script is laid out against it. The
headings are **time since you press Upload** — the app's timers, not the
video's runtime.

---

## Before you press record

Five tabs, left to right, so you never hunt for one:

1. **The app** — https://basil-brass-rsvp-indol.vercel.app
2. **Host inbox** — `anshutolasaria67@gmail.com`
3. **Aastha's inbox** — `aasthapandey214@gmail.com`
4. **Shakshi's inbox** — `agarwalshakshi06@gmail.com`
5. **The repo** — https://github.com/anshutolasaria/basil-brass-rsvp

And two files somewhere you can grab them fast:

- `samples/graders-test-data.xlsx` — the supplied test file, untouched
- `samples/bad-missing-guest-fields.xlsx` — a deliberately broken one

**The clock.** The supplied file has a **2-minute reminder gap** and a
**6-minute RSVP window**. From the moment you upload:

| Time | What happens by itself |
|---|---|
| +0 | Both guests get an invitation |
| +2 min | Reminder 1 to anyone who hasn't replied |
| +4 min | Reminder 2 |
| +6 min | Window closes. Escalation, then the final headcount, to the host |

Six minutes of event is about right for the video. Don't rehearse with the
same file inside those six minutes, or you'll have two runs going at once —
which works, but it is confusing to narrate.

---

## 0:00 — The problem

**Show** the app's home page.

> "Basil & Brass is an events agency in Pune. Fifteen events a month, forty to
> a hundred and twenty guests each.
>
> Right now one person emails the whole guest list, waits, chases whoever stays
> quiet, and keeps a tally in a spreadsheet. The headcount is wrong about one
> event in three — and every time it's wrong the caterer over-orders, which
> costs them forty to sixty thousand rupees.
>
> So I built the agent that does the chasing. The host uploads one file. That's
> the whole job."

---

## 0:30 — The file

**Open** `graders-test-data.xlsx` briefly, or talk over the upload card.

> "This is the test file I was given. Two sheets. A Guests sheet — ID, name,
> email, and whether they're a VIP. And an Event sheet — the event ID, the
> venue capacity, the host's email, and two timers: how long to wait before a
> reminder, and how long the RSVP window stays open.
>
> Two guests. Aastha is marked VIP. Shakshi's VIP cell is blank, which means
> not a VIP — the app reads blank as no rather than rejecting the row. And the
> second sheet is called 'event' in lower case. Sheet names and column headings
> are matched case-insensitively, so that's fine."

---

## 0:50 — Upload. This starts the clock.

**Drag** `graders-test-data.xlsx` onto the upload card.

> "It validates the whole file first. If anything at all is wrong, nothing goes
> to anybody — I'll show you that at the end. This one's clean, so the
> invitations go out now."

The dashboard opens by itself.

> "This is the event dashboard. Two guests, a room that holds forty, and the
> window closes in six minutes. That countdown is live, and the page updates
> itself every few seconds — I won't be refreshing anything."

---

## 1:10 — The invitations arrive

**Switch** to Shakshi's inbox.

> "There's the invitation. It says the event is today, which matters — the
> owner wants the headcount within two hours, so a reply tomorrow is worth
> nothing.
>
> The subject starts with the event ID in square brackets. That's how a reply
> gets matched back to the right event later.
>
> It asks two things beyond yes or no: is anyone coming with you, and any
> dietary requirements. Notice it never asks 'how many of you in total' — ask
> someone to count themselves and half of them will, half won't, and your
> headcount is out by one per party.
>
> And two buttons: yes, and sorry I can't. There's deliberately no 'maybe'
> button. The host needs a decision, and if you give people a maybe button you
> get maybes."

---

## 1:40 — A reply that isn't an answer

**In Shakshi's inbox, hit Reply** and type:

```
maybe, let me check and get back to you
```

**Send.**

> "That's the reply nobody wants. It isn't a yes and it isn't a no — and this
> is exactly where a hand-kept tally goes wrong, because you either guess or
> you chase."

**Switch** to the dashboard and **click** "Check inbox now".

> "The agent reads the mailbox over IMAP, hands the text to Gemini, and gets
> back structured data. It's marked this one unclear."

**Click** Shakshi's row in the guest ledger to expand it.

> "And you can see exactly what came in and exactly how it was understood —
> the raw reply, and the JSON the model returned. Nothing is hidden."

---

## 2:00 — The clarifying email, and a reminder

**Switch** to Shakshi's inbox. The clarification has arrived.

> "So it asked again. 'Quick check: are you joining us?' One email, threaded
> under the invitation. It's sent exactly once. If the answer's still unclear
> after that, or they never come back, they're counted as not attending and we
> stop emailing them. We don't badger people."

**Switch** to Aastha's inbox.

> "Meanwhile Aastha hasn't said anything, and two minutes have passed, so she's
> had her first reminder. She'll get one more at four minutes, and then the
> agent stops. There are never more than two."

---

## 2:30 — A plus-one and a dietary requirement

**In Shakshi's inbox, reply to the clarification:**

```
Yes I'll be there, bringing my wife, we're both vegetarian
```

**Send**, **switch** to the dashboard, **click** "Check inbox now".

> "Now watch two things. The seat count goes to two, not one — 'bringing my
> wife' is one extra person, and the agent counts heads, not replies. And the
> dietary requirement is vegetarian times *two*, because it applies to her as
> well."

**Point at** the "For the kitchen" card.

> "That's the kitchen summary, building up live. And the bar at the top now
> shows two of forty seats taken."

---

## 3:00 — While the clock runs: what's underneath

Use this stretch to talk, so there's no dead air.

> "While that window runs down, a word about what's actually happening.
>
> Vercel functions are stateless — there's no process sitting there holding a
> timer. So all the state lives in Postgres, and the work happens in ticks. A
> tick looks at the clock and does only what's due: read new replies, send a
> clarification, send a reminder, close the window. Calling it a hundred times
> does exactly what calling it once does.
>
> That's what makes it safe, and it's also why no email can go twice. Every
> outbound email is a row in the database with a unique key, written *before*
> it's sent. A crash between the two leaves an unsent row for the next tick to
> pick up — never a second copy in somebody's inbox.
>
> And Gemini isn't load-bearing. If it's down, rate-limited, or returns
> nonsense, a deterministic keyword parser takes over and the agent keeps
> working. The dashboard tells you which one read each reply."

**Point at** the "Needs the host" box, which should now be showing Aastha.

> "This is the one thing the agent won't decide on its own. Aastha is a VIP and
> she's gone quiet through both reminders. It will not silently drop a VIP from
> the headcount, and it won't silently add one either. When the window closes
> the host gets a separate escalation email, before the headcount."

---

## 4:00 — Capacity, which this file doesn't exercise

> "One rule you can't see on this file, because the room holds forty and only
> two people were invited: capacity.
>
> Each party needs one seat plus however many they're bringing. VIPs are seated
> first, then everyone else in the order they replied. A party is only seated
> if the *whole* party fits — nobody gets split up — and if a big group doesn't
> fit, the walk carries on, because a couple behind them might still fit in the
> seats that are left. Anyone who doesn't fit is told plainly that they're on
> the waitlist."

*Optional 40-second insert, if you'd rather show it than describe it: open a
second tab on the app and upload `samples/demo-waitlist.xlsx` — three guests, a
room that holds one, a two-minute window. Accept from two of them and the
second is waitlisted. Then come back to the main tab.*

---

## 5:00 — The window closes

**Wait** for the countdown to reach zero, or **click** "Check inbox now".

> "Window closed."

**Switch** to the host inbox.

> "Two emails, in this order. First the escalation — subject ESCALATION, with
> the guest ID in brackets. 'This VIP has not replied. They are NOT counted in
> the headcount. This is your call.'"

**Open** the `[EV-01] Final headcount` email.

> "And then the headcount itself.
>
> One line per guest, in the order they appeared in the spreadsheet. Aastha
> never replied, so NO_REPLY, zero seats. Shakshi is attending, two seats.
>
> Total headcount two — that's actual people, guests plus plus-ones. Then the
> dietary summary: vegetarian, two.
>
> And underneath, because a VIP is missing from that number, it says so again
> in plain words. A VIP quietly absent from a headcount is exactly the thing
> that becomes 'nobody told me' on the night.
>
> One more thing worth saying. This goes to the host, and only the host. The
> brief said the owner wanted it sent straight to the caterer — but it also
> said the system never contacts the caterer. So it doesn't. There is no
> caterer field anywhere in this application."

**Switch** to the dashboard, now showing the Final headcount card.

> "Same text here, with a copy button. And it's on the API as plain text, so a
> script can fetch it."

---

## 5:45 — A broken file

**Click** "New event", then **drag** `samples/bad-missing-guest-fields.xlsx`
onto the upload card.

> "Last thing — what happens when the file is wrong, because it will be.
>
> It doesn't crash, and it doesn't stop at the first problem. It finds all of
> them, and tells you the sheet, the row number and the guest ID for each one.
>
> And critically: not one guest was emailed. The host gets a single email
> saying the list wasn't processed and what to fix, and that's it. A broken
> upload can't half-send an event."

---

## 6:10 — The repo and the deployment

**Switch** to the GitHub tab.

> "The code is public on GitHub. README with the architecture, the email rules,
> the API, and a section listing every assumption I made where the brief left
> room. Three hundred and forty-eight tests, including one that runs a complete
> event on a fake clock in a few milliseconds."

**Scroll** to the bottom of the app and **point at** the footer.

> "That's the build number in the footer."

**Switch** to the Vercel tab and **point at** the latest deployment's commit.

> "Same commit, deployed from that repository's main branch. What you've just
> watched is the code that's in there."

---

## Closing line

> "One file in. Every guest emailed, every reply read in their own words, every
> quiet guest chased, the room kept inside its capacity, and a headcount the
> host can actually book against. Nobody chased anybody."

---

## If something goes wrong on the day

- **A reply hasn't appeared:** press "Check inbox now" once and wait a few
  seconds. Gmail's IMAP index can lag by a tick.
- **An email hasn't arrived:** the Activity card lists every email actually
  sent, with IST timestamps. Narrate from that instead.
- **The window closed early:** you probably uploaded twice. Each upload is its
  own run with its own clock — open the newest from the home page.
- **Gemini is rate-limited:** nothing breaks. The dashboard will say a reply
  was read by "the keyword parser". Say so out loud; it's a designed fallback,
  not a slip.
- **You run out of time mid-window:** the agent doesn't need you watching. Stop
  recording, let it close, and record the host inbox afterwards.
- **You want to run it again:** the closed event has a "Run this again" button,
  which re-invites the same list without needing the file.
