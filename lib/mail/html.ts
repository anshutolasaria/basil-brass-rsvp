/**
 * The HTML half of every email, in the "Ledger brief" design.
 *
 * Email HTML is not web HTML. Tables for layout, inline styles only, no grid
 * or flexbox, 600px wide, web-safe fonts because custom ones rarely load, and
 * every button is a table cell with a background colour - the only shape
 * Outlook renders. Nothing here loads an external image or stylesheet, so a
 * client that blocks remote content still shows the whole email.
 *
 * Every message also carries the plain-text body from `templates.ts`. That is
 * not a fallback nobody reads: clients that refuse HTML show it, and the
 * agent's own tests assert against it.
 */

const C = {
  cream: "#f7f3ea",
  card: "#ffffff",
  border: "#e6dfcf",
  basil: "#2f5d3a",
  basilDark: "#1f3f27",
  basilTint: "#eef3ec",
  basilEdge: "#cddac7",
  brass: "#7a5a14",
  brassBg: "#fbf3de",
  brassBorder: "#e8d3a0",
  brassHeading: "#5c430f",
  text: "#1f2a22",
  muted: "#4a5548",
  waitlist: "#9a4b0f",
};

const SERIF = "Georgia, 'Times New Roman', serif";
const SANS = "-apple-system, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif";

/** Escape anything that came from a spreadsheet before it meets markup. */
export function esc(value: string): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface DetailRow {
  label: string;
  value: string;
}

export interface ActionButton {
  href: string;
  label: string;
  tone: "primary" | "quiet";
}

export interface ShellOptions {
  /** Small caps line above the title. */
  eyebrow: string;
  /** The event name, set in the serif face. */
  title: string;
  /** The label/value table under the title. */
  rows?: DetailRow[];
  /** Paragraphs of prose, already escaped where they contain data. */
  paragraphs?: string[];
  /** One row of buttons. */
  actions?: ActionButton[];
  /** Introduces the buttons. */
  actionsIntro?: string;
  /** Blocks of extra content, in order, after the buttons. */
  blocks?: string[];
  /** Closing line above the signature. */
  footnote?: string;
  /** Hidden text some clients show beside the subject in the inbox list. */
  preheader?: string;
  /** Accent colour of the left spine. */
  spine?: string;
}

/**
 * A button that survives Outlook: a table cell with a background, not a
 * styled anchor.
 */
function renderButton(action: ActionButton, width: string): string {
  const primary = action.tone === "primary";
  const bg = primary ? C.basil : "#ffffff";
  const fg = primary ? "#ffffff" : C.muted;
  const border = primary ? C.basil : C.border;
  return `<table role="presentation" cellpadding="0" cellspacing="0" border="0" style="width:${width};">
  <tr><td align="center" bgcolor="${bg}" style="border-radius:8px;border:1px solid ${border};">
    <a href="${action.href}" style="display:block;padding:14px 18px;font-family:${SANS};font-size:15px;font-weight:600;color:${fg};text-decoration:none;border-radius:8px;">${esc(action.label)}</a>
  </td></tr></table>`;
}

export function chips(items: string[]): string {
  return items
    .map(
      (d) =>
        `<span style="display:inline-block;background:${C.basilTint};color:${C.basilDark};border:1px solid ${C.basilEdge};border-radius:999px;padding:4px 11px;font-family:${SANS};font-size:12.5px;margin:0 5px 7px 0;white-space:nowrap;">${esc(d)}</span>`,
    )
    .join("");
}

/** A labelled block, used for "Also tell us" and the host's detail panels. */
export function panel(
  heading: string,
  inner: string,
  tone: "basil" | "brass" = "basil",
): string {
  const bg = tone === "brass" ? C.brassBg : C.basilTint;
  const edge = tone === "brass" ? C.brassBorder : C.basilEdge;
  const ink = tone === "brass" ? C.brassHeading : C.basilDark;
  return `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${bg};border:1px solid ${edge};border-radius:10px;">
  <tr><td style="padding:18px 20px;">
    <div style="font-family:${SANS};font-size:12px;letter-spacing:.1em;text-transform:uppercase;color:${ink};font-weight:700;padding-bottom:10px;">${esc(heading)}</div>
    ${inner}
  </td></tr></table>`;
}

