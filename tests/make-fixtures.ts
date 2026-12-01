/**
 * Generates every .xlsx the tests and the demo need.
 *
 *   npm run fixtures
 *
 * One file per validation error in the brief, plus the template, plus a few
 * valid-but-awkward files (numeric strings, messy headers, 120 guests) that
 * must still be accepted.
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ExcelJS from "exceljs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const fixturesDir = join(here, "fixtures");
const publicDir = join(root, "public");
const samplesDir = join(root, "samples");

type Row = Array<string | number | null>;

interface SheetSpec {
  name: string;
  rows: Row[];
}

async function buildWorkbook(sheets: SheetSpec[]): Promise<Buffer> {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Basil & Brass Events";
  for (const spec of sheets) {
    const sheet = workbook.addWorksheet(spec.name);
    for (const row of spec.rows) sheet.addRow(row);
    const header = sheet.getRow(1);
    header.font = { bold: true };
    sheet.columns.forEach((column) => {
      column.width = 24;
    });
  }
  return Buffer.from(await workbook.xlsx.writeBuffer());
}

const GUEST_HEADER: Row = ["guest_id", "name", "email", "vip"];
const EVENT_HEADER: Row = [
  "event_id",
  "event_name",
  "venue_capacity",
  "host_email",
  "reminder_gap_minutes",
  "rsvp_window_minutes",
];

function guestRows(n: number, vipEvery = 4): Row[] {
  const names = [
    "Neha Joshi", "Arjun Mehta", "Priya Nair", "Rohit Deshpande", "Sana Kulkarni",
    "Vikram Rao", "Ananya Iyer", "Karan Shah", "Meera Pillai", "Aditya Bose",
    "Ishita Reddy", "Nikhil Chandra", "Tara Menon", "Siddharth Jain", "Divya Sharma",
    "Rahul Banerjee", "Kavya Krishnan", "Aman Gupta", "Shreya Patil", "Manish Verma",
  ];
  const rows: Row[] = [];
  for (let i = 0; i < n; i++) {
    const id = `G${String(i + 1).padStart(3, "0")}`;
    const name = names[i % names.length];
    const slug = name.toLowerCase().replace(/\s+/g, ".");
    rows.push([
      id,
      n > names.length ? `${name} ${Math.floor(i / names.length) + 1}` : name,
      `${slug}${n > names.length ? `.${i}` : ""}@example.com`,
      i % vipEvery === 0 ? "Yes" : "No",
    ]);
  }
  return rows;
}

const DEMO_EVENT: Row = [
  "EV-01",
  "Annual Client Dinner",
  60,
  "host@example.com",
  15,
  45,
];

interface Fixture {
  file: string;
  sheets: SheetSpec[];
  /** Written as raw bytes instead of a workbook. */
  raw?: Buffer;
  dirs?: string[];
}

