import { describe, expect, it } from "vitest";
import {
  extractEventTags,
  isAutoReply,
  isBounce,
  stripQuotedText,
  subjectHasEventTag,
} from "@/lib/core/text";
import {
  clarifyEmail,
  escalationEmail,
  finalReportEmail,
  inviteEmail,
  reminderEmail,
  uploadErrorEmail,
  waitlistEmail,
  type EventContext,
} from "@/lib/mail/templates";
import { finalise } from "@/lib/core/seating";

describe("stripQuotedText", () => {
  it("cuts everything from the first quoted line", () => {
    expect(
      stripQuotedText("Yes please.\n\n> You're invited to the dinner\n> Please RSVP"),
    ).toBe("Yes please.");
  });

  it("cuts a Gmail attribution line", () => {
    expect(
      stripQuotedText(
        "Count me in.\nOn Mon, 1 Dec 2026 at 10:00, Basil & Brass <a@b.com> wrote:\nYou're invited",
      ),
    ).toBe("Count me in.");
  });

  it("cuts an Outlook original-message separator", () => {
    expect(
      stripQuotedText("No thanks.\n-----Original Message-----\nFrom: events@b.com"),
    ).toBe("No thanks.");
  });

  it("cuts a signature block", () => {
    expect(stripQuotedText("Yes!\n\n-- \nNeha Joshi\nPartner")).toBe("Yes!");
  });

  it("cuts a phone footer", () => {
    expect(stripQuotedText("Yes\n\nSent from my iPhone")).toBe("Yes");
  });

  it("falls back to the original when stripping would leave nothing", () => {
    expect(stripQuotedText("> Yes I am coming")).toBe("Yes I am coming");
  });

  it("returns an empty string for an empty body", () => {
    expect(stripQuotedText("")).toBe("");
  });
});

describe("event tags in subjects", () => {
  it("finds the tag through Re: and Fwd: prefixes", () => {
    expect(subjectHasEventTag("Re: [EV-01] You're invited", "EV-01")).toBe(true);
    expect(subjectHasEventTag("Fwd: Re: [EV-01] Reminder", "EV-01")).toBe(true);
    expect(subjectHasEventTag("RE: [ev-01] reminder", "EV-01")).toBe(true);
  });

  it("does not match a different event", () => {
    expect(subjectHasEventTag("Re: [EV-02] You're invited", "EV-01")).toBe(false);
  });

  it("does not match an untagged subject", () => {
    expect(subjectHasEventTag("Re: your dinner invitation", "EV-01")).toBe(false);
  });

  it("reads every tag in a forwarded thread", () => {
    expect(extractEventTags("Fwd: [EV-01] Re: [EV-02] dinner")).toEqual([
      "EV-01",
      "EV-02",
    ]);
  });
});

describe("auto-replies and bounces", () => {
  it("spots an Auto-Submitted header", () => {
    expect(isAutoReply({ "auto-submitted": "auto-replied" }, "Re: [EV-01]", "x")).toBe(
      true,
    );
  });

  it("spots an out-of-office subject", () => {
    expect(isAutoReply({}, "Out of Office: Re: [EV-01] invite", "")).toBe(true);
  });

  it("spots an out-of-office body", () => {
    expect(
      isAutoReply({}, "Re: [EV-01]", "I am currently away from my desk until Monday."),
    ).toBe(true);
  });

  it("leaves an ordinary reply alone", () => {
    expect(isAutoReply({}, "Re: [EV-01] invite", "Yes, see you there")).toBe(false);
  });

  it("spots a mailer-daemon bounce", () => {
    expect(
      isBounce("mailer-daemon@googlemail.com", {}, "Delivery Status Notification (Failure)"),
    ).toBe(true);
  });

  it("spots an undeliverable subject", () => {
    expect(isBounce("postmaster@example.com", {}, "Undeliverable: [EV-01]")).toBe(true);
  });

  it("leaves a guest reply alone", () => {
    expect(isBounce("neha@example.com", {}, "Re: [EV-01] invite")).toBe(false);
  });
});

const EVENT: EventContext = {
  event_id: "EV-01",
  event_name: "Annual Client Dinner",
  host_email: "host@example.com",
  venue_capacity: 60,
  window_closes_at: new Date("2026-12-01T05:30:00Z"), // 11:00 IST
};

