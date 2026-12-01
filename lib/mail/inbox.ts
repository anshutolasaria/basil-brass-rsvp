import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";

/**
 * Reading replies out of a real Gmail inbox.
 *
 * This is someone's personal mailbox, so the connection is opened read-only
 * and nothing here ever deletes, moves, flags or otherwise modifies a message.
 * Messages are matched by Message-ID against the database, so whether the
 * human has already opened an email makes no difference.
 */

export class InboxNotConfiguredError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InboxNotConfiguredError";
  }
}

export interface InboundEmail {
  messageId: string;
  fromAddress: string;
  fromName: string;
  subject: string;
  receivedAt: Date;
  text: string;
  headers: Record<string, string | undefined>;
}

export interface InboxReader {
  fetchSince(since: Date, limit?: number): Promise<InboundEmail[]>;
}

export function isInboxConfigured(): boolean {
  return (
    (process.env.GMAIL_USER ?? "").trim().length > 0 &&
    (process.env.GMAIL_APP_PASSWORD ?? "").trim().length > 0
  );
}

function credentials(): { user: string; pass: string } {
  const user = (process.env.GMAIL_USER ?? "").trim();
  const pass = (process.env.GMAIL_APP_PASSWORD ?? "").replace(/\s+/g, "");
  if (!user || !pass) {
    throw new InboxNotConfiguredError(
      "Inbox reading is not configured. Set GMAIL_USER and GMAIL_APP_PASSWORD (a Google App Password).",
    );
  }
  return { user, pass };
}

export function describeInboxError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error);
  const lower = raw.toLowerCase();
  if (
    lower.includes("application-specific password") ||
    lower.includes("invalid credentials") ||
    lower.includes("authenticationfailed") ||
    lower.includes("auth")
  ) {
    return `Gmail refused the IMAP sign-in: ${raw}. If this is a Google Workspace (school) account, App Passwords may be blocked - switch GMAIL_USER to a personal @gmail.com account, and make sure IMAP is enabled in Gmail settings.`;
  }
  return raw;
}

function headerMap(raw: Map<string, unknown> | undefined): Record<string, string | undefined> {
  const out: Record<string, string | undefined> = {};
  if (!raw) return out;
  for (const [key, value] of raw) {
    if (typeof value === "string") out[key.toLowerCase()] = value;
    else if (value && typeof value === "object" && "value" in (value as object)) {
      out[key.toLowerCase()] = String((value as { value: unknown }).value);
    } else if (value !== undefined && value !== null) {
      out[key.toLowerCase()] = String(value);
    }
  }
  return out;
}

export const gmailInbox: InboxReader = {
  async fetchSince(since: Date, limit = 120): Promise<InboundEmail[]> {
    const { user, pass } = credentials();
    const client = new ImapFlow({
      host: "imap.gmail.com",
      port: 993,
      secure: true,
      auth: { user, pass },
      logger: false,
      emitLogs: false,
      socketTimeout: 30_000,
      greetingTimeout: 15_000,
    });

    const results: InboundEmail[] = [];
    await client.connect();
    try {
      // Read-only: this is a personal mailbox and nothing may be changed in it.
      await client.mailboxOpen("INBOX", { readOnly: true });

      const uids = await client.search({ since }, { uid: true });
      if (!uids || uids.length === 0) return [];

      const recent = uids.slice(-limit);
      for await (const message of client.fetch(
        recent,
        { uid: true, source: true, internalDate: true },
        { uid: true },
      )) {
        if (!message.source) continue;
        let parsed;
        try {
          parsed = await simpleParser(message.source);
        } catch {
          continue; // A message we cannot parse is skipped, never fatal.
        }

        const from = parsed.from?.value?.[0];
        const messageId =
          parsed.messageId ??
          `uid-${message.uid}@imap.local`;

        results.push({
          messageId: messageId.trim(),
          fromAddress: (from?.address ?? "").toLowerCase().trim(),
          fromName: from?.name ?? "",
          subject: parsed.subject ?? "",
          receivedAt: toDate(parsed.date) ?? toDate(message.internalDate) ?? new Date(),
          text:
            parsed.text ??
            (parsed.html ? stripHtml(String(parsed.html)) : "") ??
            "",
          headers: headerMap(parsed.headers as unknown as Map<string, unknown>),
        });
      }
    } finally {
      try {
        await client.logout();
      } catch {
        client.close();
      }
    }

    return results;
  },
};

function toDate(value: unknown): Date | null {
  if (!value) return null;
  const d = value instanceof Date ? value : new Date(String(value));
  return Number.isNaN(d.getTime()) ? null : d;
}

function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}
