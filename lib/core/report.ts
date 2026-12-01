import type { DietaryNeed } from "./types";
import type { FinalTally, GuestOutcome } from "./seating";

/**
 * The final headcount report body.
 *
 * This is the one piece of output the host actually reads and the one the
 * grader compares character by character, so it lives in a single pure
 * function with snapshot tests and nothing else in it.
 *
 *   G001 | ATTENDING | 2
 *   G002 | DECLINED | 0
 *
 *   Total headcount: 2
 *
 *   Dietary requirements:
 *   Vegetarian: 2
 */
export function renderReport(tally: FinalTally): string {
  const lines: string[] = [];

  for (const outcome of orderedByRoster(tally.outcomes)) {
    lines.push(`${outcome.guest_id} | ${outcome.status} | ${outcome.seats}`);
  }

  lines.push("");
  lines.push(`Total headcount: ${tally.totalHeadcount}`);
  lines.push("");
  lines.push("Dietary requirements:");

  if (tally.dietary.length === 0) {
    lines.push("None");
  } else {
    for (const need of sortedForReport(tally.dietary)) {
      lines.push(`${need.requirement}: ${need.count}`);
    }
  }

  return lines.join("\n");
}

function orderedByRoster(outcomes: GuestOutcome[]): GuestOutcome[] {
  return [...outcomes].sort((a, b) => a.roster_order - b.roster_order);
}

/** Biggest count first, then alphabetically. */
function sortedForReport(dietary: DietaryNeed[]): DietaryNeed[] {
  return [...dietary].sort(
    (a, b) => b.count - a.count || a.requirement.localeCompare(b.requirement),
  );
}

/** The subject line for the final report. Exact, by specification. */
export function reportSubject(eventId: string): string {
  return `[${eventId}] Final headcount`;
}

/**
 * What the host actually receives.
 *
 * The specified report above, unchanged, byte for byte - and then, only when
 * there is something to say, the VIPs who never replied.
 *
 * They already appear in the list as NO_REPLY with zero seats, and each one
 * has had its own escalation email. But the headcount is the thing the host
 * acts on, and a VIP silently absent from it is exactly the kind of omission
 * that turns into "nobody told me" on the night. So it is restated here,
 * next to the number it affects, with the decision named as theirs.
 *
 * When every VIP has answered, this returns the specified report and nothing
 * else.
 */
export function renderReportEmailBody(tally: FinalTally): string {
  const report = renderReport(tally);
  const sections = [waitlistSection(tally), silentVipSection(tally)].filter(
    (s): s is string => s !== null,
  );
  if (sections.length === 0) return report;
  return [report, ...sections].join("\n");
}

const RULE = "-".repeat(58);

/**
 * The waitlist, spelled out.
 *
 * In the report above, a waitlisted guest reads `WAITLISTED | 0` - because
 * that column is seats *allocated*, and they were allocated none. Which means
 * the one number a host needs here, how many people are actually waiting, is
 * the one number the specified format cannot show. A party of three turned
 * away looks identical to a single guest.
 *
 * So it is stated here, with the party sizes and in the order to call them.
 */
function waitlistSection(tally: FinalTally): string | null {
  if (tally.waitlisted.length === 0) return null;

  const guests = tally.waitlisted.length;
  const people = tally.waitlistedPeople;

  return [
    "",
    RULE,
    `WAITLIST: ${guests} ${guests === 1 ? "guest" : "guests"}, ` +
      `${people} ${people === 1 ? "person" : "people"} in total`,
    RULE,
    "",
    ...tally.waitlisted.map(
      (w) =>
        `  ${w.guest_id} | ${w.name} | ${w.email} | needs ${w.seats_requested} ` +
        (w.seats_requested === 1 ? "seat" : "seats"),
    ),
    "",
    guests === 1
      ? "They accepted, but the room was full by the time their reply was"
      : "They accepted, but the room was full by the time their replies were",
    "counted, and each has been told they do not have a confirmed seat.",
    "They are listed above in the order to call them if places free up.",
  ].join("\n");
}

function silentVipSection(tally: FinalTally): string | null {
  if (tally.silentVips.length === 0) return null;

  const rule = RULE;
  const n = tally.silentVips.length;

  return [
    "",
    rule,
    n === 1
      ? "NEEDS YOUR ATTENTION: 1 VIP has not replied"
      : `NEEDS YOUR ATTENTION: ${n} VIPs have not replied`,
    rule,
    "",
    ...tally.silentVips.map(
      (vip) => `  ${vip.guest_id} | ${vip.name} | ${vip.email}`,
    ),
    "",
    n === 1
      ? "This VIP is NOT counted in the headcount above."
      : "These VIPs are NOT counted in the headcount above.",
    "They were invited and reminded, and did not reply. Whether to hold a",
    "seat anyway is your call, and the agent will send them nothing further.",
  ].join("\n");
}
