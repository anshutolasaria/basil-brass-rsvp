import { parseReply, type ParseOutcome } from "../ai/gemini";
import { gmailInbox, isInboxConfigured, type InboxReader } from "../mail/inbox";
import { gmailMailer, isMailConfigured, type Mailer } from "../mail/sender";

/**
 * Everything the engine touches that is not the database.
 *
 * Injecting these is what lets the whole event lifecycle run in a test with a
 * fake clock, a fake mailbox and no network at all.
 */
export interface EngineDeps {
  mailer: Mailer | null;
  inbox: InboxReader | null;
  parseReply: (
    body: string,
    context?: { guestName?: string; eventName?: string },
  ) => Promise<ParseOutcome>;
  now: () => Date;
}

export function defaultDeps(): EngineDeps {
  return {
    mailer: isMailConfigured() ? gmailMailer : null,
    inbox: isInboxConfigured() ? gmailInbox : null,
    parseReply,
    now: () => new Date(),
  };
}
