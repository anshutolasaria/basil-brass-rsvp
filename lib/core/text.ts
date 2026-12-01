/**
 * Turning a raw email body into just the words the guest typed this time.
 *
 * Replies arrive with the whole thread quoted underneath. If that is left in,
 * the parser reads the invitation's own words ("are you coming?") as if the
 * guest had written them.
 */

const QUOTE_HEADER_PATTERNS: RegExp[] = [
  /^on\s.+\swrote:\s*$/i,
  /^on\s.+\s<[^>]+>\s*wrote:\s*$/i,
  /^-{2,}\s*original message\s*-{2,}\s*$/i,
  /^_{5,}\s*$/,
  /^-{5,}\s*$/,
  /^from:\s.+$/i,
  /^sent from my \w+/i,
  /^get outlook for \w+/i,
  /^\s*».*$/,
];

/** A line that is only the signature separator "-- ". */
const SIGNATURE_SEPARATOR = /^--\s*$/;

/**
 * Strip quoted history and signatures. Conservative: when stripping would
 * leave nothing at all, the original text is returned instead, because an
 * empty body parses as "unclear" and would trigger a pointless clarification.
 */
export function stripQuotedText(body: string): string {
  if (!body) return "";
  const normalised = body.replace(/\r\n?/g, "\n");
  const lines = normalised.split("\n");
  const kept: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (trimmed.startsWith(">")) break;
    if (SIGNATURE_SEPARATOR.test(trimmed)) break;
    if (QUOTE_HEADER_PATTERNS.some((re) => re.test(trimmed))) break;

    // Gmail splits "On <date> <name>" and "<addr> wrote:" across two lines.
    if (/^on\s.{0,120}$/i.test(trimmed) && /wrote:\s*$/i.test((lines[i + 1] ?? "").trim())) {
      break;
    }

    kept.push(line);
  }

  const result = kept.join("\n").trim();
  if (result.length > 0) return collapse(result);

  // Nothing survived. Some clients - and some people - quote their own answer,
  // so unquote the text rather than dropping it: an empty body would read as
  // "unclear" and trigger a pointless clarifying email.
  const salvaged = lines
    .map((line) => line.replace(/^\s*>+\s?/, ""))
    .join("\n")
    .trim();
  return collapse(salvaged || normalised.trim());
}

function collapse(text: string): string {
  return text.replace(/\n{3,}/g, "\n\n").trim();
}

/** True when the message looks like an automatic reply rather than a person. */
export function isAutoReply(
  headers: Record<string, string | undefined>,
  subject: string,
  body: string,
): boolean {
  const autoSubmitted = (headers["auto-submitted"] ?? "").toLowerCase();
  if (autoSubmitted && autoSubmitted !== "no") return true;
  if (headers["x-autoreply"] || headers["x-autorespond"]) return true;
  const precedence = (headers["precedence"] ?? "").toLowerCase();
  if (["auto_reply", "bulk", "junk", "list"].includes(precedence)) return true;
  if ((headers["x-auto-response-suppress"] ?? "").length > 0) return true;

  const haystack = `${subject}\n${body.slice(0, 400)}`.toLowerCase();
  return /\b(out of (the )?office|automatic reply|auto[- ]reply|autoreply|on (annual |vacation|holiday|leave)|i am currently (away|out of)|away from my (desk|email)|maternity leave|parental leave)\b/.test(
    haystack,
  );
}

/** True when the message is a delivery failure rather than a guest's words. */
export function isBounce(
  fromAddress: string,
  headers: Record<string, string | undefined>,
  subject: string,
): boolean {
  const from = (fromAddress ?? "").toLowerCase();
  if (/(mailer-daemon|postmaster|no-?reply@.*(mail|smtp))/.test(from)) return true;
  const contentType = (headers["content-type"] ?? "").toLowerCase();
  if (contentType.includes("report-type=delivery-status")) return true;
  return /\b(undelivered mail|delivery status notification|mail delivery (failed|subsystem)|returned mail|undeliverable|address not found|failure notice)\b/i.test(
    subject ?? "",
  );
}

/**
 * Which address a bounce is complaining about.
 *
 * A delivery failure arrives from mailer-daemon, never from the guest, so the
 * guest it concerns has to be read out of the message itself. Postfix and
 * Gmail both set `X-Failed-Recipients`; where that is missing, the body names
 * the address, usually right after "Your message wasn't delivered to".
 *
 * Returns every address found, lower-cased. The caller matches them against
 * the roster, so an address belonging to nobody is harmless.
 */
export function failedRecipients(
  headers: Record<string, string | undefined>,
  body: string,
): string[] {
  const found = new Set<string>();

  const headerValue =
    headers["x-failed-recipients"] ??
    headers["final-recipient"] ??
    headers["original-recipient"] ??
    "";
  for (const part of headerValue.split(/[,;]/)) {
    const address = part.replace(/^.*;/, "").trim().toLowerCase();
    if (address.includes("@")) found.add(address.replace(/^<|>$/g, ""));
  }

  // The human-readable part of the bounce. Bounded, because a bounce quotes
  // the whole original message underneath - including our own From address.
  const head = (body ?? "").slice(0, 2000);
  const ADDRESS = /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g;
  let match: RegExpExecArray | null;
  while ((match = ADDRESS.exec(head)) !== null) {
    const address = match[0].toLowerCase();
    // Never the postmaster's own address, and never a support link.
    if (/mailer-daemon|postmaster|noreply|no-reply|googlemail\.com>?$/.test(address)) {
      continue;
    }
    found.add(address);
  }

  return [...found];
}

/**
 * Pull the event tag out of a subject line: "Re: [EV-01] ..." -> "EV-01".
 * Returns every tag found, because a forwarded thread can carry more than one.
 */
export function extractEventTags(subject: string): string[] {
  if (!subject) return [];
  const tags: string[] = [];
  const re = /\[([^\]]{1,64})\]/g;
  let match: RegExpExecArray | null;
  while ((match = re.exec(subject)) !== null) {
    const tag = match[1].trim();
    if (tag) tags.push(tag);
  }
  return tags;
}

/** True when `subject` carries the tag for `eventId`, ignoring Re:/Fwd: noise. */
export function subjectHasEventTag(subject: string, eventId: string): boolean {
  if (!eventId) return false;
  const wanted = eventId.trim().toLowerCase();
  return extractEventTags(subject).some((t) => t.toLowerCase() === wanted);
}