const fixtures: Fixture[] = [
  // ------------------------------------------------------------ valid ---
  {
    file: "valid.xlsx",
    dirs: [fixturesDir],
    sheets: [
      { name: "Guests", rows: [GUEST_HEADER, ...guestRows(8)] },
      { name: "Event", rows: [EVENT_HEADER, DEMO_EVENT] },
    ],
  },
  {
    file: "valid-numeric-strings.xlsx",
    dirs: [fixturesDir],
    sheets: [
      { name: "Guests", rows: [GUEST_HEADER, ...guestRows(4)] },
      {
        name: "Event",
        rows: [
          EVENT_HEADER,
          ["EV-NUM", "Numbers As Text", "40", "host@example.com", "10", "30"],
        ],
      },
    ],
  },
  {
    file: "valid-messy-headers.xlsx",
    dirs: [fixturesDir],
    sheets: [
      {
        name: "  guests ",
        rows: [
          [" Guest ID ", "NAME", " Email ", " VIP "],
          ["G001", " Neha Joshi ", " NEHA.JOSHI@Example.com ", "TRUE"],
          [null, null, null, null],
          ["G002", "Arjun Mehta", "arjun@example.com", 0],
        ],
      },
      {
        name: "EVENT",
        rows: [
          ["Event ID", "Event Name", "Venue Capacity", "Host Email", "Reminder Gap Minutes", "RSVP Window Minutes"],
          ["EV-MESS", "Messy Headers", 10, "host@example.com", 5, 20],
        ],
      },
    ],
  },
  {
    file: "valid-120-guests.xlsx",
    dirs: [fixturesDir],
    sheets: [
      { name: "Guests", rows: [GUEST_HEADER, ...guestRows(120)] },
      {
        name: "Event",
        rows: [
          EVENT_HEADER,
          ["EV-BIG", "Large Reception", 100, "host@example.com", 20, 90],
        ],
      },
    ],
  },
  {
    file: "valid-no-vip-column.xlsx",
    dirs: [fixturesDir],
    sheets: [
      {
        name: "Guests",
        rows: [
          ["guest_id", "name", "email"],
          ["G001", "Neha Joshi", "neha@example.com"],
          ["G002", "Arjun Mehta", "arjun@example.com"],
        ],
      },
      { name: "Event", rows: [EVENT_HEADER, DEMO_EVENT] },
    ],
  },

  // -------------------------------------------------------- warnings ---
  {
    file: "warn-long-window.xlsx",
    dirs: [fixturesDir],
    sheets: [
      { name: "Guests", rows: [GUEST_HEADER, ...guestRows(3)] },
      {
        name: "Event",
        rows: [
          EVENT_HEADER,
          ["EV-LONG", "Long Window", 50, "host@example.com", 20, 180],
        ],
      },
    ],
  },
  {
    file: "warn-gap-not-smaller.xlsx",
    dirs: [fixturesDir],
    sheets: [
      { name: "Guests", rows: [GUEST_HEADER, ...guestRows(3)] },
      {
        name: "Event",
        rows: [
          EVENT_HEADER,
          ["EV-GAP", "Gap Too Big", 50, "host@example.com", 45, 45],
        ],
      },
    ],
  },
  {
    file: "warn-two-event-rows.xlsx",
    dirs: [fixturesDir],
    sheets: [
      { name: "Guests", rows: [GUEST_HEADER, ...guestRows(3)] },
      {
        name: "Event",
        rows: [
          EVENT_HEADER,
          ["EV-FIRST", "First Row Wins", 30, "host@example.com", 10, 40],
          ["EV-SECOND", "Ignored Row", 99, "other@example.com", 5, 20],
        ],
      },
    ],
  },

  // ---------------------------------------------------------- errors ---
  {
    file: "bad-missing-guests-sheet.xlsx",
    dirs: [fixturesDir, samplesDir],
    sheets: [{ name: "Event", rows: [EVENT_HEADER, DEMO_EVENT] }],
  },
  {
    file: "bad-missing-event-sheet.xlsx",
    dirs: [fixturesDir],
    sheets: [{ name: "Guests", rows: [GUEST_HEADER, ...guestRows(3)] }],
  },
  {
    file: "bad-missing-email-column.xlsx",
    dirs: [fixturesDir, samplesDir],
    sheets: [
      {
        name: "Guests",
        rows: [
          ["guest_id", "name", "vip"],
          ["G001", "Neha Joshi", "Yes"],
        ],
      },
      { name: "Event", rows: [EVENT_HEADER, DEMO_EVENT] },
    ],
  },
  {
    file: "bad-empty-guest-list.xlsx",
    dirs: [fixturesDir],
    sheets: [
      { name: "Guests", rows: [GUEST_HEADER] },
      { name: "Event", rows: [EVENT_HEADER, DEMO_EVENT] },
    ],
  },
  {
    file: "bad-missing-guest-fields.xlsx",
    dirs: [fixturesDir, samplesDir],
    sheets: [
      {
        name: "Guests",
        rows: [
          GUEST_HEADER,
          ["G001", "Neha Joshi", "neha.joshi@example.com", "Yes"],
          [null, "Arjun Mehta", "arjun.mehta@example.com", "No"],
          ["G003", "Priya Nair", null, "No"],
          ["G004", null, "rohit@example.com", "No"],
        ],
      },
      { name: "Event", rows: [EVENT_HEADER, DEMO_EVENT] },
    ],
  },
  {
    file: "bad-email-format.xlsx",
    dirs: [fixturesDir],
    sheets: [
      {
        name: "Guests",
        rows: [
          GUEST_HEADER,
          ["G001", "Neha Joshi", "neha.joshi@example.com", "Yes"],
          ["G002", "Arjun Mehta", "arjun.mehta(at)example.com", "No"],
          ["G003", "Priya Nair", "priya@@example..com", "No"],
        ],
      },
      { name: "Event", rows: [EVENT_HEADER, DEMO_EVENT] },
    ],
  },
  {
    file: "bad-duplicate-guest-id.xlsx",
    dirs: [fixturesDir],
    sheets: [
      {
        name: "Guests",
        rows: [
          GUEST_HEADER,
          ["G001", "Neha Joshi", "neha@example.com", "Yes"],
          ["G001", "Arjun Mehta", "arjun@example.com", "No"],
        ],
      },
      { name: "Event", rows: [EVENT_HEADER, DEMO_EVENT] },
    ],
  },
  {
    file: "bad-duplicate-email.xlsx",
    dirs: [fixturesDir],
    sheets: [
      {
        name: "Guests",
        rows: [
          GUEST_HEADER,
          ["G001", "Neha Joshi", "shared@example.com", "Yes"],
          ["G002", "Arjun Mehta", "SHARED@example.com", "No"],
        ],
      },
      { name: "Event", rows: [EVENT_HEADER, DEMO_EVENT] },
    ],
  },
  {
    file: "bad-no-event-row.xlsx",
    dirs: [fixturesDir],
    sheets: [
      { name: "Guests", rows: [GUEST_HEADER, ...guestRows(3)] },
      { name: "Event", rows: [EVENT_HEADER] },
    ],
  },
  {
    file: "bad-missing-event-id.xlsx",
    dirs: [fixturesDir],
    sheets: [
      { name: "Guests", rows: [GUEST_HEADER, ...guestRows(3)] },
      {
        name: "Event",
        rows: [EVENT_HEADER, [null, "No Event Id", 30, "host@example.com", 10, 40]],
      },
    ],
  },
  {
    file: "bad-host-email.xlsx",
    dirs: [fixturesDir],
    sheets: [
      { name: "Guests", rows: [GUEST_HEADER, ...guestRows(3)] },
      {
        name: "Event",
        rows: [EVENT_HEADER, ["EV-HOST", "Bad Host", 30, "host-at-example", 10, 40]],
      },
    ],
  },
  {
    file: "bad-capacity.xlsx",
    dirs: [fixturesDir, samplesDir],
    sheets: [
      { name: "Guests", rows: [GUEST_HEADER, ...guestRows(3)] },
      {
        name: "Event",
        rows: [EVENT_HEADER, ["EV-CAP", "Bad Capacity", "lots", "host@example.com", 10, 40]],
      },
    ],
  },
  {
    file: "bad-capacity-zero.xlsx",
    dirs: [fixturesDir],
    sheets: [
      { name: "Guests", rows: [GUEST_HEADER, ...guestRows(3)] },
      {
        name: "Event",
        rows: [EVENT_HEADER, ["EV-ZERO", "Zero Capacity", 0, "host@example.com", 10, 40]],
      },
    ],
  },
  {
    file: "bad-timers.xlsx",
    dirs: [fixturesDir],
    sheets: [
      { name: "Guests", rows: [GUEST_HEADER, ...guestRows(3)] },
      {
        name: "Event",
        rows: [EVENT_HEADER, ["EV-TIME", "Bad Timers", 30, "host@example.com", 0, -5]],
      },
    ],
  },
  {
    file: "bad-vip-value.xlsx",
    dirs: [fixturesDir],
    sheets: [
      {
        name: "Guests",
        rows: [
          GUEST_HEADER,
          ["G001", "Neha Joshi", "neha@example.com", "Perhaps"],
          ["G002", "Arjun Mehta", "arjun@example.com", "No"],
        ],
      },
      { name: "Event", rows: [EVENT_HEADER, DEMO_EVENT] },
    ],
  },
  {
    // The address that prompted this check: perfectly well formed, and still
    // wrong. .cm is Cameroon, so no syntax rule will ever catch it.
    file: "bad-email-typo.xlsx",
    dirs: [fixturesDir, samplesDir],
    sheets: [
      {
        name: "Guests",
        rows: [
          GUEST_HEADER,
          ["G001", "Neha Joshi", "neha.joshi@gmail.com", "Yes"],
          ["G002", "Arjun Mehta", "abc@gmail.cm", "No"],
          ["G003", "Priya Nair", "priya@gmial.com", "No"],
        ],
      },
      { name: "Event", rows: [EVENT_HEADER, DEMO_EVENT] },
    ],
  },
  {
    file: "bad-everything.xlsx",
    dirs: [fixturesDir, samplesDir],
    sheets: [
      {
        name: "Guests",
        rows: [
          GUEST_HEADER,
          ["G001", "Neha Joshi", "not-an-email", "Maybe"],
          ["G001", null, "neha@example.com", "Yes"],
        ],
      },
      {
        name: "Event",
        rows: [EVENT_HEADER, [null, "Broken", -3, "nope", 0, 0]],
      },
    ],
  },
];

