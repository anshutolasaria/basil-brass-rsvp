import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseWorkbook } from "@/lib/core/workbook";
import type { ParsedWorkbook } from "@/lib/core/types";

const FIXTURES = join(import.meta.dirname, "fixtures");

async function parse(name: string): Promise<ParsedWorkbook> {
  return parseWorkbook(await readFile(join(FIXTURES, name)));
}

function messages(result: ParsedWorkbook): string {
  return result.errors.map((e) => `${e.sheet}|${e.field}|${e.message}`).join("\n");
}

describe("files that must be accepted", () => {
  it("accepts the standard roster", async () => {
    const result = await parse("valid.xlsx");
    expect(messages(result)).toBe("");
    expect(result.ok).toBe(true);
    expect(result.guests).toHaveLength(8);
    expect(result.event?.event_id).toBe("EV-01");
    expect(result.event?.venue_capacity).toBe(60);
    expect(result.event?.reminder_gap_minutes).toBe(15);
    expect(result.event?.rsvp_window_minutes).toBe(45);
    expect(result.guests[0].vip).toBe(true);
    expect(result.guests[1].vip).toBe(false);
  });

  it("accepts numbers that arrive as numeric strings", async () => {
    const result = await parse("valid-numeric-strings.xlsx");
    expect(result.ok).toBe(true);
    expect(result.event?.venue_capacity).toBe(40);
    expect(result.event?.reminder_gap_minutes).toBe(10);
    expect(result.event?.rsvp_window_minutes).toBe(30);
  });

  it("matches sheet names and headers case-insensitively, trimming spaces", async () => {
    const result = await parse("valid-messy-headers.xlsx");
    expect(messages(result)).toBe("");
    expect(result.ok).toBe(true);
    // The blank row in the middle is ignored, not treated as a guest.
    expect(result.guests).toHaveLength(2);
    // Display casing is kept; matching uses the lower-cased copy.
    expect(result.guests[0].email).toBe("NEHA.JOSHI@Example.com");
    expect(result.guests[0].email_lc).toBe("neha.joshi@example.com");
    expect(result.guests[0].name).toBe("Neha Joshi");
    expect(result.guests[0].vip).toBe(true);
    expect(result.guests[1].vip).toBe(false);
  });

  it("accepts a 120-guest roster", async () => {
    const result = await parse("valid-120-guests.xlsx");
    expect(result.ok).toBe(true);
    expect(result.guests).toHaveLength(120);
    expect(new Set(result.guests.map((g) => g.guest_id)).size).toBe(120);
  });

  it("treats a missing vip column as a warning, not a rejection", async () => {
    const result = await parse("valid-no-vip-column.xlsx");
    expect(result.ok).toBe(true);
    expect(result.guests.every((g) => g.vip === false)).toBe(true);
    expect(result.warnings.join(" ")).toMatch(/no 'vip' column/i);
  });
});

describe("files that are accepted with a warning", () => {
  it("warns when the RSVP window is longer than two hours", async () => {
    const result = await parse("warn-long-window.xlsx");
    expect(result.ok).toBe(true);
    expect(result.warnings.join(" ")).toMatch(/over two hours/i);
  });

  it("warns when no reminder can fit inside the window", async () => {
    const result = await parse("warn-gap-not-smaller.xlsx");
    expect(result.ok).toBe(true);
    expect(result.warnings.join(" ")).toMatch(/no reminder will fit/i);
  });

  it("uses the first Event row and warns about the rest", async () => {
    const result = await parse("warn-two-event-rows.xlsx");
    expect(result.ok).toBe(true);
    expect(result.event?.event_id).toBe("EV-FIRST");
    expect(result.warnings.join(" ")).toMatch(/2 data rows/i);
  });
});

