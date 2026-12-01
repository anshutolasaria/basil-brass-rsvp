import { beforeEach, describe, expect, it, vi } from "vitest";
import ExcelJS from "exceljs";

// The engine's only non-pure dependency is the repository, so it is swapped
// for an in-memory one with the same semantics. Everything else - validation,
// scheduling, seating, the report, the templates - is the real code.
vi.mock("@/lib/db/repo", async () => import("./fakes/memory-repo"));

import * as memory from "./fakes/memory-repo";
import { fallbackParse } from "@/lib/core/reply-parser";
import type { EngineDeps } from "@/lib/engine/deps";
import type { InboundEmail } from "@/lib/mail/inbox";
import type { SendInput } from "@/lib/mail/sender";
import { runTick } from "@/lib/engine/tick";
import { handleUpload } from "@/lib/engine/upload";
import { buildRunStatus } from "@/lib/engine/status";

const START = new Date("2026-12-01T04:00:00Z"); // 09:30 IST
const minute = 60_000;

let now = new Date(START);
const sent: Array<SendInput & { at: Date }> = [];
const mailbox: InboundEmail[] = [];
let failSendsMatching: RegExp | null = null;

function setClock(minutes: number): void {
  now = new Date(START.getTime() + minutes * minute);
}

const deps: EngineDeps = {
  now: () => now,
  mailer: {
    address: () => "events@basilbrass.test",
    async send(input) {
      if (failSendsMatching && failSendsMatching.test(input.subject)) {
        throw new Error("535 simulated Gmail rejection");
      }
      sent.push({ ...input, at: new Date(now) });
      return {
        messageId: `<sent-${sent.length}@basilbrass.test>`,
        accepted: [input.to],
      };
    },
  },
  inbox: {
    async fetchSince(since) {
      return mailbox.filter(
        (m) =>
          m.receivedAt.getTime() >= since.getTime() &&
          m.receivedAt.getTime() <= now.getTime(),
      );
    },
  },
  // Deterministic: the keyword parser, so the lifecycle test never touches the
  // network and never depends on a model's mood.
  parseReply: async (body) => ({ parsed: fallbackParse(body), parser: "fallback" }),
};

/** Drop a reply into the fake mailbox. */
function reply(
  from: string,
  body: string,
  atMinute: number,
  options: { subject?: string; headers?: Record<string, string> } = {},
): void {
  mailbox.push({
    messageId: `<in-${mailbox.length + 1}@guest.test>`,
    fromAddress: from.toLowerCase(),
    fromName: from,
    subject: options.subject ?? "Re: [EV-TEST] You're invited",
    receivedAt: new Date(START.getTime() + atMinute * minute),
    text: body,
    headers: options.headers ?? {},
  });
}

type GuestSpec = [id: string, name: string, email: string, vip: string];

async function workbook(
  guests: GuestSpec[],
  event: Array<string | number>,
): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  const g = wb.addWorksheet("Guests");
  g.addRow(["guest_id", "name", "email", "vip"]);
  for (const row of guests) g.addRow(row);
  const e = wb.addWorksheet("Event");
  e.addRow([
    "event_id",
    "event_name",
    "venue_capacity",
    "host_email",
    "reminder_gap_minutes",
    "rsvp_window_minutes",
  ]);
  e.addRow(event);
  return Buffer.from(await wb.xlsx.writeBuffer());
}

const ROSTER: GuestSpec[] = [
  ["G001", "Neha Joshi", "neha@guest.test", "Yes"],
  ["G002", "Arjun Mehta", "arjun@guest.test", "No"],
  ["G003", "Priya Nair", "priya@guest.test", "Yes"],
  ["G004", "Rohit Deshpande", "rohit@guest.test", "No"],
  ["G005", "Sana Kulkarni", "sana@guest.test", "No"],
  ["G006", "Vikram Rao", "vikram@guest.test", "No"],
  ["G007", "Ananya Iyer", "ananya@guest.test", "No"],
];

const EVENT = ["EV-TEST", "Annual Client Dinner", 5, "host@basilbrass.test", 10, 30];

function subjects(): string[] {
  return sent.map((s) => s.subject);
}

