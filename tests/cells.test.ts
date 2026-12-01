import { describe, expect, it } from "vitest";
import {
  cellToNumber,
  cellToString,
  isValidEmail,
  normaliseHeader,
  parseVip,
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
