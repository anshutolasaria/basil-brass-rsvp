import ExcelJS from "exceljs";
import {
  cellToNumber,
  cellToString,
  isValidEmail,
  normaliseHeader,
  parseVip,
  suggestEmailCorrection,
} from "./cells";
import type {
  EventRow,
  GuestRow,
  ParsedWorkbook,
  ValidationError,
} from "./types";

/** Uploads larger than this are refused before ExcelJS ever sees them. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;

const GUESTS_SHEET = "guests";
const EVENT_SHEET = "event";

const GUEST_REQUIRED = ["guest_id", "name", "email"] as const;
const EVENT_REQUIRED = [
  "event_id",
  "venue_capacity",
  "host_email",
  "reminder_gap_minutes",
  "rsvp_window_minutes",
] as const;

/** Header spellings accepted for each canonical column. */
const ALIASES: Record<string, string> = {
  guestid: "guest_id",
  guest: "guest_id",
  id: "guest_id",
  guest_name: "name",
  full_name: "name",
  guest_email: "email",
  email_address: "email",
  is_vip: "vip",
  vip_flag: "vip",
  eventid: "event_id",
  event: "event_id",
  event_title: "event_name",
  capacity: "venue_capacity",
  venue_cap: "venue_capacity",
  host: "host_email",
  reminder_gap: "reminder_gap_minutes",
  rsvp_window: "rsvp_window_minutes",
};

function canonical(header: unknown): string {
  const h = normaliseHeader(header);
  return ALIASES[h] ?? h;
}

function err(
  sheet: string,
  row: number | null,
  guest_id: string | null,
  field: string | null,
  message: string,
): ValidationError {
  return { sheet, row, guest_id, field, message };
}

interface SheetTable {
  headerRow: number;
  columns: Map<string, number>;
  rows: Array<{ rowNumber: number; cells: Map<string, unknown> }>;
}

/**
 * Read a worksheet into a header map plus data rows, skipping fully blank
 * rows. The header row is the first row with any content in it, so a stray
 * blank line above the table does not break the upload.
 */
function readSheet(sheet: ExcelJS.Worksheet): SheetTable | null {
  let headerRow = 0;
  const columns = new Map<string, number>();
  const rows: SheetTable["rows"] = [];

  sheet.eachRow({ includeEmpty: false }, (row, rowNumber) => {
    const values: unknown[] = [];
    let blank = true;
    row.eachCell({ includeEmpty: true }, (cell, colNumber) => {
      values[colNumber] = cell.value;
      if (cellToString(cell.value) !== "") blank = false;
    });
    if (blank) return;

    if (headerRow === 0) {
      headerRow = rowNumber;
      values.forEach((v, colNumber) => {
        const name = canonical(v);
        if (name && !columns.has(name)) columns.set(name, colNumber);
      });
      return;
    }

    const cells = new Map<string, unknown>();
    for (const [name, colNumber] of columns) cells.set(name, values[colNumber]);
    rows.push({ rowNumber, cells });
  });

  if (headerRow === 0) return null;
  return { headerRow, columns, rows };
}

/**
 * Parse and fully validate an uploaded workbook.
 *
 * Every problem found is collected; the function never stops at the first one
 * and never throws. A caller that gets `ok: false` must send nothing to any
 * guest.
 */
export async function parseWorkbook(buffer: Buffer): Promise<ParsedWorkbook> {
  const errors: ValidationError[] = [];
  const warnings: string[] = [];

  if (!buffer || buffer.length === 0) {
    errors.push(
      err("File", null, null, "file", "The uploaded file is empty (0 bytes)."),
    );
    return { ok: false, errors, warnings, event: null, guests: [] };
  }
  if (buffer.length > MAX_UPLOAD_BYTES) {
    const mb = (buffer.length / 1024 / 1024).toFixed(1);
    errors.push(
      err("File", null, null, "file", `The file is ${mb} MB. The limit is 4 MB.`),
    );
    return { ok: false, errors, warnings, event: null, guests: [] };
  }

  const workbook = new ExcelJS.Workbook();
  try {
    const ab = buffer.buffer.slice(
      buffer.byteOffset,
      buffer.byteOffset + buffer.byteLength,
    ) as ArrayBuffer;
    await workbook.xlsx.load(ab);
  } catch {
    errors.push(
      err(
        "File",
        null,
        null,
        "file",
        "The file could not be read as an .xlsx workbook. Please upload a real Excel file (not .csv, .xls, or a renamed file).",
      ),
    );
    return { ok: false, errors, warnings, event: null, guests: [] };
  }

  const sheets = new Map<string, ExcelJS.Worksheet>();
  workbook.eachSheet((ws) => {
    const key = normaliseHeader(ws.name);
    if (!sheets.has(key)) sheets.set(key, ws);
  });

  const guestsSheet = sheets.get(GUESTS_SHEET);
  const eventSheet = sheets.get(EVENT_SHEET);

  if (!guestsSheet) {
    errors.push(
      err("Guests", null, null, "sheet", "The workbook has no sheet named 'Guests'."),
    );
  }
  if (!eventSheet) {
    errors.push(
      err("Event", null, null, "sheet", "The workbook has no sheet named 'Event'."),
    );
  }

  const guests = guestsSheet ? validateGuests(guestsSheet, errors, warnings) : [];
  const event = eventSheet ? validateEvent(eventSheet, errors, warnings) : null;

  if (event) {
    if (event.rsvp_window_minutes > 120) {
      warnings.push(
        `The RSVP window is ${event.rsvp_window_minutes} minutes, so results will not be ready for over two hours.`,
      );
    }
    if (
      event.reminder_gap_minutes > 0 &&
      event.rsvp_window_minutes > 0 &&
      event.reminder_gap_minutes >= event.rsvp_window_minutes
    ) {
      warnings.push(
        `The reminder gap (${event.reminder_gap_minutes} min) is not smaller than the RSVP window (${event.rsvp_window_minutes} min), so no reminder will fit before the window closes.`,
      );
    }
    if (guests.length > 0 && event.venue_capacity > 0 && event.venue_capacity < guests.length) {
      warnings.push(
        `Venue capacity is ${event.venue_capacity} but there are ${guests.length} guests, so some acceptances may be waitlisted.`,
      );
    }
  }

  return { ok: errors.length === 0, errors, warnings, event, guests };
}