function toGuest(id: string): Array<SendInput & { at: Date }> {
  const email = ROSTER.find((r) => r[0] === id)?.[2];
  return sent.filter((s) => s.to === email);
}

beforeEach(() => {
  memory.reset();
  sent.length = 0;
  mailbox.length = 0;
  failSendsMatching = null;
  now = new Date(START);
  process.env.GMAIL_USER = "events@basilbrass.test";
});

describe("the whole event lifecycle", () => {
  it("runs from upload to final headcount", async () => {
    // ---------------------------------------------------- upload (t = 0) ---
    setClock(0);
    const result = await handleUpload(
      deps,
      { buffer: await workbook(ROSTER, EVENT), name: "roster.xlsx" },
      "https://example.test",
    );

    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("upload failed");
    const runId = result.run_id;

    expect(result.guests).toBe(7);
    expect(result.invites_sent).toBe(7);
    expect(result.invites_pending).toBe(0);
    expect(result.dashboard_url).toBe(`https://example.test/events/${runId}`);
    // Exactly one invitation each, and every subject carries the event ID.
    expect(sent).toHaveLength(7);
    expect(new Set(subjects()).size).toBe(1);
    expect(subjects()[0]).toBe(
      "[EV-TEST] You're invited: Annual Client Dinner – please RSVP",
    );

    // ----------------------------------------------------- replies come in ---
    reply("neha@guest.test", "Yes, my wife and I will be there. We are both vegetarian.", 1);
    reply("arjun@guest.test", "Maybe, I'll try to make it", 2);
    reply("rohit@guest.test", "Sorry, I can't make it", 3);
    reply("vikram@guest.test", "Please unsubscribe, stop emailing me", 4);

    setClock(5);
    const tick1 = await runTick(deps);
    expect(tick1.replies_applied).toBe(4);
    expect(tick1.clarifications_queued).toBe(1);

    // Arjun's "maybe" gets exactly one clarifying email.
    expect(toGuest("G002").map((s) => s.subject)).toEqual([
      "[EV-TEST] You're invited: Annual Client Dinner – please RSVP",
      "[EV-TEST] Quick check: are you joining us?",
    ]);
    // It threads onto the invitation.
    expect(toGuest("G002")[1].inReplyTo).toBe(toGuest("G002")[0] && "<sent-2@basilbrass.test>");

    // Nobody who declined or opted out is emailed again.
    expect(toGuest("G004")).toHaveLength(1);
    expect(toGuest("G006")).toHaveLength(1);

    // ------------------------------------------------- clearer answers ---
    reply("arjun@guest.test", "Yes, just me", 6);
    reply("sana@guest.test", "Yes, coming with my three colleagues", 7);
    reply("ananya@guest.test", "Yes, just me, no dietary restrictions", 8);

    setClock(9);
    await runTick(deps);

    const midway = await buildRunStatus(runId, now);
    expect(midway?.counts.attending).toBe(4);
    // Provisional, before seating: 2 + 1 + 4 + 1 = 8 asked for a room of 5.
    expect(midway?.room.used).toBe(8);
    expect(midway?.closed).toBe(false);

    // -------------------------------------------------------- reminders ---
    setClock(10);
    const tick3 = await runTick(deps);
    expect(tick3.reminders_queued).toBe(1);
    expect(toGuest("G003").map((s) => s.subject)).toEqual([
      "[EV-TEST] You're invited: Annual Client Dinner – please RSVP",
      "[EV-TEST] Reminder: please RSVP for Annual Client Dinner",
    ]);

    setClock(15);
    expect((await runTick(deps)).reminders_queued).toBe(0); // not due yet

    setClock(20);
    expect((await runTick(deps)).reminders_queued).toBe(1);
    expect(toGuest("G003")).toHaveLength(3);

    setClock(29);
    expect((await runTick(deps)).reminders_queued).toBe(0); // never a third

    // Only the silent guest was ever reminded.
    expect(subjects().filter((s) => s.includes("Reminder:"))).toHaveLength(2);

    // ------------------------------------------------------------ close ---
    setClock(30);
    const closing = await runTick(deps);
    expect(closing.events_closed).toEqual([runId]);

    // The waitlist email goes to the party that did not fit.
    expect(toGuest("G005").map((s) => s.subject)).toContain(
      "[EV-TEST] You're on the waitlist for Annual Client Dinner",
    );
    expect(toGuest("G005").at(-1)?.text).toMatch(/do not have a confirmed seat/i);

    const toHost = sent.filter((s) => s.to === "host@basilbrass.test");
    expect(toHost.map((s) => s.subject)).toEqual([
      "[EV-TEST] ESCALATION [G003]",
      "[EV-TEST] Final headcount",
    ]);
    expect(toHost[0].text).toContain(
      "This VIP has not replied. They are NOT counted in the headcount. This is your call.",
    );
    expect(toHost[0].text).toContain("Reminders sent: 2");

    // The specified report, unchanged, and then the VIP the host must decide
    // about - G003 was invited, reminded twice and never answered.
    const reportLines = [
      "G001 | ATTENDING | 2",
      "G002 | ATTENDING | 1",
      "G003 | NO_REPLY | 0",
      "G004 | DECLINED | 0",
      "G005 | WAITLISTED | 0",
      "G006 | DECLINED | 0",
      "G007 | ATTENDING | 1",
      "",
      "Total headcount: 4",
      "",
      "Dietary requirements:",
      "Vegetarian: 2",
    ];
    expect(toHost[1].text.split("\n").slice(0, reportLines.length)).toEqual(
      reportLines,
    );
    expect(toHost[1].text).toContain(
      "NEEDS YOUR ATTENTION: 1 VIP has not replied",
    );
    expect(toHost[1].text).toContain("G003 | Priya Nair | priya@guest.test");
    expect(toHost[1].text).toContain("NOT counted in the headcount above");

    // ------------------------------------------------- nothing after close ---
    const afterClose = sent.length;
    setClock(40);
    await runTick(deps);
    expect(sent).toHaveLength(afterClose);

    const final = await buildRunStatus(runId, now);
    expect(final?.closed).toBe(true);
    expect(final?.room.used).toBe(4);
    expect(final?.room.used).toBeLessThanOrEqual(5);
    // What the host received carries the VIP section; what the report
    // endpoint serves is the specified format and nothing else, so anything
    // comparing it byte for byte sees exactly what the brief describes.
    expect(final?.report_email).toBe(toHost[1].text);
    expect(final?.report).toBe(
      [
        "G001 | ATTENDING | 2",
        "G002 | ATTENDING | 1",
        "G003 | NO_REPLY | 0",
        "G004 | DECLINED | 0",
        "G005 | WAITLISTED | 0",
        "G006 | DECLINED | 0",
        "G007 | ATTENDING | 1",
        "",
        "Total headcount: 4",
        "",
        "Dietary requirements:",
        "Vegetarian: 2",
      ].join("\n"),
    );
    expect(final?.report).not.toContain("NEEDS YOUR ATTENTION");
    expect(final?.dietary).toEqual([{ requirement: "Vegetarian", count: 2 }]);
  });

  it("logs a reply that arrives after the window closed, and ignores it", async () => {
    setClock(0);
    const result = await handleUpload(
      deps,
      { buffer: await workbook(ROSTER, EVENT), name: "roster.xlsx" },
      "https://example.test",
    );
    if (!result.ok) throw new Error("upload failed");

    setClock(30);
    await runTick(deps);

    reply("priya@guest.test", "Yes! Sorry for the delay, I'll be there", 31);
    setClock(32);
    const late = await runTick(deps);
    expect(late.replies_applied).toBe(0);

    const status = await buildRunStatus(result.run_id, now);
    const priya = status?.guests.find((g) => g.guest_id === "G003");
    expect(priya?.status).toBe("NO_REPLY");
    expect(priya?.replies[0]?.outcome).toBe("ignored_late");
    expect(priya?.replies[0]?.text).toMatch(/sorry for the delay/i);
  });
});

