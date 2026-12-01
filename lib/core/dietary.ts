import type { DietaryNeed } from "./types";

/**
 * The canonical dietary labels. Anything the parser recognises is folded onto
 * one of these so the kitchen summary does not end up with "veg", "Veg" and
 * "Vegetarian" as three separate lines.
 */
export const CANONICAL = [
  "Vegetarian",
  "Vegan",
  "Jain",
  "Eggetarian",
  "Gluten-free",
  "Dairy-free",
  "Nut allergy",
  "Halal",
  "Kosher",
] as const;

/** Phrases that mean "no dietary requirement at all" and add nothing. */
const NONE_PATTERNS =
  /^(none|no|nil|na|n\/?a|nothing|no restrictions?|no dietary( restrictions?| requirements?)?|no preference|anything|all good|normal|regular|no allergies|nothing specific|everything|non[- ]?veg|non vegetarian|eats everything)$/i;

interface Synonym {
  canonical: string;
  test: RegExp;
}

const SYNONYMS: Synonym[] = [
  { canonical: "Vegan", test: /\bvegan\b/i },
  { canonical: "Jain", test: /\bjain\b|no onion\s*(,|and|&)?\s*no garlic|without onion and garlic/i },
  { canonical: "Eggetarian", test: /\begg(etarian|itarian)?\b(?!\s*free)|\bovo[- ]?vegetarian\b/i },
  {
    canonical: "Gluten-free",
    test: /\bgluten[\s-]?free\b|\bno gluten\b|\bgluten intoleran|\bcoeliac\b|\bceliac\b|\bwheat allerg/i,
  },
  {
    canonical: "Dairy-free",
    test: /\bdairy[\s-]?free\b|\bno dairy\b|\blactose[\s-]?(intolerant|free)\b|\blactose intoleran|\bmilk allerg/i,
  },
  {
    canonical: "Nut allergy",
    test: /\b(nut|nuts|peanut|peanuts|almond|cashew)\b[^.]{0,20}\ballerg|allergic to [^.]{0,15}\b(nut|nuts|peanut|peanuts)\b|\bnut[\s-]?free\b|\bno nuts\b/i,
  },
  { canonical: "Halal", test: /\bhalal\b/i },
  { canonical: "Kosher", test: /\bkosher\b/i },
  {
    canonical: "Vegetarian",
    test: /\bveg\b|\bvegetarian\b|\bpure veg\b|\bshakahari\b|\bno meat\b|\bveggie\b|\bsattvic\b/i,
  },
];

/** Title-case an arbitrary label, keeping hyphens and dropping noise. */
export function titleCase(label: string): string {
  return label
    .trim()
    .replace(/\s+/g, " ")
    .split(" ")
    .map((word) =>
      word
        .split("-")
        .map((part) =>
          part.length === 0
            ? part
            : part[0].toUpperCase() + part.slice(1).toLowerCase(),
        )
        .join("-"),
    )
    .join(" ");
}

/**
 * Fold one free-text dietary label onto a canonical name.
 * Returns null when the label means "no requirement".
 */
export function normaliseDietary(raw: string): string | null {
  const cleaned = raw.trim().replace(/[.;:,]+$/, "").replace(/\s+/g, " ");
  if (cleaned === "") return null;
  if (NONE_PATTERNS.test(cleaned)) return null;

  for (const { canonical, test } of SYNONYMS) {
    if (test.test(cleaned)) return canonical;
  }

  // An unrecognised but real requirement: keep it, shortened and title-cased.
  const short = cleaned.split(/\s+/).slice(0, 4).join(" ");
  return titleCase(short);
}

/**
 * Merge a list of dietary needs: normalise the labels, drop the empty ones,
 * and add up the counts for labels that fold together.
 */
export function mergeDietary(needs: DietaryNeed[]): DietaryNeed[] {
  const totals = new Map<string, number>();
  for (const need of needs) {
    if (!need) continue;
    const label = normaliseDietary(String(need.requirement ?? ""));
    if (!label) continue;
    const count = Math.max(
      0,
      Math.round(Number.isFinite(need.count) ? Number(need.count) : 1),
    );
    if (count === 0) continue;
    totals.set(label, (totals.get(label) ?? 0) + count);
  }
  return [...totals.entries()].map(([requirement, count]) => ({
    requirement,
    count,
  }));
}

/**
 * Sort for display and for the host report: biggest count first, then
 * alphabetically so the output is stable.
 */
export function sortDietary(needs: DietaryNeed[]): DietaryNeed[] {
  return [...needs].sort(
    (a, b) => b.count - a.count || a.requirement.localeCompare(b.requirement),
  );
}

/** Pull dietary labels straight out of free text, for the fallback parser. */
export function detectDietary(text: string): string[] {
  const found: string[] = [];
  for (const { canonical, test } of SYNONYMS) {
    if (test.test(text) && !found.includes(canonical)) found.push(canonical);
  }
  // "Vegan" implies no separate "Vegetarian" line for the same person.
  if (found.includes("Vegan") && found.includes("Vegetarian")) {
    return found.filter((f) => f !== "Vegetarian");
  }
  return found;
}
