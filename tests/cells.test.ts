import { describe, expect, it } from "vitest";
import {
  cellToNumber,
  cellToString,
  isValidEmail,
  normaliseHeader,
  parseVip,
  suggestEmailCorrection,
} from "@/lib/core/cells";

describe("parseVip", () => {
  it.each([
    ["Yes", true],
    ["yes", true],
    ["Y", true],
    ["y", true],
    ["TRUE", true],
    ["true", true],
    ["1", true],
    [1, true],
    [true, true],
    ["No", false],
    ["no", false],
    ["N", false],
    ["FALSE", false],
    ["0", false],
    [0, false],
    [false, false],
    ["", false],
    ["   ", false],
    [null, false],
    [undefined, false],
  ])("reads %o as %s", (input, expected) => {
    expect(parseVip(input)).toBe(expected);
  });

  it.each(["Perhaps", "VIP", "maybe", "2", "si"])(
    "refuses to guess at %s",
    (input) => {
      expect(parseVip(input)).toBeNull();
    },
  );
});

describe("cellToString", () => {
  it("trims plain strings", () => {
    expect(cellToString("  Neha Joshi  ")).toBe("Neha Joshi");
  });

  it("handles numbers, booleans and blanks", () => {
    expect(cellToString(60)).toBe("60");
    expect(cellToString(true)).toBe("TRUE");
    expect(cellToString(null)).toBe("");
    expect(cellToString(undefined)).toBe("");
  });

  it("flattens rich text", () => {
    expect(
      cellToString({ richText: [{ text: "Neha " }, { text: "Joshi" }] }),
    ).toBe("Neha Joshi");
  });

  it("reads a hyperlink cell's text", () => {
    expect(
      cellToString({ text: "neha@example.com", hyperlink: "mailto:neha@example.com" }),
    ).toBe("neha@example.com");
  });

  it("reads a formula's cached result and ignores formula errors", () => {
    expect(cellToString({ formula: "A1&B1", result: "G001" })).toBe("G001");
    expect(cellToString({ formula: "1/0", result: { error: "#DIV/0!" } })).toBe("");
  });
});

describe("cellToNumber", () => {
  it.each([
    [60, 60],
    ["60", 60],
    [" 45 ", 45],
    ["1,200", 1200],
    [15.5, 15.5],
    ["", null],
    ["lots", null],
    [null, null],
  ])("reads %o as %o", (input, expected) => {
    expect(cellToNumber(input)).toBe(expected);
  });
});

describe("normaliseHeader", () => {
  it.each([
    [" Guest ID ", "guest_id"],
    ["GUEST_ID", "guest_id"],
    ["Venue Capacity", "venue_capacity"],
    ["rsvp-window-minutes", "rsvp_window_minutes"],
    ["Host Email:", "host_email"],
  ])("normalises %s to %s", (input, expected) => {
    expect(normaliseHeader(input)).toBe(expected);
  });
});

describe("isValidEmail", () => {
  it.each([
    "neha.joshi@example.com",
    "a@b.co",
    "first+tag@sub.domain.org",
    "UPPER@EXAMPLE.COM",
  ])("accepts %s", (email) => {
    expect(isValidEmail(email)).toBe(true);
  });

  it("accepts an address that is well formed but probably a typo", () => {
    // .cm is Cameroon. There is nothing wrong with the shape of this address,
    // which is exactly why it has to be caught separately.
    expect(isValidEmail("abc@gmail.cm")).toBe(true);
  });

  it.each([
    "",
    "   ",
    "neha.joshi",
    "neha@",
    "@example.com",
    "neha@@example.com",
    "neha@example..com",
    "neha joshi@example.com",
    "neha@example",
    "neha@example.c0m",
    "neha<at>example.com",
  ])("rejects %s", (email) => {
    expect(isValidEmail(email)).toBe(false);
  });
});

describe("suggestEmailCorrection", () => {
  it.each<[string, string]>([
    // The address that started this: syntactically perfect, still wrong.
    ["abc@gmail.cm", "abc@gmail.com"],
    ["abc@gmail.co", "abc@gmail.com"],
    ["abc@gmail.con", "abc@gmail.com"],
    ["abc@gmail.in", "abc@gmail.com"],
    ["neha@gmial.com", "neha@gmail.com"],
    ["neha@gnail.com", "neha@gmail.com"],
    ["neha@gamil.com", "neha@gmail.com"],
    ["neha@yahoo.cm", "neha@yahoo.com"],
    ["neha@hotmial.com", "neha@hotmail.com"],
    ["neha@outlook.cm", "neha@outlook.com"],
    ["neha@icloud.co", "neha@icloud.com"],
    // A made-up TLD on any domain at all.
    ["neha@company.con", "neha@company.com"],
    ["neha@company.ocm", "neha@company.com"],
  ])("spots %s as probably %s", (input, expected) => {
    expect(suggestEmailCorrection(input)).toBe(expected);
  });

  it("keeps the original casing of the local part in its suggestion", () => {
    expect(suggestEmailCorrection("Neha.Joshi@gmail.cm")).toBe(
      "Neha.Joshi@gmail.com",
    );
  });

  it.each([
    // Ordinary correct addresses.
    "neha@gmail.com",
    "neha@googlemail.com",
    "neha@yahoo.com",
    "neha@outlook.com",
    "neha@icloud.com",
    // Real country domains that a blunter rule would wrongly reject.
    "neha@yahoo.co.in",
    "neha@hotmail.co.uk",
    "neha@rediffmail.com",
    "neha@basilbrass.co",
    "neha@example.cm",
    "neha@pg27.mesaschool.co",
    "neha@company.co.uk",
    "neha@some-startup.io",
    "neha@agency.events",
  ])("leaves %s alone", (email) => {
    expect(suggestEmailCorrection(email)).toBeNull();
  });
});