describe("files that must be rejected", () => {
  it("rejects a zero-byte file", async () => {
    const result = await parse("bad-empty.xlsx");
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/empty \(0 bytes\)/i);
  });

  it("rejects something that is not a workbook", async () => {
    const result = await parse("bad-not-a-workbook.xlsx");
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/could not be read as an \.xlsx/i);
  });

  it("rejects a file over 4 MB", async () => {
    const result = await parse("bad-too-large.xlsx");
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/limit is 4 MB/i);
  });

  it("rejects a workbook with no Guests sheet", async () => {
    const result = await parse("bad-missing-guests-sheet.xlsx");
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/no sheet named 'Guests'/i);
  });

  it("rejects a workbook with no Event sheet", async () => {
    const result = await parse("bad-missing-event-sheet.xlsx");
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/no sheet named 'Event'/i);
  });

  it("rejects a missing required column", async () => {
    const result = await parse("bad-missing-email-column.xlsx");
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/no 'email' column/i);
  });

  it("rejects an empty guest list", async () => {
    const result = await parse("bad-empty-guest-list.xlsx");
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/guest list is empty/i);
  });

  it("names every guest row that is missing a field", async () => {
    const result = await parse("bad-missing-guest-fields.xlsx");
    expect(result.ok).toBe(false);
    // All three problems are reported, not just the first.
    expect(result.errors).toHaveLength(3);
    const byField = result.errors.map((e) => `${e.field}@${e.row}`);
    expect(byField).toContain("guest_id@3");
    expect(byField).toContain("email@4");
    expect(byField).toContain("name@5");
    const emailError = result.errors.find((e) => e.field === "email");
    expect(emailError?.guest_id).toBe("G003");
    expect(emailError?.sheet).toBe("Guests");
    expect(emailError?.message).toBe("email is missing.");
  });

  it("rejects badly formatted guest emails", async () => {
    const result = await parse("bad-email-format.xlsx");
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(2);
    expect(messages(result)).toMatch(/is not a valid email address/i);
  });

  it("holds a well-formed address that is almost certainly a typo", async () => {
    const result = await parse("bad-email-typo.xlsx");
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(2);

    const bad = result.errors.find((e) => e.guest_id === "G002");
    expect(bad?.message).toContain("abc@gmail.cm");
    expect(bad?.message).toContain("Did you mean 'abc@gmail.com'?");

    const misspelt = result.errors.find((e) => e.guest_id === "G003");
    expect(misspelt?.message).toContain("priya@gmail.com");

    // The correct address on the same sheet is left alone.
    expect(result.errors.some((e) => e.guest_id === "G001")).toBe(false);
  });

  it("rejects duplicate guest ids", async () => {
    const result = await parse("bad-duplicate-guest-id.xlsx");
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/'G001' is already used on row 2/i);
  });

  it("rejects duplicate emails, ignoring case", async () => {
    const result = await parse("bad-duplicate-email.xlsx");
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/already used on row 2/i);
  });

  it("rejects an Event sheet with no data row", async () => {
    const result = await parse("bad-no-event-row.xlsx");
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/header but no data row/i);
  });

  it("rejects a missing event_id", async () => {
    const result = await parse("bad-missing-event-id.xlsx");
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/event_id is missing/i);
  });

  it("rejects a badly formatted host_email", async () => {
    const result = await parse("bad-host-email.xlsx");
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/host_email .* is not a valid email/i);
  });

  it("rejects a non-numeric venue_capacity", async () => {
    const result = await parse("bad-capacity.xlsx");
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/venue_capacity must be a whole number/i);
  });

  it("rejects a venue_capacity of zero", async () => {
    const result = await parse("bad-capacity-zero.xlsx");
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/at least 1/i);
  });

  it("rejects non-positive timers", async () => {
    const result = await parse("bad-timers.xlsx");
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/reminder_gap_minutes must be a positive number/i);
    expect(messages(result)).toMatch(/rsvp_window_minutes must be a positive number/i);
  });

  it("rejects a vip value it does not understand", async () => {
    const result = await parse("bad-vip-value.xlsx");
    expect(result.ok).toBe(false);
    expect(messages(result)).toMatch(/vip value 'Perhaps' is not understood/i);
  });

  it("collects every problem in a thoroughly broken file", async () => {
    const result = await parse("bad-everything.xlsx");
    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeGreaterThanOrEqual(7);
    const fields = new Set(result.errors.map((e) => e.field));
    expect(fields).toContain("email");
    expect(fields).toContain("vip");
    expect(fields).toContain("guest_id");
    expect(fields).toContain("name");
    expect(fields).toContain("event_id");
    expect(fields).toContain("host_email");
    expect(fields).toContain("venue_capacity");
  });

  it("never throws, whatever bytes it is given", async () => {
    const garbage = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0x00, 0xff, 0xfe, 0x42]);
    const result = await parseWorkbook(garbage);
    expect(result.ok).toBe(false);
    expect(result.errors.length).toBeGreaterThan(0);
  });
});
