import nodemailer, { type Transporter } from "nodemailer";
import { DISPLAY_NAME } from "./templates";

/**
 * Outbound email over Gmail SMTP, using a Google App Password.
 *
 * Nothing here retries on its own: a failed send is recorded against the email
 * row and picked up by a later tick, so a Gmail outage delays the agent rather
 * than losing a message.
 */

export class MailNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MailNotConfiguredError";
  }
}

export interface SendInput {
  to: string;
  subject: string;
  /** Always present. Clients that refuse HTML show this. */
  text: string;
  /** The designed version, where the message has one. */
  html?: string | null;
  inReplyTo?: string | null;
  references?: string | null;
}

export interface SendResult {
  messageId: string | null;
  accepted: string[];
}

export interface Mailer {
  send(input: SendInput): Promise<SendResult>;
  /** The mailbox everything is sent from; also the inbox replies arrive in. */
  address(): string;
}

let transporter: Transporter | null = null;
let transporterUser: string | null = null;

function credentials(): { user: string; pass: string } {
  const user = (process.env.GMAIL_USER ?? "").trim();
  const pass = (process.env.GMAIL_APP_PASSWORD ?? "").replace(/\s+/g, "");
  if (!user || !pass) {
    throw new MailNotConfiguredError(
      "Email is not configured. Set GMAIL_USER and GMAIL_APP_PASSWORD (a 16-character Google App Password, not your account password).",
    );
  }
  return { user, pass };
}

export function isMailConfigured(): boolean {
  return (
    (process.env.GMAIL_USER ?? "").trim().length > 0 &&
    (process.env.GMAIL_APP_PASSWORD ?? "").trim().length > 0
  );
}

function getTransporter(): Transporter {
  const { user, pass } = credentials();
  if (transporter && transporterUser === user) return transporter;
  transporter = nodemailer.createTransport({
    host: "smtp.gmail.com",
    port: 465,
    secure: true,
    auth: { user, pass },
    pool: false,
    connectionTimeout: 20_000,
    greetingTimeout: 15_000,
    socketTimeout: 25_000,
  });
  transporterUser = user;
  return transporter;
}

/**
 * Gmail rejects App Passwords on some Workspace accounts. That failure needs a
 * human to switch accounts, so it is named rather than retried forever.
 */
export function describeMailError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const lower = raw.toLowerCase();
  if (
    lower.includes("application-specific password") ||
    lower.includes("app password") ||
    lower.includes("username and password not accepted") ||
    lower.includes("invalid credentials") ||
    lower.includes("535")
  ) {
    return `Gmail refused the sign-in: ${raw}. This usually means App Passwords are not allowed on this Google Workspace account - switch GMAIL_USER to a personal @gmail.com account with 2-Step Verification on and a fresh App Password.`;
  }
  if (lower.includes("etimedout") || lower.includes("econnrefused")) {
    return `Could not reach smtp.gmail.com: ${raw}`;
  }
  return raw;
}

export const gmailMailer: Mailer = {
  address(): string {
    return (process.env.GMAIL_USER ?? "").trim();
  },

  async send(input: SendInput): Promise<SendResult> {
    const { user } = credentials();
    const info = await getTransporter().sendMail({
      from: { name: DISPLAY_NAME, address: user },
      to: input.to,
      subject: input.subject,
      // Both parts, always in this order: a client that cannot or will not
      // render HTML falls back to the text without losing anything.
      text: input.text,
      html: input.html ?? undefined,
      inReplyTo: input.inReplyTo ?? undefined,
      references: input.references ?? input.inReplyTo ?? undefined,
      headers: { "X-Basil-Brass": "rsvp-agent" },
    });
    return {
      messageId: info.messageId ?? null,
      accepted: (info.accepted ?? []).map(String),
    };
  },
};

/** Verify the SMTP credentials without sending anything. */
export async function verifyMailer(): Promise<{ ok: boolean; error?: string }> {
  try {
    await getTransporter().verify();
    return { ok: true };
  } catch (error) {
    return { ok: false, error: describeMailError(error) };
  }
}
