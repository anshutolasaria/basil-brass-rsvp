import { describe, expect, it } from "vitest";
import {
  bounceAlertEmail,
  clarifyEmail,
  escalationEmail,
  finalReportEmail,
  inviteEmail,
  reminderEmail,
  uploadErrorEmail,
  waitlistEmail,
  type EventContext,
  type GuestContext,
} from "@/lib/mail/templates";
import { finalise } from "@/lib/core/seating";

const EVENT: EventContext = {
  event_id: "EV-01",
  event_name: "Annual Client Dinner",
  host_email: "host@example.com",
  venue_capacity: 60,
  agency_email: "events@basilbrass.test",
  invites_started_at: new Date("2026-12-01T04:45:00Z"),
  window_closes_at: new Date("2026-12-01T05:30:00Z"),
};

const GUEST: GuestContext = {
  guest_id: "G004",
  name: "Rohit Deshpande",
  email: "rohit@example.com",
  vip: true,
};

const guestFacing = () => [
  inviteEmail(EVENT, GUEST),
  reminderEmail(EVENT, GUEST, 1),
  reminderEmail(EVENT, GUEST, 2),
  clarifyEmail(EVENT, GUEST),
];

describe("the HTML half of each email", () => {
  it("is present on every message that has a designed version", () => {
    for (const content of [
      ...guestFacing(),
      waitlistEmail(EVENT, GUEST),
      escalationEmail(EVENT, GUEST, 2),
      bounceAlertEmail(EVENT, GUEST),
    ]) {
      expect(content.html).toBeTruthy();
      expect(content.html).toContain("<!doctype html>");
    }
  });

  it("always carries the plain-text body as well", () => {
    for (const content of [
      ...guestFacing(),
      waitlistEmail(EVENT, GUEST),
      escalationEmail(EVENT, GUEST, 2),
      bounceAlertEmail(EVENT, GUEST),
      uploadErrorEmail("EV-01", [], "roster.xlsx"),
      finalReportEmail(EVENT, finalise([], 60)),
    ]) {
      expect(content.body.length).toBeGreaterThan(40);
    }
  });

  /**
   * The format of the headcount is specified character for character, so the
   * one email whose body is compared against a specification stays plain
   * text. An HTML alternative would be a second body for a reader to quote.
   */
  it("is deliberately absent from the final headcount", () => {
    expect(finalReportEmail(EVENT, finalise([], 60)).html).toBeUndefined();
  });

  it("loads nothing from the network, so a blocked client still shows it", () => {
    for (const content of guestFacing()) {
      expect(content.html).not.toMatch(/<img/i);
      expect(content.html).not.toMatch(/<link/i);
      expect(content.html).not.toMatch(/https?:\/\/(?!schemas)/);
      expect(content.html).not.toMatch(/<script/i);
    }
  });
});

describe("the one-tap answers", () => {
  it("offers exactly two: coming, and not coming", () => {
    for (const content of guestFacing()) {
      const mailtos = [...(content.html ?? "").matchAll(/href="mailto:[^"]*"/g)];
      expect(mailtos).toHaveLength(2);
      expect(content.html).toContain("Yes, I&#39;ll be there");
      expect(content.html).toContain("Sorry, I can&#39;t make it");
    }
  });

  /**
   * The host needs a decision. Offering "not sure" as a button invites the
   * one answer that cannot be acted on - a guest who genuinely is unsure can
   * still say so in their own words, and the clarifying email still follows.
   */
  it("never offers 'not sure' as a button", () => {
    for (const content of guestFacing()) {
      expect(content.html?.toLowerCase()).not.toContain("not sure yet");
      expect(content.html?.toLowerCase()).not.toContain(">i'm not sure");
    }
  });

  it("opens a reply tagged with the event, so it can be matched back", () => {
    const html = inviteEmail(EVENT, GUEST).html ?? "";
    const href = html.match(/href="(mailto:[^"]+)"/)?.[1] ?? "";
    const url = new URL(href.replace("mailto:", "mailto://"));
    expect(href).toContain("events@basilbrass.test");
    expect(decodeURIComponent(url.searchParams.get("subject") ?? "")).toBe(
      "Re: [EV-01] Annual Client Dinner",
    );
  });

  it("pre-writes a reply that asks only about extra guests", () => {
    const html = inviteEmail(EVENT, GUEST).html ?? "";
    const href = [...html.matchAll(/href="(mailto:[^"]+)"/g)][0][1];
    const body = decodeURIComponent(
      new URL(href.replace("mailto:", "mailto://")).searchParams.get("body") ?? "",
    );
    expect(body).toContain("Bringing with me: no one");
    expect(body).toContain("Dietary requirements: none");
    expect(body.toLowerCase()).not.toContain("in total");
    expect(body.toLowerCase()).not.toContain("including yourself");
  });
});

describe("data from the spreadsheet in the HTML", () => {
  const awkward: GuestContext = {
    guest_id: "G<9>",
    name: 'Neha "The Boss" <Joshi> & Co',
    email: "neha+<tag>@example.com",
    vip: true,
  };

  it("is escaped wherever the full name is printed", () => {
    // The escalation and the bounce alert are the emails that quote a guest's
    // name and address back to the host in full.
    for (const html of [
      escalationEmail(EVENT, awkward, 2).html ?? "",
      bounceAlertEmail(EVENT, awkward).html ?? "",
    ]) {
      expect(html).toContain("Neha &quot;The Boss&quot; &lt;Joshi&gt; &amp; Co");
      expect(html).toContain("neha+&lt;tag&gt;@example.com");
      expect(html).not.toContain("<Joshi>");
      expect(html).not.toContain("G<9>");
    }
  });

  it("escapes the greeting, which uses only the first name", () => {
    const html =
      inviteEmail(EVENT, {
        ...awkward,
        name: "<script>alert(1)</script> Joshi",
      }).html ?? "";
    expect(html).toContain("&lt;script&gt;alert(1)&lt;/script&gt;");
    expect(html).not.toContain("<script>alert(1)");
  });

  it("escapes an event name with markup in it", () => {
    const html =
      inviteEmail({ ...EVENT, event_name: "Dinner <b>2026</b>" }, GUEST).html ?? "";
    expect(html).toContain("Dinner &lt;b&gt;2026&lt;/b&gt;");
  });
});
