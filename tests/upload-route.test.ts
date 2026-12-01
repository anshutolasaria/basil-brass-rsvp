import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { extractFile } from "@/lib/core/upload-request";

/**
 * The brief says an automated script will post files at this app, and that it
 * may not call the field "file". These tests cover the shapes a test harness
 * plausibly sends, without touching the network or sending a single email -
 * uploading a valid roster to the live site would mail every address in it.
 */

const FIXTURES = join(import.meta.dirname, "fixtures");

async function workbook(): Promise<Buffer> {
  return readFile(join(FIXTURES, "valid.xlsx"));
}

function form(parts: Record<string, Blob | string>): Request {
  const data = new FormData();
  for (const [key, value] of Object.entries(parts)) {
    if (typeof value === "string") data.append(key, value);
    else data.append(key, value, "roster.xlsx");
  }
  return new Request("https://example.test/api/events", {
    method: "POST",
    body: data,
  });
}

function blob(buffer: Buffer): Blob {
  return new Blob([new Uint8Array(buffer)], {
    type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  });
}

describe("reading the uploaded file out of the request", () => {
  it("accepts the field called 'file'", async () => {
    const result = await extractFile(form({ file: blob(await workbook()) }));
    expect("buffer" in result).toBe(true);
    if (!("buffer" in result)) return;
    expect(result.buffer.length).toBeGreaterThan(1000);
    expect(result.name).toBe("roster.xlsx");
  });

  it.each(["guestList", "upload", "attachment", "data", "f", "guest_file"])(
    "accepts a field called '%s'",
    async (field) => {
      const result = await extractFile(form({ [field]: blob(await workbook()) }));
      expect("buffer" in result).toBe(true);
    },
  );

  it("ignores text fields sent alongside the file", async () => {
    const result = await extractFile(
      form({
        event_id: "EV-01",
        notes: "please process",
        file: blob(await workbook()),
      }),
    );
    expect("buffer" in result).toBe(true);
  });

  it("prefers the spreadsheet when several files are attached", async () => {
    const data = new FormData();
    data.append("readme", new Blob(["hello"], { type: "text/plain" }), "readme.txt");
    data.append("file", blob(await workbook()), "roster.xlsx");
    const request = new Request("https://example.test/api/events", {
      method: "POST",
      body: data,
    });
    const result = await extractFile(request);
    expect("buffer" in result).toBe(true);
    if (!("buffer" in result)) return;
    expect(result.name).toBe("roster.xlsx");
  });

  it("accepts a raw body with no form wrapper at all", async () => {
    const buffer = await workbook();
    const request = new Request("https://example.test/api/events", {
      method: "POST",
      body: new Uint8Array(buffer),
      headers: { "content-type": "application/octet-stream" },
    });
    const result = await extractFile(request);
    expect("buffer" in result).toBe(true);
    if (!("buffer" in result)) return;
    expect(result.buffer.length).toBe(buffer.length);
  });

  it("takes the filename from content-disposition on a raw body", async () => {
    const request = new Request("https://example.test/api/events", {
      method: "POST",
      body: new Uint8Array(await workbook()),
      headers: {
        "content-type": "application/octet-stream",
        "content-disposition": 'attachment; filename="march-dinner.xlsx"',
      },
    });
    const result = await extractFile(request);
    if (!("buffer" in result)) throw new Error("expected a file");
    expect(result.name).toBe("march-dinner.xlsx");
  });

  it("reports a form with no file in it", async () => {
    const result = await extractFile(form({ event_id: "EV-01" }));
    expect("error" in result).toBe(true);
    if (!("error" in result)) return;
    expect(result.error).toMatch(/no file/i);
  });

  it("reports a completely empty body", async () => {
    const request = new Request("https://example.test/api/events", {
      method: "POST",
      body: new Uint8Array(0),
      headers: { "content-type": "application/octet-stream" },
    });
    const result = await extractFile(request);
    expect("error" in result).toBe(true);
  });

  it("reports a malformed multipart body instead of throwing", async () => {
    const request = new Request("https://example.test/api/events", {
      method: "POST",
      body: "not actually multipart",
      headers: { "content-type": "multipart/form-data; boundary=nonsense" },
    });
    const result = await extractFile(request);
    expect("error" in result).toBe(true);
  });
});