function validateGuests(
  sheet: ExcelJS.Worksheet,
  errors: ValidationError[],
  warnings: string[],
): GuestRow[] {
  const table = readSheet(sheet);
  if (!table) {
    errors.push(err("Guests", null, null, "sheet", "The Guests sheet is empty."));
    return [];
  }

  let fatal = false;
  for (const col of GUEST_REQUIRED) {
    if (!table.columns.has(col)) {
      errors.push(
        err("Guests", table.headerRow, null, col, `The Guests sheet has no '${col}' column.`),
      );
      fatal = true;
    }
  }
  if (!table.columns.has("vip")) {
    warnings.push(
      "The Guests sheet has no 'vip' column, so no guest is treated as a VIP.",
    );
  }
  if (fatal) return [];

  if (table.rows.length === 0) {
    errors.push(
      err(
        "Guests",
        table.headerRow,
        null,
        null,
        "The guest list is empty - there are no guest rows under the header.",
      ),
    );
    return [];
  }

  const guests: GuestRow[] = [];
  const seenIds = new Map<string, number>();
  const seenEmails = new Map<string, number>();

  table.rows.forEach((row, index) => {
    const guestId = cellToString(row.cells.get("guest_id"));
    const name = cellToString(row.cells.get("name"));
    const emailRaw = cellToString(row.cells.get("email"));
    const label = guestId || null;
    const rowNo = row.rowNumber;

    if (!guestId) {
      errors.push(err("Guests", rowNo, null, "guest_id", "guest_id is missing."));
    }
    if (!name) {
      errors.push(err("Guests", rowNo, label, "name", "name is missing."));
    }
    if (!emailRaw) {
      errors.push(err("Guests", rowNo, label, "email", "email is missing."));
    } else if (!isValidEmail(emailRaw)) {
      errors.push(
        err("Guests", rowNo, label, "email", `email '${emailRaw}' is not a valid email address.`),
      );
    } else {
      // Well formed but almost certainly a slip - gmail.cm rather than
      // gmail.com. Caught here, the host is asked to confirm it before any
      // invitation goes out. Left alone, the only sign is a bounce hours
      // later, or a guest who is simply never heard from.
      const suggestion = suggestEmailCorrection(emailRaw);
      if (suggestion) {
        errors.push(
          err(
            "Guests",
            rowNo,
            label,
            "email",
            `email '${emailRaw}' looks like a typo. Did you mean '${suggestion}'? Please correct it, or confirm the address is right.`,
          ),
        );
      }
    }

    const vipRaw = row.cells.get("vip");
    const vip = table.columns.has("vip") ? parseVip(vipRaw) : false;
    if (vip === null) {
      errors.push(
        err(
          "Guests",
          rowNo,
          label,
          "vip",
          `vip value '${cellToString(vipRaw)}' is not understood. Use Yes or No.`,
        ),
      );
    }

    if (guestId) {
      const first = seenIds.get(guestId.toLowerCase());
      if (first !== undefined) {
        errors.push(
          err(
            "Guests",
            rowNo,
            guestId,
            "guest_id",
            `guest_id '${guestId}' is already used on row ${first}.`,
          ),
        );
      } else {
        seenIds.set(guestId.toLowerCase(), rowNo);
      }
    }

    const emailLc = emailRaw.toLowerCase();
    if (emailLc) {
      const first = seenEmails.get(emailLc);
      if (first !== undefined) {
        errors.push(
          err(
            "Guests",
            rowNo,
            label,
            "email",
            `email '${emailRaw}' is already used on row ${first}.`,
          ),
        );
      } else {
        seenEmails.set(emailLc, rowNo);
      }
    }

    guests.push({
      guest_id: guestId,
      name,
      email: emailRaw,
      email_lc: emailLc,
      vip: vip === true,
      roster_order: index,
      sheet_row: rowNo,
    });
  });

  return guests;
}

