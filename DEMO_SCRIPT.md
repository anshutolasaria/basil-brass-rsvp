# Demo script — Basil & Brass RSVP Agent

A narration script for a 3–5 minute screen recording. Everything in quotes is
what I say out loud; everything in **bold** is what I click.

**Before I hit record**

- Two browser windows side by side: the app on the left, Gmail on the right.
- Gmail is open on the **host** inbox, with a second tab on a **guest** inbox.
- My phone is next to me, signed in to the third guest address — I send one real
  reply from it, live.
- `samples/demo-roster.xlsx` and `samples/bad-missing-guest-fields.xlsx` are in
  my Downloads folder, easy to find.
- The demo roster uses a **4-minute reminder gap and a 12-minute RSVP window**,
  so the whole lifecycle fits inside the recording.
- A third tab is open on the GitHub repo, and a fourth on the Vercel project.

> Timing note: start recording, do steps 1–6, and while the window is counting
> down do steps 11 and 12 (the broken file, GitHub and Vercel). Come back for
> the close. That way nothing is cut and nothing is waited on in silence.

---

## 1. The problem (about 30 seconds)

> "Basil & Brass is an events agency in Pune. They run about fifteen events a
> month, forty to a hundred and twenty guests each.
>
> Right now one person emails every guest, waits, chases whoever stays quiet, and
> keeps a tally in a spreadsheet. The headcount comes out wrong roughly one event
> in three — and a wrong headcount means either empty chairs they paid for, or
> people arriving to no seat.
>
> So I built the agent that does the chasing. The host uploads one file. That is
> the entire job."

**Click** the app's home page so the upload screen is on screen.

---

## 2. Uploading a valid file (about 30 seconds)

> "This is the input: one Excel file, two sheets. A Guests sheet — ID, name,
> email, and whether they're a VIP. And an Event sheet — the event ID, the venue
> capacity, the host's email, and two timers: how often to send a reminder, and
> how long the RSVP window stays open."

**Drag** `samples/demo-roster.xlsx` onto the upload card.

> "Twelve guests, a room that holds eight. I've deliberately made it too small,
> so you'll see the waitlist work.
>
> It validates the whole file first — and if anything at all is wrong, nothing is
> sent to anybody. This one's clean, so the invitations go out now."

The dashboard opens by itself.

> "This is the event dashboard. Twelve guests, the room is empty, the window
> closes in twelve minutes, and the countdown is live."

---

## 3. The invitations arrive (about 20 seconds)

**Switch** to the guest Gmail tab.

> "And here's the invitation. Plain text, from Basil & Brass Events. The subject
> starts with the event ID in square brackets — that's how replies get matched
> back to the right event later.
>
> It asks two things beyond yes or no: is anyone coming with you, and any
> dietary requirements. Note it never asks 'how many of you in total' - the
> moment you ask someone to count themselves, half of them include themselves
> and half don't, and your headcount is out by one per party."

---

## 4. I reply "maybe" (about 20 seconds)

**In the guest inbox, click Reply** and type:

```
Not sure yet, I'll try to make it
```

**Send.**

> "That's the reply nobody wants. It isn't a yes and it isn't a no — and this is
> exactly where a human tally goes wrong, because you either guess or you chase."

**Switch** to the dashboard and **click** "Check inbox now".

> "The agent reads the mailbox, hands the text to Gemini, and gets back
> structured data. It's marked this one 'unclear'."

**Click** that guest's row in the ledger to expand it.

> "And you can see exactly what came in and exactly how it was understood. The
> raw reply, and the JSON the model returned. Nothing is hidden."

---

## 5. The clarifying email (about 20 seconds)

**Switch** to the guest inbox; the clarification has arrived.

> "So it asked again. 'Quick check: are you joining us?' — one email, threaded
> under the invitation. It gets sent exactly once. If the answer's still unclear,
> or they never come back, they're counted as not attending and we stop emailing
> them. We don't badger people."

---

## 6. A plus-one and a dietary need (about 30 seconds)

**Reply** from that same guest:

```
Yes! My wife is coming with me, we're both vegetarian
```

**Send**, then **switch** to the dashboard and **click** "Check inbox now".

> "Now watch two things. The seat count went to two, not one — 'my wife is coming
> with me' is one extra person, and the agent counts heads, not replies. And the
> dietary need is vegetarian times *two*, because it applies to her as well."

**Point at** the "For the kitchen" card.

> "That's the kitchen summary, building up live."

**This is also the moment to pick up my phone** and send a real reply from the
third address:

```
haan aa raha hoon, bringing 2 colleagues
```

