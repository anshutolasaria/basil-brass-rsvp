/**
 * Builds the demo roster used in the screen recording and the live test.
 *
 *   npx tsx scripts/make-demo.ts host@example.com guest1@example.com guest2@example.com
 *
 * Any addresses given on the command line are used for the host and the first
 * guests, so the demo can be run against real inboxes. Everyone else gets an
 * example.com address, which is safe: nothing is delivered to it.
 *
 * The timers are deliberately short - a 4 minute reminder gap and a 12 minute
 * window - so the whole lifecycle fits inside a five minute recording.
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
  ["Neha Joshi", true, true], //  the one who says "maybe", then yes with a plus-one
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

async function main(): Promise<void> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Basil & Brass Events";

  const guests = workbook.addWorksheet("Guests");
  guests.addRow(["guest_id", "name", "email", "vip"]);

  let realIndex = 0;
  ROSTER.forEach(([name, vip, real], i) => {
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
  event.addRow(["EV-DEMO", "Annual Client Dinner", 8, host, 4, 12]);

  for (const sheet of [guests, event]) {
    sheet.getRow(1).font = { bold: true };
    sheet.columns.forEach((column) => {
      column.width = 26;
    });
  }

  mkdirSync(samplesDir, { recursive: true });
  const out = join(samplesDir, "demo-roster.xlsx");
  writeFileSync(out, Buffer.from(await workbook.xlsx.writeBuffer()));
  console.log(`Wrote ${out}`);
  console.log(`  host: ${host}`);
  console.log(`  12 guests, capacity 8, reminder gap 4 min, window 12 min`);
  if (guestArgs.length === 0) {
    console.log(
      "  (no real guest addresses given, so every guest is @example.com)",
    );
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