async function main(): Promise<void> {
  for (const dir of [fixturesDir, publicDir, samplesDir]) {
    mkdirSync(dir, { recursive: true });
  }

  for (const fixture of fixtures) {
    const bytes = fixture.raw ?? (await buildWorkbook(fixture.sheets));
    for (const dir of fixture.dirs ?? [fixturesDir]) {
      writeFileSync(join(dir, fixture.file), bytes);
    }
  }

  // Files that are not workbooks at all.
  writeFileSync(join(fixturesDir, "bad-empty.xlsx"), Buffer.alloc(0));
  writeFileSync(
    join(fixturesDir, "bad-not-a-workbook.xlsx"),
    Buffer.from(
      "guest_id,name,email,vip\nG001,Neha Joshi,neha@example.com,Yes\n",
      "utf8",
    ),
  );
  writeFileSync(
    join(samplesDir, "bad-not-a-workbook.xlsx"),
    Buffer.from(
      "guest_id,name,email,vip\nG001,Neha Joshi,neha@example.com,Yes\n",
      "utf8",
    ),
  );
  // Over the 4 MB ceiling, but still a real workbook underneath.
  const padded = Buffer.concat([
    await buildWorkbook([
      { name: "Guests", rows: [GUEST_HEADER, ...guestRows(3)] },
      { name: "Event", rows: [EVENT_HEADER, DEMO_EVENT] },
    ]),
    Buffer.alloc(4 * 1024 * 1024 + 1024, 0x20),
  ]);
  writeFileSync(join(fixturesDir, "bad-too-large.xlsx"), padded);

  // The blank template the home page offers for download.
  const template = await buildWorkbook([
    {
      name: "Guests",
      rows: [
        GUEST_HEADER,
        ["G001", "Neha Joshi", "neha.joshi@example.com", "Yes"],
        ["G002", "Arjun Mehta", "arjun.mehta@example.com", "No"],
        ["G003", "Priya Nair", "priya.nair@example.com", "No"],
      ],
    },
    { name: "Event", rows: [EVENT_HEADER, DEMO_EVENT] },
  ]);
  writeFileSync(join(publicDir, "BasilBrass_Input_Template.xlsx"), template);
  writeFileSync(join(samplesDir, "BasilBrass_Input_Template.xlsx"), template);

  console.log(
    `Wrote ${fixtures.length + 4} fixtures to tests/fixtures, the template to public/, and the demo files to samples/.`,
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
