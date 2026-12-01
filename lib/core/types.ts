/**
 * Domain types shared across the whole app.
 *
 * Everything in `lib/core` is pure: no network, no database, no clock of its
 * own. The engine passes a `now` in. That is what makes the lifecycle testable
 * with a fake clock.
 */

export type Attendance = "yes" | "no" | "unclear";

export type FinalStatus = "ATTENDING" | "DECLINED" | "WAITLISTED" | "NO_REPLY";

export type EmailKind =
  | "invite"
  | "reminder"
  | "clarify"
  | "waitlist"
  | "escalation"
  | "bounce_alert"
  | "final_report"
  | "upload_error";

export type RunStatus = "SENDING_INVITES" | "OPEN" | "CLOSING" | "CLOSED";

/** One dietary requirement and how many people it applies to. */
export interface DietaryNeed {
  requirement: string;
  count: number;
}

/** The shape the AI (and the fallback parser) must produce. */
export interface ParsedReply {
  attendance: Attendance;
  plus_ones: number;
  dietary: DietaryNeed[];
  opt_out: boolean;
  confidence: number;
}

/** A guest row as read from the spreadsheet. */
export interface GuestRow {
  guest_id: string;
  name: string;
  /** Original casing, for display. */
  email: string;
  /** Lower-cased, for matching. */
  email_lc: string;
  vip: boolean;
  /** 0-based position in the uploaded sheet. The report preserves this order. */
  roster_order: number;
  /** 1-based row number in the sheet, for error messages. */
  sheet_row: number;
}

/** The single Event row as read from the spreadsheet. */
export interface EventRow {
  event_id: string;
  event_name: string;
  venue_capacity: number;
  host_email: string;
  reminder_gap_minutes: number;
  rsvp_window_minutes: number;
}

/** A validation failure, in the shape the API returns. */
export interface ValidationError {
  sheet: string;
  row: number | null;
  guest_id: string | null;
  field: string | null;
  message: string;
}

export interface ParsedWorkbook {
  ok: boolean;
  errors: ValidationError[];
  warnings: string[];
  event: EventRow | null;
  guests: GuestRow[];
}

/**
 * The live RSVP state of one guest. The engine builds these from the database
 * and hands them to the pure functions below.
 */
export interface GuestState extends GuestRow {
  attendance: Attendance | null;
  plus_ones: number;
  dietary: DietaryNeed[];
  opted_out: boolean;
  bounced: boolean;
  /** Timestamp of the reply that produced the current clear attendance. */
  last_clear_reply_at: Date | null;
  /** Timestamp of the first reply of any kind. */
  first_reply_at: Date | null;
  replies_count: number;
  reminders_sent: number;
  /** When the most recent reminder was actually queued for sending. */
  last_reminder_at: Date | null;
  clarification_sent: boolean;
  final_status: FinalStatus | null;
  final_seats: number | null;
}

export interface RunTimers {
  invites_started_at: Date;
  reminder_gap_minutes: number;
  rsvp_window_minutes: number;
  window_closes_at: Date;
}