describe("the tick is safe to call at any time", () => {
  it("does nothing when nothing is due", async () => {
    setClock(0);
    const result = await handleUpload(
      deps,
      { buffer: await workbook(ROSTER, EVENT), name: "roster.xlsx" },
      "https://example.test",
    );
    if (!result.ok) throw new Error("upload failed");
    const before = sent.length;

    setClock(1);
    for (let i = 0; i < 5; i++) await runTick(deps);
    expect(sent).toHaveLength(before);
  });

  it("never sends the same email twice, however often it runs", async () => {
    setClock(0);
    await handleUpload(
      deps,
      { buffer: await workbook(ROSTER, EVENT), name: "roster.xlsx" },
      "https://example.test",
    );
    reply("neha@guest.test", "Yes, just me", 1);

    setClock(12);
    await runTick(deps);
    await runTick(deps);
    await runTick(deps);

    setClock(35);
    await runTick(deps);
    await runTick(deps);

    const counted = new Map<string, number>();
    for (const email of sent) {
      const key = `${email.to}|${email.subject}`;
      counted.set(key, (counted.get(key) ?? 0) + 1);
    }
    for (const [key, count] of counted) {
      expect(`${key} sent ${count} time(s)`).toBe(`${key} sent 1 time(s)`);
    }
  });

  it("retries an email that failed to send, without duplicating it", async () => {
    setClock(0);
    failSendsMatching = /You're invited/;
    const result = await handleUpload(
      deps,
      { buffer: await workbook(ROSTER.slice(0, 2), EVENT), name: "roster.xlsx" },
      "https://example.test",
    );
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error("upload failed");
    expect(result.invites_sent).toBe(0);
    expect(result.invites_pending).toBe(2);
    expect(result.warnings.join(" ")).toMatch(/could not be sent yet/i);

    // Gmail recovers; the next tick finishes the job.
    failSendsMatching = null;
    setClock(1);
    const recovery = await runTick(deps);
    expect(recovery.emails_sent).toBe(2);
    expect(sent).toHaveLength(2);

    // And does not send them a second time.
    setClock(2);
    await runTick(deps);
    expect(sent).toHaveLength(2);
  });

  it("gives up after three attempts rather than retrying forever", async () => {
    setClock(0);
    failSendsMatching = /You're invited/;
    await handleUpload(
      deps,
      { buffer: await workbook(ROSTER.slice(0, 1), EVENT), name: "roster.xlsx" },
      "https://example.test",
    );
    for (let i = 1; i <= 5; i++) {
      setClock(i);
      await runTick(deps);
    }
    const invite = memory.allEmails().find((e) => e.kind === "invite");
    expect(invite?.attempts).toBe(3);
    expect(invite?.status).toBe("failed");
    expect(sent).toHaveLength(0);
  });
});

