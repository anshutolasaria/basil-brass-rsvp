import { detectDietary, mergeDietary } from "./dietary";
import { stripQuotedText } from "./text";
import type { Attendance, ParsedReply } from "./types";

/**
 * The deterministic reply parser.
 *
 * This is the fallback used whenever Gemini is unavailable, slow, rate-limited
 * or returns something that is not valid JSON. It is keyword-based and
 * therefore blunter than the model, but it never fails and it never costs
 * anything, so the agent keeps working when the AI does not.
 */

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  a: 1,
  an: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  do: 2, // Hindi
  teen: 3,
  char: 4,
};

const OPT_OUT =
  /\b(unsubscribe|stop emailing|stop sending|stop mailing|remove me|take me off|opt[\s-]?out|do ?n'?t email me|do not email me|no more emails?|leave me alone|delete my (email|address)|mujhe mail mat|mail mat bhejo)\b/i;

const MAYBE =
  /\b(maybe|may be|not sure|unsure|uncertain|tentative(ly)?|will try|i'?ll try|trying to|try to (make|come|attend)|let you know|get back to you|confirm (later|closer)|revert (later|soon)|depends|depending on|perhaps|possibly|probably|most likely|if i can|if possible|hope to|hoping to|50[\s-]?50|shayad|pata nahi|dekhta hoon|dekhte hain|dekhti hoon|koshish kar|abhi confirm nahi)\b/i;

const NO =
  /\b(can'?t make it|cannot make it|can'?t attend|cannot attend|can'?t come|cannot come|can'?t join|cannot join|won'?t be able|will not be able|unable to (attend|come|make|join)|not able to (attend|come|make|join)|not attending|not coming|won'?t be (there|coming|attending)|will not be (there|coming|attending)|have to (decline|pass)|must decline|i decline|count me out|give it a miss|i'?ll pass|i will pass|regret(fully| that| to)?|unfortunately|afraid i|sadly i|out of (town|station|the country)|travel+ing that|away that (day|week)|prior commitment|another commitment|clash(es|ing)? with|nahi aa (paunga|paungi|paungee|raha|rahi|sakunga|sakungi|payenge)|nahi aaunga|nahi aaungi|nahi aa payenge|nahi aa pa)\b/i;

const LEADING_NO =
  /^\s*(no|nope|nah|nahi|naa)\b[\s,.!-]*(?:$|i\b|we\b|thanks|thank|sorry|unfortunately|sadly|regret|can|cannot|won|will not|not\b|unable)/i;

const RSVP_FIELD_NO = /\b(rsvp|attending|attendance|coming|response)\s*[:=-]\s*(no|n|false|declin)/i;

const YES =
  /\b(yes|yess+|yep|yeah|yup|ya|sure|of course|definitely|certainly|absolutely|happily|gladly|count me in|count us in|i'?m in|we'?re in|i am in|we are in|will attend|will be attending|i'?ll attend|will be there|i'?ll be there|we'?ll be there|see you there|see you on|happy to (join|attend|come|be there)|looking forward|look forward|wouldn'?t miss|i'?m coming|we'?re coming|i am coming|we are coming|coming|i'?ll come|we'?ll come|i'?ll join|we'?ll join|will join|confirming my|confirmed|please count me|book me|mark me|i'?m attending|we'?re attending|haan|haa+n?|ha ji|ji haan|ji\b|zaroor|bilkul|aa raha|aa rahi|aa rahe|aaunga|aaungi|aayenge|pakka|zarur|milte hain)\b/i;

const RSVP_FIELD_YES = /\b(rsvp|attending|attendance|coming|response)\s*[:=-]\s*(yes|y|true|accept)/i;

const ALONE =
  /\b(alone|by myself|just me|only me|solo|on my own|just myself|no (one|body) else|no guests?|no plus[\s-]?ones?|single)\b/i;

/** The relatives and companions that count as exactly one extra head. */
const SINGLE_COMPANION =
  /\b(wife|husband|spouse|partner|girlfriend|boyfriend|fiance|fiancee|son|daughter|kid|child|mother|father|mom|mum|dad|brother|sister|friend|colleague|guest|plus[\s-]?one|better half|missus)\b/i;

function numberFrom(token: string | undefined): number | null {
  if (!token) return null;
  const t = token.trim().toLowerCase();
  if (/^\d+$/.test(t)) {
    const n = Number(t);
    return Number.isFinite(n) ? n : null;
  }
  return NUMBER_WORDS[t] ?? null;
}

function clampPlusOnes(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.min(20, Math.max(0, Math.round(n)));
}

/**
 * How many extra people the guest is bringing. Counts additional heads only,
 * never the guest themselves.
 */
export function extractPlusOnes(text: string): number {
  const t = text.toLowerCase();

  // "+2", "plus 2", "+ two"
  const plusDigit = t.match(/(?:^|[\s(,])\+\s*(\d{1,2})\b/) ?? t.match(/\bplus\s+(\d{1,2})\b/);
  if (plusDigit) {
    const n = numberFrom(plusDigit[1]);
    if (n !== null) return clampPlusOnes(n);
  }
  if (/(?:^|[\s(,])\+\s*(one|two|three|four|five)\b/.test(t)) {
    const m = t.match(/(?:^|[\s(,])\+\s*(one|two|three|four|five)\b/);
    const n = numberFrom(m?.[1]);
    if (n !== null) return clampPlusOnes(n);
  }
  // A bare "+1" with no space handled above; "plus one" as words:
  if (/\bplus[\s-]?ones?\b/.test(t) && !/\bno plus[\s-]?ones?\b/.test(t)) {
    const withCount = t.match(/\b(\d{1,2}|one|two|three|four|five)\s+plus[\s-]?ones?\b/);
    const n = numberFrom(withCount?.[1]);
    return clampPlusOnes(n ?? 1);
  }

  if (ALONE.test(t)) return 0;

  // "party of 4", "table of 3", "we are 4", "there will be 3 of us"
  const partyOf = t.match(/\b(?:party|table|group|total)\s+of\s+(\d{1,2}|one|two|three|four|five|six)\b/);
  if (partyOf) {
    const n = numberFrom(partyOf[1]);
    if (n !== null) return clampPlusOnes(n - 1);
  }
  const ofUs = t.match(
    /\b(?:we (?:are|will be|shall be)|there (?:will|would) be|it(?:'| i)?s)\s+(\d{1,2}|two|three|four|five|six)\b(?:\s+of us)?/,
  );
  if (ofUs) {
    const n = numberFrom(ofUs[1]);
    if (n !== null && n >= 1) return clampPlusOnes(n - 1);
  }
  const usCount = t.match(/\b(\d{1,2}|two|three|four|five|six)\s+of us\b/);
  if (usCount) {
    const n = numberFrom(usCount[1]);
    if (n !== null && n >= 1) return clampPlusOnes(n - 1);
  }

  // "bringing 2 guests", "with my two kids", "bringing along three friends"
  const counted = t.match(
    /\b(?:bring(?:ing)?(?:\s+along)?|with|accompanied by|along with|getting|ko?i)\s+(?:my\s+|our\s+|a\s+|an\s+)?(\d{1,2}|one|two|three|four|five|six)\s+(?:more\s+)?(?:guests?|people|persons?|friends?|colleagues?|kids?|children|family members?|others?|folks)\b/,
  );
  if (counted) {
    const n = numberFrom(counted[1]);
    if (n !== null) return clampPlusOnes(n);
  }

  // "2 additional guests", "3 extra people", "2 more"
  const extra = t.match(
    /\b(\d{1,2}|one|two|three|four|five|six)\s+(?:additional|extra|more|further)\s*(?:guests?|people|persons?|friends?|seats?)?\b/,
  );
  if (extra) {
    const n = numberFrom(extra[1]);
    if (n !== null) return clampPlusOnes(n);
  }

  // "bringing my wife", "coming with my husband", "me and my partner"
  const companionPhrase = t.match(
    /\b(?:bring(?:ing)?(?:\s+along)?|with|accompanied by|along with|and|&)\s+(?:my|our)\s+([a-z ]{2,40})/,
  );
  if (companionPhrase && SINGLE_COMPANION.test(companionPhrase[1])) {
    // "my wife and kids" is at least two extra heads; be honest about the one
    // we can count and let the clarification cover the rest.
    const segment = companionPhrase[1];
    const companions = segment
      .split(/\band\b|,|&|\+/)
      .map((s) => s.trim())
      .filter((s) => SINGLE_COMPANION.test(s));
    return clampPlusOnes(Math.max(1, companions.length));
  }
  if (/\bmy\s+(wife|husband|spouse|partner)\s+and\s+i\b/.test(t)) return 1;
  if (/\b(me|myself)\s+and\s+my\s+(wife|husband|spouse|partner|friend|colleague)\b/.test(t)) {
    return 1;
  }
  if (/\b(bringing|bring)\s+(a\s+)?(guest|friend|colleague|plus[\s-]?one)\b/.test(t)) return 1;

  return 0;
}

/**
 * Labelled lines, as produced by the one-tap buttons in the HTML invitation:
 *
 *   Bringing with me: my wife
 *   Dietary requirements: both vegetarian
 *
 * A guest who taps a button gets these pre-written and edits them in place, so
 * this is about to be the most common shape of reply there is. Prose handling
 * alone reads "Bringing with me: 2 colleagues" as nobody, because none of the
 * conversational patterns match a labelled field.
 */
const FIELD_PLUS_ONES =
  /^[ \t>*-]*(?:bringing(?:\s+with\s+me)?|accompanying\s+me|coming\s+with\s+me|guests?|plus[\s-]?ones?|extra\s+guests?|additional\s+guests?)\s*[:=]\s*(.+)$/im;

const FIELD_DIETARY =
  /^[ \t>*-]*(?:dietary(?:\s+requirements?|\s+needs?|\s+restrictions?)?|diet|food(?:\s+requirements?)?|allergies)\s*[:=]\s*(.+)$/im;

/** Values in a plus-ones field that mean nobody. */
const NOBODY =
  /^(no\s*one|no-one|noone|nobody|none|nil|na|n\/?a|just\s+me|only\s+me|myself|me|0|zero|-|–|x)$/i;

/**
 * How many extra heads a labelled value describes.
 * "my wife" is 1, "2 colleagues" is 2, "wife and 2 kids" is 3, "3" is 3.
 */
export function countPeopleIn(value: string): number {
  const v = value.trim().replace(/[.;]+$/, "");
  if (v === "" || NOBODY.test(v)) return 0;

  // A bare number in a labelled field is unambiguous, unlike in prose.
  const bare = v.match(/^(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)$/i);
  if (bare) return clampPlusOnes(numberFrom(bare[1]) ?? 0);

  let total = 0;
  for (const part of v.split(/\band\b|,|&|\+|\//i)) {
    const piece = part.trim();
    if (piece === "" || NOBODY.test(piece)) continue;

    const counted = piece.match(
      /\b(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)\b/i,
    );
    if (counted) {
      total += numberFrom(counted[1]) ?? 0;
      continue;
    }
    // A named companion with no number is one person.
    if (SINGLE_COMPANION.test(piece) || /^(my|our)\b/i.test(piece)) total += 1;
    else if (/[a-z]/i.test(piece)) total += 1;
  }

  return clampPlusOnes(total);
}

/** Read the labelled fields, if the reply has any. */
function labelledFields(text: string): {
  plusOnes: number | null;
  dietary: string | null;
} {
  const plus = text.match(FIELD_PLUS_ONES);
  const diet = text.match(FIELD_DIETARY);
  return {
    plusOnes: plus ? countPeopleIn(plus[1]) : null,
    dietary: diet ? diet[1].trim() : null,
  };
}

function earliestIndex(re: RegExp, text: string): number {
  const m = text.match(re);
  return m && m.index !== undefined ? m.index : Number.MAX_SAFE_INTEGER;
}

/** Decide yes / no / unclear from free text. */
export function extractAttendance(text: string): Attendance {
  const t = text.trim();
  if (t === "") return "unclear";

  // Explicit "RSVP: Yes" style fields beat everything else.
  if (RSVP_FIELD_YES.test(t)) return "yes";
  if (RSVP_FIELD_NO.test(t)) return "no";
  if (LEADING_NO.test(t)) return "no";

  // Whichever signal the guest wrote first is the one they meant. "Yes, I'm
  // coming, though my wife can't make it" is a yes; "Sorry, I can't make it,
  // I would have loved to come" is a no.
  const iMaybe = earliestIndex(MAYBE, t);
  const iNo = earliestIndex(NO, t);
  const iYes = earliestIndex(YES, t);

  const best = Math.min(iMaybe, iNo, iYes);
  if (best === Number.MAX_SAFE_INTEGER) return "unclear";
  if (best === iMaybe) return "unclear";
  if (best === iNo) return "no";
  return "yes";
}

/**
 * Parse a guest reply without any AI. Always returns a well-formed result.
 */
export function fallbackParse(rawBody: string): ParsedReply {
  const body = stripQuotedText(rawBody ?? "");
  const optOut = OPT_OUT.test(body);
  let attendance = extractAttendance(body);

  if (optOut && attendance === "unclear") attendance = "no";

  // A labelled field is an explicit answer and beats anything inferred from
  // prose: the guest typed it into the line we gave them.
  const fields = labelledFields(body);

  const plusOnes =
    attendance === "yes"
      ? (fields.plusOnes ?? extractPlusOnes(body))
      : 0;

  // Which text describes the dietary needs, and how many people it covers.
  const dietaryText = fields.dietary ?? body;
  const explicitCount = fields.dietary
    ? (numberFrom(fields.dietary.match(/\b(\d{1,2}|one|two|three|four|five)\b/i)?.[1]) ??
      null)
    : null;
  const coversParty =
    /\b(we|us|both|all of us|all|our|everyone|each|dono|hum)\b/i.test(dietaryText);

  const covers =
    explicitCount !== null && explicitCount > 0
      ? Math.min(explicitCount, 1 + plusOnes)
      : coversParty && plusOnes > 0
        ? 1 + plusOnes
        : 1;

  const dietary = mergeDietary(
    detectDietary(dietaryText).map((requirement) => ({ requirement, count: covers })),
  );

  // Confidence: a clear word in a short message is a confident read; a long
  // rambling message that only matched one keyword is not.
  let confidence = attendance === "unclear" ? 0.3 : 0.6;
  if (attendance !== "unclear" && body.length < 160) confidence = 0.7;
  if (optOut) confidence = 0.8;

  return {
    attendance,
    plus_ones: plusOnes,
    dietary: attendance === "yes" ? dietary : [],
    opt_out: optOut,
    confidence,
  };
}

/**
 * Coerce whatever came back from the model into a valid ParsedReply.
 * Throws when the payload is unusable, so the caller falls back.
 */
export function coerceParsedReply(value: unknown): ParsedReply {
  if (!value || typeof value !== "object") {
    throw new Error("model returned a non-object");
  }
  const o = value as Record<string, unknown>;

  const rawAttendance = String(o.attendance ?? "").toLowerCase().trim();
  if (!["yes", "no", "unclear"].includes(rawAttendance)) {
    throw new Error(`model returned attendance='${rawAttendance}'`);
  }
  const attendance = rawAttendance as Attendance;

  const plusOnesNum = Number(o.plus_ones ?? 0);
  const plus_ones =
    attendance === "yes" && Number.isFinite(plusOnesNum)
      ? clampPlusOnes(plusOnesNum)
      : 0;

  const rawDietary = Array.isArray(o.dietary) ? o.dietary : [];
  const dietary =
    attendance === "yes"
      ? mergeDietary(
          rawDietary.map((d) => {
            const item = (d ?? {}) as Record<string, unknown>;
            return {
              requirement: String(item.requirement ?? ""),
              count: Number(item.count ?? 1),
            };
          }),
        )
      : [];

  const confidenceNum = Number(o.confidence ?? 0.5);
  const confidence = Number.isFinite(confidenceNum)
    ? Math.min(1, Math.max(0, confidenceNum))
    : 0.5;

  return {
    attendance,
    plus_ones,
    dietary,
    opt_out: o.opt_out === true || String(o.opt_out).toLowerCase() === "true",
    confidence,
  };
}