function validateEvent(
  sheet: ExcelJS.Worksheet,
  errors: ValidationError[],
  warnings: string[],
): EventRow | null {
  const table = readSheet(sheet);
  if (!table) {
    errors.push(err("Event", null, null, "sheet", "The Event sheet is empty."));
    return null;
  }

  let fatal = false;
  for (const col of EVENT_REQUIRED) {
    if (!table.columns.has(col)) {
      errors.push(
        err("Event", table.headerRow, null, col, `The Event sheet has no '${col}' column.`),
      );
      fatal = true;
    }
  }
  if (!table.columns.has("event_name")) {
    warnings.push(
      "The Event sheet has no 'event_name' column; the event ID is used as the name.",
    );
  }
  if (fatal) return null;

  if (table.rows.length === 0) {
    errors.push(
      err("Event", table.headerRow, null, null, "The Event sheet has a header but no data row."),
    );
    return null;
  }
  if (table.rows.length > 1) {
    warnings.push(
      `The Event sheet has ${table.rows.length} data rows; the first one (row ${table.rows[0].rowNumber}) is used.`,
    );
  }

  const row = table.rows[0];
  const rowNo = row.rowNumber;

  const eventId = cellToString(row.cells.get("event_id"));
  if (!eventId) {
    errors.push(err("Event", rowNo, null, "event_id", "event_id is missing."));
  }

  const hostEmail = cellToString(row.cells.get("host_email"));
  if (!hostEmail) {
    errors.push(err("Event", rowNo, null, "host_email", "host_email is missing."));
  } else if (!isValidEmail(hostEmail)) {
    errors.push(
      err(
        "Event",
        rowNo,
        null,
        "host_email",
        `host_email '${hostEmail}' is not a valid email address.`,
      ),
    );
  } else {
    const suggestion = suggestEmailCorrection(hostEmail);
    if (suggestion) {
      errors.push(
        err(
          "Event",
          rowNo,
          null,
          "host_email",
          `host_email '${hostEmail}' looks like a typo. Did you mean '${suggestion}'?`,
        ),
      );
    }
  }

  const capacityRaw = row.cells.get("venue_capacity");
  const capacity = cellToNumber(capacityRaw);
  if (capacity === null || !Number.isInteger(capacity) || capacity < 1) {
    errors.push(
      err(
        "Event",
        rowNo,
        null,
        "venue_capacity",
        `venue_capacity must be a whole number of at least 1 (found '${cellToString(capacityRaw)}').`,
      ),
    );
  }

  const gapRaw = row.cells.get("reminder_gap_minutes");
  const gap = cellToNumber(gapRaw);
  if (gap === null || gap <= 0) {
    errors.push(
      err(
        "Event",
        rowNo,
        null,
        "reminder_gap_minutes",
        `reminder_gap_minutes must be a positive number (found '${cellToString(gapRaw)}').`,
      ),
    );
  }

  const windowRaw = row.cells.get("rsvp_window_minutes");
  const windowMinutes = cellToNumber(windowRaw);
  if (windowMinutes === null || windowMinutes <= 0) {
    errors.push(
      err(
        "Event",
        rowNo,
        null,
        "rsvp_window_minutes",
        `rsvp_window_minutes must be a positive number (found '${cellToString(windowRaw)}').`,
      ),
    );
  }

  const eventName = cellToString(row.cells.get("event_name")) || eventId;

  // Even when the row is broken, hand back what was readable so the caller can
  // still email the host the error summary when the address itself is usable.
  if (
    !eventId ||
    !hostEmail ||
    !isValidEmail(hostEmail) ||
    capacity === null ||
    gap === null ||
    windowMinutes === null
  ) {
    if (hostEmail && isValidEmail(hostEmail)) {
      return {
        event_id: eventId,
        event_name: eventName,
        venue_capacity: capacity ?? 0,
        host_email: hostEmail,
        reminder_gap_minutes: gap ?? 0,
        rsvp_window_minutes: windowMinutes ?? 0,
      };
    }
    return null;
  }

  return {
    event_id: eventId,
    event_name: eventName,
    venue_capacity: capacity,
    host_email: hostEmail,
    reminder_gap_minutes: gap,
    rsvp_window_minutes: windowMinutes,
  };
}