describe("messages that are not guest replies", () => {
  it("ignores mail from someone who is not on the list, and keeps none of it", async () => {
    setClock(0);
    const result = await handleUpload(
      deps,
      { buffer: await workbook(ROSTER, EVENT), name: "roster.xlsx" },
      "https://example.test",
    );
    if (!result.ok) throw new Error("upload failed");

    reply("bank@statements.test", "Your statement is ready", 1, {
      subject: "Your monthly statement",
    });
    setClock(2);
    const tick = await runTick(deps);
    expect(tick.replies_applied).toBe(0);

    const status = await buildRunStatus(result.run_id, now);
    expect(status?.activity.filter((a) => a.direction === "in")).toHaveLength(0);
  });

  it("ignores a guest reply whose subject has lost the event tag", async () => {
    setClock(0);
    const result = await handleUpload(
      deps,
      { buffer: await workbook(ROSTER, EVENT), name: "roster.xlsx" },
      "https://example.test",
    );
    if (!result.ok) throw new Error("upload failed");

    reply("neha@guest.test", "Yes count me in", 1, { subject: "dinner" });
    setClock(2);
    expect((await runTick(deps)).replies_applied).toBe(0);

    const status = await buildRunStatus(result.run_id, now);
    const neha = status?.guests.find((g) => g.guest_id === "G001");
    expect(neha?.status).toBe("AWAITING");
    expect(neha?.replies[0]?.outcome).toBe("ignored_no_event_tag");
  });

  it("reads a reply from a guest who is on the agent's own mailbox", async () => {
    // A host who is also attending, or a demo run, puts the sending mailbox
    // on the guest list. Discarding inbound mail by From address would drop
    // that guest's replies forever and never say why.
    process.env.GMAIL_USER = "events@basilbrass.test";
    setClock(0);
    const roster: GuestSpec[] = [
      ["G001", "Neha Joshi", "neha@guest.test", "No"],
      ["G002", "The Organiser", "events@basilbrass.test", "No"],
    ];
    const result = await handleUpload(
      deps,
      { buffer: await workbook(roster, EVENT), name: "roster.xlsx" },
      "https://example.test",
    );
    if (!result.ok) throw new Error("upload failed");

    reply("events@basilbrass.test", "Yes, count me in - just me", 1);
    setClock(2);
    expect((await runTick(deps)).replies_applied).toBe(1);

    const status = await buildRunStatus(result.run_id, now);
    expect(status?.guests.find((g) => g.guest_id === "G002")?.status).toBe(
      "ATTENDING",
    );
  });

  it("ignores the copy of an email the agent itself sent", async () => {
    process.env.GMAIL_USER = "events@basilbrass.test";
    setClock(0);
    // The guest IS the sending mailbox, so our own copy of the invitation
    // matches a guest by address and carries the event tag. Only the
    // Message-ID distinguishes it from a real reply.
    const roster: GuestSpec[] = [
      ["G001", "Neha Joshi", "neha@guest.test", "No"],
      ["G002", "The Organiser", "events@basilbrass.test", "No"],
    ];
    const result = await handleUpload(
      deps,
      { buffer: await workbook(roster, EVENT), name: "roster.xlsx" },
      "https://example.test",
    );
    if (!result.ok) throw new Error("upload failed");

    // An invitation we sent, appearing in the inbox with the Message-ID the
    // server gave it. It must not be read back as a guest reply.
    const sentId = memory.allEmails().find((e) => e.kind === "invite")?.message_id;
    expect(sentId).toBeTruthy();
    mailbox.push({
      messageId: sentId as string,
      fromAddress: "events@basilbrass.test",
      fromName: "Basil & Brass Events",
      subject: "[EV-TEST] You're invited",
      receivedAt: new Date(START.getTime() + minute),
      text: "Will you be joining us? Yes, I'll be there",
      headers: {},
    });

    setClock(2);
    expect((await runTick(deps)).replies_applied).toBe(0);

    const status = await buildRunStatus(result.run_id, now);
    expect(status?.guests.find((g) => g.guest_id === "G002")?.status).toBe(
      "AWAITING",
    );
  });

  it("ignores an out-of-office auto-reply", async () => {
    setClock(0);
    const result = await handleUpload(
      deps,
      { buffer: await workbook(ROSTER, EVENT), name: "roster.xlsx" },
      "https://example.test",
    );
    if (!result.ok) throw new Error("upload failed");

    reply("neha@guest.test", "I am currently away from my desk.", 1, {
      subject: "Automatic reply: [EV-TEST] You're invited",
      headers: { "auto-submitted": "auto-replied" },
    });
    setClock(2);
    expect((await runTick(deps)).replies_applied).toBe(0);

    const status = await buildRunStatus(result.run_id, now);
    const neha = status?.guests.find((g) => g.guest_id === "G001");
    expect(neha?.status).toBe("AWAITING");
    // An auto-reply is not a reply, so the reminders still run.
    setClock(10);
    await runTick(deps);
    expect(toGuest("G001").map((s) => s.subject)).toContain(
      "[EV-TEST] Reminder: please RSVP for Annual Client Dinner",
    );
  });

  /**
   * A real bounce comes from mailer-daemon, never from the guest, and names
   * the failed address in a header or in its own body. An earlier version of
   * this test sent the bounce *from the guest's address*, which no mail server
   * does - and that made a bug invisible: the engine matched the sender
   * against the roster before looking for a bounce, so every genuine bounce
   * was thrown away as mail from a stranger.
   */
  function pushBounce(
    guestEmail: string,
    options: { useHeader?: boolean; at?: number } = {},
  ): void {
    const { useHeader = true, at: atMinute = 1 } = options;
    mailbox.push({
      messageId: `<bounce-${mailbox.length + 1}@mail.googlemail.com>`,
      fromAddress: "mailer-daemon@googlemail.com",
      fromName: "Mail Delivery Subsystem",
      subject: "Delivery Status Notification (Failure)",
      receivedAt: new Date(START.getTime() + atMinute * minute),
      text: [
        "Address not found",
        "",
        `Your message wasn't delivered to ${guestEmail} because the address`,
        "couldn't be found, or is unable to receive mail.",
        "",
        "The response was:",
        "550 5.1.1 The email account that you tried to reach does not exist.",
      ].join("\n"),
      headers: {
        "content-type": "multipart/report; report-type=delivery-status",
        ...(useHeader ? { "x-failed-recipients": guestEmail } : {}),
      },
    });
  }

  it("records a bounce that names the address in a header", async () => {
    setClock(0);
    const result = await handleUpload(
      deps,
      { buffer: await workbook(ROSTER, EVENT), name: "roster.xlsx" },
      "https://example.test",
    );
    if (!result.ok) throw new Error("upload failed");

    pushBounce("neha@guest.test");
    setClock(2);
    const tick = await runTick(deps);
    expect(tick.bounces).toBe(1);

    const status = await buildRunStatus(result.run_id, now);
    expect(status?.guests.find((g) => g.guest_id === "G001")?.bounced).toBe(true);
  });

  it("reads the failed address out of the bounce body when there is no header", async () => {
    setClock(0);
    const result = await handleUpload(
      deps,
      { buffer: await workbook(ROSTER, EVENT), name: "roster.xlsx" },
      "https://example.test",
    );
    if (!result.ok) throw new Error("upload failed");

    pushBounce("arjun@guest.test", { useHeader: false });
    setClock(2);
    expect((await runTick(deps)).bounces).toBe(1);

    const status = await buildRunStatus(result.run_id, now);
    expect(status?.guests.find((g) => g.guest_id === "G002")?.bounced).toBe(true);
  });

  it("tells the host at once, naming the guest and the address", async () => {
    setClock(0);
    const result = await handleUpload(
      deps,
      { buffer: await workbook(ROSTER, EVENT), name: "roster.xlsx" },
      "https://example.test",
    );
    if (!result.ok) throw new Error("upload failed");

    pushBounce("neha@guest.test");
    setClock(2);
    await runTick(deps);

    const alert = sent.find((s) => s.subject.includes("Undeliverable address"));
    expect(alert).toBeDefined();
    expect(alert?.to).toBe("host@basilbrass.test");
    expect(alert?.subject).toBe("[EV-TEST] Undeliverable address [G001]");
    expect(alert?.text).toContain("neha@guest.test");
    expect(alert?.text).toContain("Guest ID: G001");
    expect(alert?.text).toMatch(/has not seen the invitation/i);
  });

  it("stops writing to an address that bounced", async () => {
    setClock(0);
    const result = await handleUpload(
      deps,
      { buffer: await workbook(ROSTER, EVENT), name: "roster.xlsx" },
      "https://example.test",
    );
    if (!result.ok) throw new Error("upload failed");

    pushBounce("neha@guest.test");
    setClock(2);
    await runTick(deps);
    const toNehaAfterBounce = toGuest("G001").length;

    // Both reminder slots pass. A working address would get two more emails.
    setClock(10);
    await runTick(deps);
    setClock(20);
    await runTick(deps);
    expect(toGuest("G001")).toHaveLength(toNehaAfterBounce);

    // And a guest whose address works is still reminded as normal.
    expect(toGuest("G003").map((s) => s.subject)).toContain(
      "[EV-TEST] Reminder: please RSVP for Annual Client Dinner",
    );

    // The bounced guest is counted as NO_REPLY, not quietly dropped.
    setClock(30);
    await runTick(deps);
    const status = await buildRunStatus(result.run_id, now);
    expect(status?.guests.find((g) => g.guest_id === "G001")?.status).toBe("NO_REPLY");
  });

  it("keeps nothing from a bounce about somebody who is not a guest", async () => {
    setClock(0);
    const result = await handleUpload(
      deps,
      { buffer: await workbook(ROSTER, EVENT), name: "roster.xlsx" },
      "https://example.test",
    );
    if (!result.ok) throw new Error("upload failed");

    pushBounce("someone.else@elsewhere.test");
    setClock(2);
    expect((await runTick(deps)).bounces).toBe(0);

    const status = await buildRunStatus(result.run_id, now);
    expect(status?.guests.every((g) => !g.bounced)).toBe(true);
    expect(sent.some((s) => s.subject.includes("Undeliverable"))).toBe(false);
  });
});