export function para(text: string, muted = false): string {
  return `<p style="margin:0 0 12px;font-family:${SANS};font-size:${muted ? "14" : "15.5"}px;line-height:1.65;color:${muted ? C.muted : C.text};">${text}</p>`;
}

/** Assemble one email. */
export function shell(o: ShellOptions): string {
  const spine = o.spine ?? C.basil;

  const rows = (o.rows ?? [])
    .map(
      (r, i) => `<tr>
      <td style="padding:11px 0;${i ? `border-top:1px solid ${C.border};` : ""}font-family:${SANS};font-size:12px;letter-spacing:.08em;text-transform:uppercase;color:${C.muted};width:42%;">${esc(r.label)}</td>
      <td style="padding:11px 0;${i ? `border-top:1px solid ${C.border};` : ""}font-family:${SANS};font-size:14.5px;color:${C.text};font-weight:600;">${esc(r.value)}</td>
    </tr>`,
    )
    .join("");

  const detailTable = rows
    ? `<tr><td style="padding:18px 32px 0;">
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-top:1px solid ${C.border};border-bottom:1px solid ${C.border};">${rows}</table>
      </td></tr>`
    : "";

  const prose = (o.paragraphs ?? []).length
    ? `<tr><td style="padding:22px 32px 0;">${(o.paragraphs ?? []).join("")}</td></tr>`
    : "";

  const actions = o.actions?.length
    ? `<tr><td style="padding:4px 32px 0;">
        ${o.actionsIntro ? para(o.actionsIntro, true) : ""}
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>
          ${o.actions
            .map(
              (a, i) =>
                `<td width="${Math.floor(100 / (o.actions as ActionButton[]).length)}%" style="${i < (o.actions as ActionButton[]).length - 1 ? "padding-right:10px;" : ""}">${renderButton(a, "100%")}</td>`,
            )
            .join("")}
        </tr></table>
      </td></tr>`
    : "";

  const blocks = (o.blocks ?? [])
    .map((b) => `<tr><td style="padding:20px 32px 0;">${b}</td></tr>`)
    .join("");

  const footnote = o.footnote
    ? `<tr><td style="padding:22px 32px 0;"><div style="height:1px;background:${C.border};margin-bottom:14px;"></div>${para(o.footnote, true)}</td></tr>`
    : "";

  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(o.title)}</title></head>
<body style="margin:0;padding:0;background:${C.cream};">
<div style="display:none;max-height:0;overflow:hidden;opacity:0;">${esc(o.preheader ?? "")}</div>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:${C.cream};">
<tr><td align="center" style="padding:26px 12px;">
<table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0" style="width:600px;max-width:100%;background:${C.card};border:1px solid ${C.border};border-left:5px solid ${spine};border-radius:8px;">
  <tr><td style="padding:28px 32px 0;">
    <div style="font-family:${SANS};font-size:11px;letter-spacing:.16em;text-transform:uppercase;color:${C.brass};font-weight:700;">${esc(o.eyebrow)}</div>
    <div style="font-family:${SERIF};font-size:26px;line-height:1.25;color:${C.basilDark};padding:10px 0 0;">${esc(o.title)}</div>
  </td></tr>
  ${detailTable}
  ${prose}
  ${actions}
  ${blocks}
  ${footnote}
  <tr><td style="padding:20px 32px 30px;">
    <div style="font-family:${SERIF};font-size:15px;color:${C.basil};">With warm regards,</div>
    <div style="font-family:${SERIF};font-size:15px;color:${C.basilDark};font-weight:bold;">Basil &amp; Brass Events</div>
  </td></tr>
</table>
</td></tr></table>
</body></html>`;
}

export const COLORS = C;