> "And that's a real reply from my phone, in Hinglish. 'Haan aa raha hoon' — yes,
> I'm coming. Plus two colleagues. It handles that too."

---

## 7. A reminder to a silent guest (about 20 seconds)

**Point at** a guest still showing "Awaiting".

> "Meanwhile, these people haven't said anything. Four minutes after the
> invitations went out, the agent sends reminder one. Four minutes after that,
> reminder two. Then it stops — there are never more than two, and it never sends
> one after the window has closed."

**Switch** to a guest inbox showing a reminder.

> "Here's one arriving. Threaded under the original invitation, same event tag.
> And anyone who has already replied, declined, or asked to be left alone never
> gets one of these at all."

---

## 8. Over capacity — the waitlist (about 25 seconds)

**Point at** the "The room" card.

> "The room holds eight. More than eight seats have now been accepted, and you
> can see it in the bar — brass is VIP seats, green is everyone else.
>
> When the window closes, the agent seats people in order: VIPs first, then by
> who replied first. A party is seated only if the whole party fits — nobody gets
> split up. And if a big group doesn't fit, it keeps going down the list, because
> a couple behind them might still fit in the seats that are left."

---

## 9. A VIP who never replied (about 20 seconds)

**Point at** the brass "Needs the host" box.

> "This is the one thing the agent won't decide on its own. This guest is a VIP
> and they've gone silent through both reminders.
>
> The agent will not quietly drop a VIP from the headcount, and it won't quietly
> add one either. When the window closes, the host gets a separate escalation
> email for each silent VIP, before the headcount — saying who they are, how many
> reminders they got, and that it's the host's call."

---

## 10. The final headcount (about 40 seconds)

**Wait** for the countdown to reach zero (or **click** "Check inbox now").

> "Window closed."

**Switch** to the host inbox.

> "And here's what lands in the host's inbox. First the escalation — subject
> 'ESCALATION', with the guest ID in brackets. 'This VIP has not replied. They
> are NOT counted in the headcount. This is your call.'
>
> And then the headcount itself."

**Open** the `[EV-DEMO] Final headcount` email.

> "One line per guest, in the order they appeared in the spreadsheet. Attending,
> declined, waitlisted, or no reply — and the number of seats each one takes.
>
> The total is the number of actual people, guests plus their plus-ones. And
> it's eight, not nine — it can't exceed the capacity, ever.
>
> Then the dietary summary for the people who actually have a seat.
>
> One more thing worth saying: this goes to the host, and only to the host. The
> caterer is never contacted by this system. There's no caterer field anywhere
> in it."

**Switch** to the dashboard, now showing the Final headcount card.

> "Same text here, with a copy button, and it's also on the API as plain text."

---

## 11. A broken file (about 30 seconds)

**Open** the home page in a new tab and **drag** `samples/bad-missing-guest-fields.xlsx`
onto it.

> "Last thing — what happens when the file is wrong, because it will be.
>
> It doesn't crash and it doesn't stop at the first problem. It finds all of
> them, and tells you the sheet, the row number and the guest ID for each one.
> 'Guests sheet, row 4, G003: email is missing.'
>
> And critically: not one guest was emailed. The host gets one email saying the
> list wasn't processed, and that's it. A broken upload can't half-send an event."

---

## 12. The repo and the deployment (about 25 seconds)

**Switch** to the GitHub tab.

> "The code is public on GitHub. README with the architecture, the email rules,
> the API, and a section listing every assumption I made where the brief left
> room. Two hundred and fifty-eight tests, including one that runs a complete
> event on a fake clock in a few milliseconds."

**Scroll** to the bottom of the app page and **point at** the footer.

> "And this is the build number in the footer."

**Switch** to the Vercel tab, **point at** the latest deployment's commit.

> "Same commit, deployed from that repository's main branch. What you've just
> watched is the code that's in there."

---

## Closing line

> "One file in. Every guest emailed, every reply read, every quiet guest chased,
> the room kept inside its capacity, and a headcount the host can actually book
> against. No one chased anybody."

---

## If something goes wrong on the day

- **A reply hasn't appeared:** press "Check inbox now" once and wait a few
  seconds. Gmail's IMAP index can lag by a tick.
- **An email hasn't arrived:** check the Activity card on the dashboard — it
  lists every email actually sent, with IST timestamps.
- **The window closed too early:** re-upload the roster; each upload is a fresh
  run with its own timers, and the event ID can be reused.
- **Gemini is rate-limited:** nothing breaks. The dashboard will say a reply was
  read by "the keyword parser" instead. Say so out loud — it's a feature, not a
  slip.