describe("opt-outs", () => {
  it("never emails an opted-out guest again, even when waitlisted", async () => {
    setClock(0);
    // Capacity 1: the second acceptance must be waitlisted.
    const result = await handleUpload(
      deps,
      {
        buffer: await workbook(ROSTER.slice(0, 2), [
          "EV-TEST",
          "Tiny Dinner",
          1,
          "host@basilbrass.test",
          10,
          30,
        ]),
        name: "roster.xlsx",
      },
      "https://example.test",
    );
    if (!result.ok) throw new Error("upload failed");

    reply("neha@guest.test", "Yes, just me", 1);
    reply("arjun@guest.test", "Yes I'll be there. Also please stop emailing me.", 2);

    setClock(3);
    await runTick(deps);
    setClock(30);
    await runTick(deps);

    const status = await buildRunStatus(result.run_id, now);
    // Arjun accepted, so he stays in the allocation - he is simply not emailed.
    expect(status?.guests.find((g) => g.guest_id === "G002")?.status).toBe("WAITLISTED");
    expect(toGuest("G002").map((s) => s.subject)).toEqual([
      "[EV-TEST] You're invited: Tiny Dinner – please RSVP",
    ]);

    const report = status?.report ?? "";
    expect(report).toContain("G001 | ATTENDING | 1");
    expect(report).toContain("G002 | WAITLISTED | 0");
  });
});

