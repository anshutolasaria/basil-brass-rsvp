/**
 * Builds the sample rosters used in the screen recording.
 *
 *   npx tsx scripts/make-demo.ts host@example.com guest1@example.com guest2@example.com
 *
 * Any addresses given on the command line are used for the host and the first
 * guests, so the demo can run against real inboxes. Everyone else gets an
 * example.com address, which is safe: nothing is delivered to it.
 *
 * Two files come out of this:
 *
 *  - demo-roster.xlsx, a twelve-guest event sized so that the recording shows
 *    a waitlist, an escalation and a dietary summary in one run;
 *  - demo-waitlist.xlsx, a two-minute event in a room that holds one, for
 *    showing the capacity rule on its own without waiting out a full window.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";

const here = dirname(fileURLToPath(import.meta.url));
const samplesDir = join(here, "..", "samples");

const [hostArg, ...guestArgs] = process.argv.slice(2);
const host = hostArg ?? "host@example.com";

/** name, vip, and whether this guest should get one of the real addresses */
const ROSTER: Array<[name: string, vip: boolean, real: boolean]> = [
  ["Neha Joshi", true, true], //  says "maybe", then yes with a plus-one
  ["Arjun Mehta", false, true], //  replies in Hinglish with two colleagues
  ["Priya Nair", true, false], //  the silent VIP - escalated
  ["Rohit Deshpande", false, false],
  ["Sana Kulkarni", false, false],
  ["Vikram Rao", false, false],
  ["Ananya Iyer", false, false],
  ["Karan Shah", false, false],
  ["Meera Pillai", false, false],
  ["Aditya Bose", false, false],
  ["Ishita Reddy", false, false],
  ["Nikhil Chandra", false, false],
];

interface EventSpec {
  file: string;
  eventId: string;
  eventName: string;
  capacity: number;
  gap: number;
  window: number;
  guests: number;
}

const SPECS: EventSpec[] = [
  {
    file: "demo-roster.xlsx",
    eventId: "EV-DEMO",
    eventName: "Annual Client Dinner",
    capacity: 8,
    gap: 4,
    window: 12,
    guests: ROSTER.length,
  },
  {
    // A room that holds one, so the second acceptance is waitlisted. Short
    // enough to run inside a recording without a long silence.
    file: "demo-waitlist.xlsx",
    eventId: "EV-SMALL",
    eventName: "Chef's Table",
    capacity: 1,
    gap: 1,
    window: 2,
    guests: 3,
  },
];

async function build(spec: EventSpec): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Basil & Brass Events";

  const guests = workbook.addWorksheet("Guests");
  guests.addRow(["guest_id", "name", "email", "vip"]);

  let realIndex = 0;
  ROSTER.slice(0, spec.guests).forEach(([name, vip, real], i) => {
    const id = `G${String(i + 1).padStart(3, "0")}`;
    const fallback = `${name.toLowerCase().replace(/\s+/g, ".")}@example.com`;
    const email = real && guestArgs[realIndex] ? guestArgs[realIndex++] : fallback;
    guests.addRow([id, name, email, vip ? "Yes" : "No"]);
  });

  const event = workbook.addWorksheet("Event");
  event.addRow([
    "event_id",
    "event_name",
    "venue_capacity",
    "host_email",
    "reminder_gap_minutes",
    "rsvp_window_minutes",
  ]);
  event.addRow([
    spec.eventId,
    spec.eventName,
    spec.capacity,
    host,
    spec.gap,
    spec.window,
  ]);

  for (const sheet of [guests, event]) {
    sheet.getRow(1).font = { bold: true };
    sheet.columns.forEach((column) => {
      column.width = 26;
    });
  }

  mkdirSync(samplesDir, { recursive: true });
  const out = join(samplesDir, spec.file);
  writeFileSync(out, Buffer.from(await workbook.xlsx.writeBuffer()));
  console.log(
    `${spec.file.padEnd(22)} ${spec.guests} guests, capacity ${spec.capacity}, gap ${spec.gap} min, window ${spec.window} min`,
  );
}

async function main(): Promise<void> {
  for (const spec of SPECS) await build(spec);
  console.log(`host: ${host}`);
  if (guestArgs.length === 0) {
    console.log("(no real guest addresses given, so every guest is @example.com)");
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