const GUEST = {
  guest_id: "G004",
  name: "Rohit Deshpande",
  email: "rohit@example.com",
  vip: true,
};

describe("email templates", () => {
  it("starts every subject with the event ID in square brackets", () => {
    const tally = finalise([], 60);
    const subjects = [
      inviteEmail(EVENT, GUEST).subject,
      reminderEmail(EVENT, GUEST, 1).subject,
      clarifyEmail(EVENT, GUEST).subject,
      waitlistEmail(EVENT, GUEST).subject,
      escalationEmail(EVENT, GUEST, 2).subject,
      finalReportEmail(EVENT, tally).subject,
      uploadErrorEmail("EV-01", [], "roster.xlsx").subject,
    ];
    for (const subject of subjects) {
      expect(subject.startsWith("[EV-01]")).toBe(true);
    }
  });

  it("uses the exact specified subjects", () => {
    expect(inviteEmail(EVENT, GUEST).subject).toBe(
      "[EV-01] You're invited: Annual Client Dinner – please RSVP",
    );
    expect(reminderEmail(EVENT, GUEST, 1).subject).toBe(
      "[EV-01] Reminder: please RSVP for Annual Client Dinner",
    );
    expect(clarifyEmail(EVENT, GUEST).subject).toBe(
      "[EV-01] Quick check: are you joining us?",
    );
    expect(waitlistEmail(EVENT, GUEST).subject).toBe(
      "[EV-01] You're on the waitlist for Annual Client Dinner",
    );
    expect(escalationEmail(EVENT, GUEST, 2).subject).toBe("[EV-01] ESCALATION [G004]");
    expect(finalReportEmail(EVENT, finalise([], 60)).subject).toBe(
      "[EV-01] Final headcount",
    );
  });

  it("asks the three questions in the invitation", () => {
    const body = inviteEmail(EVENT, GUEST).body.toLowerCase();
    expect(body).toMatch(/able to join/);
    expect(body).toMatch(/bringing anyone/);
    expect(body).toMatch(/dietary requirements/);
    expect(body).toMatch(/reply to this email/);
  });

  it("puts the required sentence in the escalation, with the guest's details", () => {
    const body = escalationEmail(EVENT, GUEST, 2).body;
    expect(body).toContain(
      "This VIP has not replied. They are NOT counted in the headcount. This is your call.",
    );
    expect(body).toContain("Guest ID: G004");
    expect(body).toContain("Name: Rohit Deshpande");
    expect(body).toContain("Email: rohit@example.com");
    expect(body).toContain("Reminders sent: 2");
  });

  it("says plainly that a waitlisted guest has no confirmed seat", () => {
    const body = waitlistEmail(EVENT, GUEST).body;
    expect(body).toMatch(/do not have a confirmed seat/i);
    expect(body).toMatch(/waitlist/i);
  });

  it("uses the Basil & Brass fallback subject when there is no event ID", () => {
    expect(uploadErrorEmail(null, [], "roster.xlsx").subject).toBe(
      "[Basil & Brass] Upload error – guest list not processed",
    );
  });

  it("lists every validation problem in the upload-error email", () => {
    const body = uploadErrorEmail(
      "EV-01",
      [
        {
          sheet: "Guests",
          row: 4,
          guest_id: "G003",
          field: "email",
          message: "email is missing.",
        },
      ],
      "roster.xlsx",
    ).body;
    expect(body).toContain("Guests sheet, row 4, (G003): email is missing.");
    expect(body).toMatch(/no invitations were sent/i);
  });

  it("mentions no caterer anywhere", () => {
    const tally = finalise([], 60);
    const everything = [
      inviteEmail(EVENT, GUEST),
      reminderEmail(EVENT, GUEST, 1),
      clarifyEmail(EVENT, GUEST),
      waitlistEmail(EVENT, GUEST),
      escalationEmail(EVENT, GUEST, 0),
      finalReportEmail(EVENT, tally),
      uploadErrorEmail("EV-01", [], "x.xlsx"),
    ]
      .map((e) => `${e.subject}\n${e.body}`)
      .join("\n")
      .toLowerCase();
    expect(everything).not.toMatch(/cater/);
  });

  it("sends the final report body with nothing wrapped around it", () => {
    const tally = finalise([], 60);
    expect(finalReportEmail(EVENT, tally).body).toBe(
      "\nTotal headcount: 0\n\nDietary requirements:\nNone",
    );
  });
});