describe("a rejected upload", () => {
  it("emails the host and contacts no guest", async () => {
    setClock(0);
    const bad = await workbook(
      [["G001", "Neha Joshi", "not-an-email", "Yes"]],
      ["EV-BAD", "Broken", 10, "host@basilbrass.test", 5, 20],
    );
    const result = await handleUpload(deps, { buffer: bad, name: "broken.xlsx" }, "https://example.test");

    expect(result.ok).toBe(false);
    if (result.ok) throw new Error("expected a rejection");
    expect(result.host_notified).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe("host@basilbrass.test");
    expect(sent[0].subject).toBe(
      "[EV-BAD] Upload error – guest list not processed",
    );
    expect(sent[0].text).toMatch(/no invitations have been sent/i);
    expect(sent[0].text).toMatch(/only once a corrected file has been/i);
    expect(await memory.listRuns()).toHaveLength(0);
  });

  it("says nothing to anyone when the host address itself is unusable", async () => {
    setClock(0);
    const bad = await workbook(
      [["G001", "Neha Joshi", "neha@guest.test", "Yes"]],
      ["EV-BAD", "Broken", 10, "not-an-email", 5, 20],
    );
    const result = await handleUpload(deps, { buffer: bad, name: "broken.xlsx" }, "https://example.test");
    expect(result.ok).toBe(false);
    expect(sent).toHaveLength(0);
  });
});

describe("re-uploading the same event ID", () => {
  it("creates a separate run that does not disturb the first", async () => {
    setClock(0);
    const first = await handleUpload(
      deps,
      { buffer: await workbook(ROSTER.slice(0, 2), EVENT), name: "roster.xlsx" },
      "https://example.test",
    );
    setClock(1);
    const second = await handleUpload(
      deps,
      { buffer: await workbook(ROSTER.slice(0, 2), EVENT), name: "roster.xlsx" },
      "https://example.test",
    );

    expect(first.ok && second.ok).toBe(true);
    if (!first.ok || !second.ok) throw new Error("upload failed");
    expect(first.run_id).not.toBe(second.run_id);
    expect(first.event_id).toBe(second.event_id);
    // Both runs sent their own invitations.
    expect(sent).toHaveLength(4);

    // A reply with the shared tag lands on the most recent run.
    reply("neha@guest.test", "Yes, just me", 2);
    setClock(3);
    await runTick(deps);

    const older = await buildRunStatus(first.run_id, now);
    const newer = await buildRunStatus(second.run_id, now);
    expect(newer?.guests.find((g) => g.guest_id === "G001")?.status).toBe("ATTENDING");
    expect(older?.guests.find((g) => g.guest_id === "G001")?.status).toBe("AWAITING");
  });
});
