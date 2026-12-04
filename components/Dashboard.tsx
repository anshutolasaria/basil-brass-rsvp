"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  Copy,
  Loader2,
  RefreshCw,
  RotateCcw,
  Upload,
  FileSpreadsheet,
  LayoutDashboard,
  ListChecks,
  History,
  FileDown,
} from "lucide-react";
import type { RunStatusView } from "@/lib/engine/status";
import { countdown, istFull, istTime } from "@/lib/time";

/**
 * How often the open page asks the server what has changed. This is a
 * database read and costs about 400ms, so it can be fast.
 */
const POLL_MS = 1_200;

/**
 * The floor between two inbox checks.
 *
 * Checking the inbox means opening an IMAP connection to Gmail, which takes
 * two to four seconds on its own - that round trip, not this number, is what
 * sets how quickly a reply can possibly appear. So rather than waiting a
 * fixed interval the page starts the next check as soon as the last one has
 * finished, and this is only a floor so a fast reply cannot turn into a
 * hammering loop.
 */
const INBOX_FLOOR_MS = 900;

const STATUS_PILL: Record<string, { label: string; cls: string }> = {
  SENDING_INVITES: { label: "Sending invites", cls: "status-pill--sending" },
  OPEN: { label: "Collecting RSVPs", cls: "status-pill--open" },
  CLOSING: { label: "Closing", cls: "status-pill--sending" },
  CLOSED: { label: "Closed", cls: "status-pill--closed" },
};

const STATUS_WORD: Record<string, string> = {
  ATTENDING: "Attending",
  DECLINED: "Declined",
  WAITLISTED: "Waitlisted",
  NO_REPLY: "No reply",
  AWAITING: "Awaiting",
  UNCLEAR: "Unclear",
};

const EMAIL_KIND: Record<string, string> = {
  invite: "Invitation",
  reminder: "Reminder",
  clarify: "Clarifying email",
  waitlist: "Waitlist notice",
  escalation: "Escalation to host",
  bounce_alert: "Undeliverable address, host told",
  final_report: "Final headcount to host",
};

type TabKey = "overview" | "guests" | "activity" | "report";

const TABS: Array<{ key: TabKey; label: string; icon: typeof Circle }> = [
  { key: "overview", label: "Overview", icon: LayoutDashboard },
  { key: "guests", label: "Guest ledger", icon: ListChecks },
  { key: "activity", label: "Activity", icon: History },
  { key: "report", label: "Report", icon: FileDown },
];

export default function Dashboard({ runId }: { runId: string }) {
  const router = useRouter();
  const [data, setData] = useState<RunStatusView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [clock, setClock] = useState(() => Date.now());
  // Running the event again emails every guest on the list, so the button
  // asks once before it does that.
  const [confirmRerun, setConfirmRerun] = useState(false);
  const [rerunning, setRerunning] = useState(false);
  const [rerunError, setRerunError] = useState<string | null>(null);
  const ticking = useRef(false);
  /** Read inside the watcher loop, which outlives any one render. */
  const closedRef = useRef(false);
  const [tab, setTab] = useState<TabKey>("overview");
  const [lastChecked, setLastChecked] = useState<number | null>(null);

  const load = useCallback(async (): Promise<RunStatusView | null> => {
    try {
      const response = await fetch(`/api/events/${runId}`, { cache: "no-store" });
      const payload = (await response.json()) as RunStatusView | { error?: string };
      if (!response.ok || !("ok" in payload)) {
        setError(
          ("error" in payload && payload.error) ||
            `The event could not be loaded (HTTP ${response.status}).`,
        );
        return null;
      }
      setError(null);
      setData(payload);
      closedRef.current = payload.closed;
      return payload;
    } catch (e) {
      setError(
        e instanceof Error ? e.message : "The event could not be loaded.",
      );
      return null;
    }
  }, [runId]);

  /** Ask the server to process anything that is due, then reload. */
  const tick = useCallback(
    async (manual: boolean) => {
      if (ticking.current) return;
      ticking.current = true;
      if (manual) setChecking(true);
      try {
        await fetch(`/api/cron/tick?run_id=${encodeURIComponent(runId)}`, {
          method: "POST",
        });
      } catch {
        // A failed tick is not fatal: the external scheduler runs every minute.
      } finally {
        ticking.current = false;
        if (manual) setChecking(false);
        await load();
      }
    },
    [runId, load],
  );

  /** Start the same roster again, as a fresh run with its own clock. */
  const rerun = useCallback(async () => {
    setRerunning(true);
    setRerunError(null);
    try {
      const response = await fetch(`/api/events/${runId}/rerun`, {
        method: "POST",
      });
      const payload = (await response.json()) as {
        ok?: boolean;
        run_id?: string;
        error?: string;
      };
      if (!response.ok || !payload.ok || !payload.run_id) {
        setRerunError(payload.error ?? `Could not start again (HTTP ${response.status}).`);
        setRerunning(false);
        return;
      }
      router.push(`/events/${payload.run_id}`);
    } catch (e) {
      setRerunError(e instanceof Error ? e.message : "Could not start again.");
      setRerunning(false);
    }
  }, [runId, router]);

  // Poll every 15 seconds. The poll doubles as a backup scheduler: if nothing
  // has processed this event for a minute, the open dashboard nudges it.
  useEffect(() => {
    let cancelled = false;

    // Two loops, deliberately separate.
    //
    // The status poll is a cheap database read, so it runs on a short fixed
    // interval and keeps the numbers on screen current.
    const first = setTimeout(() => void load(), 0);
    const id = setInterval(() => void load(), POLL_MS);

    // The inbox watcher is the slow one: each check opens an IMAP connection
    // to Gmail. Rather than waiting out an interval between checks, it starts
    // the next one the moment the last finished, so the delay a guest sees is
    // one round trip rather than a round trip plus whatever is left of a
    // timer. It pauses when the tab is hidden, because nobody is watching and
    // Gmail should not be polled for an empty room.
    let watching = true;
    const watch = async () => {
      while (!cancelled && watching) {
        const started = Date.now();
        // Nothing to watch for once the window has shut, and nothing to
        // watch for while the tab is in the background.
        if (document.visibilityState === "visible" && !closedRef.current) {
          await tick(false);
          setLastChecked(Date.now());
        }
        const spent = Date.now() - started;
        if (spent < INBOX_FLOOR_MS) {
          await new Promise((r) => setTimeout(r, INBOX_FLOOR_MS - spent));
        }
      }
    };
    const watcher = setTimeout(() => void watch(), 150);

    return () => {
      cancelled = true;
      watching = false;
      clearTimeout(first);
      clearTimeout(watcher);
      clearInterval(id);
    };
  }, [load, tick]);

  // A one-second clock, so the countdown moves between polls.
  useEffect(() => {
    const id = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  if (error && !data) {
    return (
      <main className="page page--narrow stack">
        <div className="alert" role="alert">
          <p className="alert__title">
            <AlertTriangle size={18} aria-hidden />
            This event could not be loaded
          </p>
          <p className="small" style={{ margin: 0 }}>
            {error}
          </p>
        </div>
        <p>
          <Link href="/">Back to the upload page</Link>
        </p>
      </main>
    );
  }

  if (!data) {
    return (
      <main className="page stack">
        <p className="muted" style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <Loader2 size={18} className="spin" aria-hidden />
          Loading the event...
        </p>
      </main>
    );
  }

  const pill = STATUS_PILL[data.status] ?? {
    label: data.status,
    cls: "status-pill--open",
  };
  const remaining = data.closed
    ? "closed"
    : countdown(data.window_closes_at, new Date(clock));

  const { room } = data;
  const vipPct = room.capacity > 0 ? (room.vip_seats / room.capacity) * 100 : 0;
  const otherPct = room.capacity > 0 ? (room.other_seats / room.capacity) * 100 : 0;

  return (
    <main className="page stack">
      <header className="header-row">
        <div style={{ minWidth: 0 }}>
          <p className="eyebrow">Basil &amp; Brass Events</p>
          <h1 className="event-title serif">{data.event_name}</h1>
          <p className="subline">
            <span>{data.event_id}</span>
            <span aria-hidden>&middot;</span>
            <span>Venue for {data.venue_capacity}</span>
            <span aria-hidden>&middot;</span>
            <span>
              RSVPs {data.closed ? "closed" : "close"} at{" "}
              {istTime(data.window_closes_at)} (IST)
            </span>
            {!data.closed && (
              <>
                <span aria-hidden>&middot;</span>
                <span style={{ fontVariantNumeric: "tabular-nums", fontWeight: 600 }}>
                  {remaining} left
                </span>
              </>
            )}
            <span className={`status-pill ${pill.cls}`}>
              <Circle size={9} fill="currentColor" aria-hidden />
              {pill.label}
            </span>
          </p>
        </div>

        <div className="header-actions">
          {!data.closed && (
            <button
              type="button"
              className="btn"
              onClick={() => void tick(true)}
              disabled={checking}
            >
              {checking ? (
                <Loader2 size={17} className="spin" aria-hidden />
              ) : (
                <RefreshCw size={17} aria-hidden />
              )}
              {checking ? "Checking..." : "Check inbox now"}
            </button>
          )}
          <Link className={data.closed ? "btn" : "btn btn--ghost"} href="/">
            <Upload size={17} aria-hidden />
            New event
          </Link>
        </div>
      </header>

      {error && (
        <div className="alert" role="alert">
          <p className="alert__title">
            <AlertTriangle size={18} aria-hidden />
            The last refresh failed
          </p>
          <p className="small" style={{ margin: 0 }}>
            {error} The page will keep trying.
          </p>
        </div>
      )}

      <ConfigWarnings data={data} />

      <div className="tabs" role="tablist">
        {TABS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={tab === key}
            className={`tab${tab === key ? " tab--active" : ""}`}
            onClick={() => setTab(key)}
          >
            <Icon size={16} aria-hidden />
            {label}
            {key === "guests" && (
              <span className="tab__count">{data.counts.guests}</span>
            )}
            {key === "activity" && data.activity.length > 0 && (
              <span className="tab__count">{data.activity.length}</span>
            )}
          </button>
        ))}
      </div>

      {tab === "overview" && (
      <section className="card">
        <h2 className="card__title serif">The room</h2>
        <p className="card__sub">
          {data.closed
            ? "Final allocation, sent to the host."
            : "Provisional - seats accepted so far."}
        </p>
        <div className="room__figure">
          {room.used} of {room.capacity} seats
        </div>
        <p className="room__note">
          {room.free} free &middot; {data.counts.attending} attending &middot;{" "}
          {data.counts.waitlisted} waitlisted
          {data.waitlist_people > 0 && ` (${data.waitlist_people} ${data.waitlist_people === 1 ? "person" : "people"})`}
          {" "}&middot; {data.counts.awaiting}{" "}
          {/* Once the window has shut, nobody is awaiting anything. */}
          {data.closed ? "with no reply" : "awaiting a reply"}
        </p>
        <div
          className="bar"
          role="img"
          aria-label={`${room.used} of ${room.capacity} seats taken`}
        >
          <div
            className="bar__seg bar__seg--vip"
            style={{ width: `${Math.min(100, vipPct)}%` }}
          />
          <div
            className="bar__seg bar__seg--guest"
            style={{ width: `${Math.min(100 - vipPct, otherPct)}%` }}
          />
        </div>
        <div className="legend">
          <span className="legend__item">
            <span
              className="legend__swatch"
              style={{ background: "var(--brass)" }}
            />
            VIP seats ({room.vip_seats})
          </span>
          <span className="legend__item">
            <span
              className="legend__swatch"
              style={{ background: "var(--basil)" }}
            />
            Other guests and plus-ones ({room.other_seats})
          </span>
          <span className="legend__item">
            <span
              className="legend__swatch"
              style={{ background: "var(--free-seat)" }}
            />
            Free ({room.free})
          </span>
        </div>
      </section>
      )}

      {tab === "report" && data.closed && data.report && (
        <section className="card">
          <div className="header-row" style={{ marginBottom: 12 }}>
            <div>
              <h2 className="card__title serif">Final headcount</h2>
              <p className="card__sub" style={{ marginBottom: 0 }}>
                Sent to {data.host_email}
                {data.report_sent_at ? ` at ${istTime(data.report_sent_at)} (IST)` : ""}
                . Subject: <code>[{data.event_id}] Final headcount</code>
              </p>
            </div>
            <button
              type="button"
              className="btn btn--ghost btn--small"
              onClick={() => {
                void navigator.clipboard
                  .writeText(data.report ?? "")
                  .then(() => {
                    setCopied(true);
                    setTimeout(() => setCopied(false), 2000);
                  })
                  .catch(() => setCopied(false));
              }}
            >
              {copied ? <Check size={16} aria-hidden /> : <Copy size={16} aria-hidden />}
              {copied ? "Copied" : "Copy"}
            </button>
          </div>
          <pre className="mono">{data.report}</pre>
        </section>
      )}

      {tab === "overview" && data.closed && (
        <section className="card">
          <div className="header-row" style={{ alignItems: "center" }}>
            <div style={{ minWidth: 0 }}>
              <h2 className="card__title serif">This event is finished</h2>
              <p className="card__sub" style={{ marginBottom: 0 }}>
                {confirmRerun
                  ? `Running it again emails all ${data.counts.guests} guests a fresh invitation and starts a new ${data.rsvp_window_minutes}-minute window. The results above are kept.`
                  : "Start another round with the same guest list, or upload a different one."}
              </p>
            </div>
            <div className="header-actions">
              {confirmRerun ? (
                <>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => void rerun()}
                    disabled={rerunning}
                  >
                    {rerunning ? (
                      <Loader2 size={17} className="spin" aria-hidden />
                    ) : (
                      <RotateCcw size={17} aria-hidden />
                    )}
                    {rerunning
                      ? "Sending invitations..."
                      : `Yes, email all ${data.counts.guests} again`}
                  </button>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => setConfirmRerun(false)}
                    disabled={rerunning}
                  >
                    Cancel
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    className="btn"
                    onClick={() => setConfirmRerun(true)}
                  >
                    <RotateCcw size={17} aria-hidden />
                    Run this again
                  </button>
                  <Link className="btn btn--ghost" href="/">
                    <Upload size={17} aria-hidden />
                    Upload a different list
                  </Link>
                </>
              )}
            </div>
          </div>
          {rerunError && (
            <p className="small" style={{ color: "var(--waitlist)", marginBottom: 0, marginTop: 12 }}>
              {rerunError}
            </p>
          )}
        </section>
      )}

      {tab === "overview" && (
        <div className="columns">
          <section className="card">
            <h2 className="card__title serif">At a glance</h2>
            <p className="card__sub">
              {data.closed
                ? "Final numbers."
                : "Live, and changing as replies arrive."}
            </p>

            {/*
              One invited guest can be several people, so the two counts get
              their own columns. Showing them as a single list of tiles makes
              "1 attending" and "3 seats taken" look like a contradiction.
            */}
            <div className="headline">
              <div className="headline__n">{data.room.used}</div>
              <div>
                <div className="headline__label">
                  {data.closed ? "People to cater for" : "People so far"}
                </div>
                <div className="headline__note">{comingSentence(data)}</div>
              </div>
            </div>

            <div className="tablewrap" style={{ marginTop: 18 }}>
              <table className="grid grid--tight">
                <thead>
                  <tr>
                    <th>Who replied</th>
                    <th className="num">Guests</th>
                    <th className="num">People</th>
                    <th>What that means</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><strong>Coming</strong></td>
                    <td className="num">{data.counts.attending}</td>
                    <td className="num"><strong>{data.room.used}</strong></td>
                    <td className="muted">{comingSentence(data)}</td>
                  </tr>
                  <tr>
                    <td><strong>On the waitlist</strong></td>
                    <td className="num">{data.counts.waitlisted}</td>
                    <td className="num">{data.waitlist_people}</td>
                    <td className="muted">
                      {data.counts.waitlisted === 0
                        ? "Everyone who said yes got a seat."
                        : `Said yes, but the room was full. Not in the number above.`}
                    </td>
                  </tr>
                  <tr>
                    <td><strong>Said no</strong></td>
                    <td className="num">{data.counts.declined}</td>
                    <td className="num muted">&mdash;</td>
                    <td className="muted">
                      {data.counts.declined === 0
                        ? "Nobody has declined."
                        : "Told us they cannot come."}
                    </td>
                  </tr>
                  <tr>
                    <td>
                      <strong>{data.closed ? "Never replied" : "Still to reply"}</strong>
                    </td>
                    <td className="num">{data.counts.awaiting}</td>
                    <td className="num muted">&mdash;</td>
                    <td className="muted">
                      {data.counts.awaiting === 0
                        ? "Everyone has answered."
                        : data.silent_vips.length > 0
                          ? `Includes ${data.silent_vips.length} VIP${data.silent_vips.length === 1 ? "" : "s"}. Not counted above.`
                          : "Not counted above."}
                    </td>
                  </tr>
                  <tr>
                    <td><strong>Invited in total</strong></td>
                    <td className="num"><strong>{data.counts.guests}</strong></td>
                    <td className="num muted">&mdash;</td>
                    <td className="muted">Every name on the list you uploaded.</td>
                  </tr>
                </tbody>
              </table>
            </div>

            <div className="stat-row" style={{ marginTop: 16 }}>
              <div className="stat">
                <div className="stat__n">{data.room.capacity}</div>
                <div className="stat__label">Room holds</div>
              </div>
              <div className="stat">
                <div className="stat__n">{data.room.free}</div>
                <div className="stat__label">Seats free</div>
              </div>
              <div className="stat">
                <div className="stat__n">{data.counts.replies}</div>
                <div className="stat__label">Replies read</div>
              </div>
            </div>
          </section>

          <div className="stack">
            <section className="card">
              <h2 className="card__title serif">For the kitchen</h2>
              <p className="card__sub">
                {data.closed ? "Seated guests only." : "Based on acceptances so far."}
              </p>
              {data.dietary.length === 0 ? (
                <p className="small muted" style={{ margin: 0 }}>
                  No dietary requirements recorded yet.
                </p>
              ) : (
                <div className="pill-row">
                  {data.dietary.map((need) => (
                    <span className="pill" key={need.requirement}>
                      {need.requirement} &middot; {need.count}
                    </span>
                  ))}
                </div>
              )}
            </section>

            {data.waitlist.length > 0 && (
              <section
                className="alert"
                style={{ borderColor: "#e3c4a8", background: "#fdf3ec" }}
              >
                <p className="alert__title" style={{ color: "var(--waitlist)" }}>
                  <AlertTriangle size={18} aria-hidden />
                  Waitlist &mdash; {data.waitlist.length}{" "}
                  {data.waitlist.length === 1 ? "guest" : "guests"},{" "}
                  {data.waitlist_people}{" "}
                  {data.waitlist_people === 1 ? "person" : "people"}
                </p>
                <ul className="alert__list">
                  {data.waitlist.map((w) => (
                    <li key={w.guest_id}>
                      <strong>{w.name}</strong> ({w.guest_id}) &mdash; needs{" "}
                      {w.seats_requested}{" "}
                      {w.seats_requested === 1 ? "seat" : "seats"}
                    </li>
                  ))}
                </ul>
                <p className="small" style={{ marginBottom: 0, marginTop: 10 }}>
                  They accepted but the room was full. If places free up, call
                  them in this order.
                </p>
              </section>
            )}

            {data.silent_vips.length > 0 && (
              <section className="alert">
                <p className="alert__title">
                  <AlertTriangle size={18} aria-hidden />
                  Needs the host
                </p>
                <ul className="alert__list">
                  {data.silent_vips.map((vip) => (
                    <li key={vip.guest_id}>
                      <strong>{vip.name}</strong> ({vip.guest_id}) &mdash; VIP, no
                      reply after {vip.reminders_sent} reminder
                      {vip.reminders_sent === 1 ? "" : "s"}.
                    </li>
                  ))}
                </ul>
                <p className="small" style={{ marginBottom: 0, marginTop: 10 }}>
                  {data.closed
                    ? `${data.escalations_sent} escalation email${data.escalations_sent === 1 ? "" : "s"} sent to ${data.host_email}. These VIPs are not counted in the headcount.`
                    : `If they are still silent at the close, one escalation email per VIP goes to ${data.host_email} before the final headcount.`}
                </p>
              </section>
            )}
          </div>
        </div>
      )}

      {tab === "guests" && (
      <div className="columns columns--single">
        <section className="card">
          <h2 className="card__title serif">Guest ledger</h2>
          <p className="card__sub">
            {data.counts.guests} guests &middot; {data.counts.emails_sent} emails
            sent &middot; {data.counts.replies} replies read. Select a row to see
            that guest&apos;s emails.
          </p>
          <div className="ledger">
            {data.guests.map((guest) => {
              const open = expanded === guest.guest_id;
              return (
                <div key={guest.guest_id}>
                  <button
                    type="button"
                    className="ledger__row"
                    aria-expanded={open}
                    onClick={() => setExpanded(open ? null : guest.guest_id)}
                  >
                    <span style={{ minWidth: 0 }}>
                      <span className="ledger__name">
                        {guest.name}
                        {guest.vip && <span className="tag-vip">VIP</span>}
                        <span className="ledger__id">{guest.guest_id}</span>
                      </span>
                      {guest.note && <span className="ledger__note">{guest.note}</span>}
                    </span>
                    <span className="ledger__right">
                      <span
                        className={`status status--${guest.status.toLowerCase()}`}
                      >
                        {STATUS_WORD[guest.status] ?? guest.status}
                      </span>
                      <span className="ledger__seats">
                      {seatFigure(guest)}
                      <span className="ledger__seatword">{seatWord(guest)}</span>
                    </span>
                      {open ? (
                        <ChevronDown size={16} aria-hidden className="muted" />
                      ) : (
                        <ChevronRight size={16} aria-hidden className="muted" />
                      )}
                    </span>
                  </button>

                  {open && <GuestDetail guest={guest} />}
                </div>
              );
            })}
          </div>
        </section>
      </div>
      )}

      {tab === "activity" && (
        <section className="card">
          <h2 className="card__title serif">Activity</h2>
          <p className="card__sub">
            Every email sent and every reply read, newest first, in IST.
          </p>
          {data.activity.length === 0 ? (
            <p className="small muted" style={{ margin: 0 }}>
              Nothing yet.
            </p>
          ) : (
            <ul className="timeline timeline--tall">
              {[...data.activity].reverse().map((item, index) => (
                <li key={`${item.at}-${index}`}>
                  <span className="timeline__time">{istTime(item.at)}</span>
                  <span style={{ minWidth: 0 }}>
                    <span className="timeline__dir" style={{ marginRight: 6 }}>
                      {item.direction === "out" ? (
                        <ArrowUpRight
                          size={14}
                          aria-label="sent"
                          style={{ color: "var(--basil)" }}
                        />
                      ) : item.direction === "in" ? (
                        <ArrowDownLeft
                          size={14}
                          aria-label="received"
                          style={{ color: "var(--brass)" }}
                        />
                      ) : (
                        <Circle size={10} aria-hidden className="muted" />
                      )}
                    </span>
                    <span className="timeline__title">{item.title}</span>
                    {item.detail && (
                      <span className="timeline__detail"> &mdash; {item.detail}</span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === "report" && (
        <section className="card">
          <h2 className="card__title serif">Download the report</h2>
          <p className="card__sub">
            One row per guest with their status, seats and dietary
            requirements, plus a kitchen summary and the event&rsquo;s own numbers.
            {data.closed
              ? " These are the final figures."
              : " The window is still open, so these are the figures so far."}
          </p>
          <div className="header-actions">
            <a
              className="btn"
              href={`/api/events/${runId}/report.xlsx`}
              download
            >
              <FileSpreadsheet size={17} aria-hidden />
              Download Excel
            </a>
            {data.closed && (
              <a
                className="btn btn--ghost"
                href={`/api/events/${runId}/report`}
                target="_blank"
                rel="noreferrer"
              >
                <FileDown size={17} aria-hidden />
                Plain text report
              </a>
            )}
          </div>
          <div className="tablewrap" style={{ marginTop: 20 }}>
            <table className="grid">
              <thead>
                <tr>
                  <th>Guest ID</th>
                  <th>Name</th>
                  <th>Email</th>
                  <th>VIP</th>
                  <th>Status</th>
                  <th className="num">Seats</th>
                  <th>Dietary requirements</th>
                  <th>Replied</th>
                </tr>
              </thead>
              <tbody>
                {data.guests.map((g) => (
                  <tr key={g.guest_id}>
                    <td>{g.guest_id}</td>
                    <td style={{ fontWeight: 600 }}>{g.name}</td>
                    <td style={{ wordBreak: "break-all" }}>{g.email}</td>
                    <td>{g.vip ? <span className="tag-vip">VIP</span> : ""}</td>
                    <td>
                      <span className={`status status--${g.status.toLowerCase()}`}>
                        {STATUS_WORD[g.status] ?? g.status}
                      </span>
                    </td>
                    <td className="num">{g.seats}</td>
                    <td>
                      {g.dietary.length === 0 ? (
                        <span className="muted">&mdash;</span>
                      ) : (
                        g.dietary
                          .map((d) =>
                            d.count > 1 ? `${d.requirement} x${d.count}` : d.requirement,
                          )
                          .join(", ")
                      )}
                    </td>
                    <td>
                      {g.replies_count > 0 ? (
                        <span className="status status--attending">Yes</span>
                      ) : (
                        <span className="status status--no_reply">No</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      <p className="small muted" style={{ textAlign: "center" }}>
        <span className="live">
          <span
            className={`live__dot${data.closed ? " live__dot--idle" : ""}`}
            aria-hidden
          />
          {data.closed
            ? "This event is closed."
            : lastChecked
              ? `Inbox checked ${Math.max(0, Math.round((clock - lastChecked) / 1000))}s ago`
              : "Watching the inbox..."}
        </span>
        <br />
        Final headcount is sent to the host only &mdash; the caterer is never
        contacted.
      </p>
    </main>
  );
}

/**
 * What the big number beside a guest means.
 *
 * For somebody seated it is the seats they take. For somebody waitlisted it
 * was previously their seat allocation, which is always zero - a number that
 * sits directly under a note saying "Bringing 1 more (2 seats)" and flatly
 * contradicts it. The useful number there is how many people are waiting.
 */
function seatFigure(guest: RunStatusView["guests"][number]): number | string {
  if (guest.status === "ATTENDING") return guest.seats;
  if (guest.status === "WAITLISTED") return 1 + Math.max(0, guest.plus_ones);
  return "\u2014";
}

function seatWord(guest: RunStatusView["guests"][number]): string {
  if (guest.status === "ATTENDING") {
    return guest.seats === 1 ? "seat" : "seats";
  }
  if (guest.status === "WAITLISTED") return "waiting";
  return "";
}

/** Why the headcount is what it is, in one sentence. */
function comingSentence(data: RunStatusView): string {
  const guests = data.counts.attending;
  const people = data.room.used;
  const extras = people - guests;
  if (guests === 0) return "Nobody has accepted yet.";
  if (extras === 0) {
    return `${guests} guest${guests === 1 ? "" : "s"} coming, nobody bringing anyone.`;
  }
  if (guests === 1) {
    return `1 guest coming, bringing ${extras} other ${extras === 1 ? "person" : "people"}.`;
  }
  return `${guests} guests coming, bringing ${extras} others between them.`;
}

function ConfigWarnings({ data }: { data: RunStatusView }) {
  const problems: string[] = [];
  if (!data.config.email) {
    problems.push(
      "Email is not configured (GMAIL_USER / GMAIL_APP_PASSWORD), so nothing can be sent or read.",
    );
  }
  if (!data.config.gemini) {
    problems.push(
      "GEMINI_API_KEY is not set, so replies are read by the built-in keyword parser instead of the AI.",
    );
  }
  const warnings = [...data.warnings, ...problems];
  if (warnings.length === 0) return null;

  return (
    <div className="alert" role="status">
      <p className="alert__title">
        <AlertTriangle size={18} aria-hidden />
        Worth knowing
      </p>
      <ul className="alert__list">
        {warnings.map((warning, index) => (
          <li key={index}>{warning}</li>
        ))}
      </ul>
    </div>
  );
}

function GuestDetail({ guest }: { guest: RunStatusView["guests"][number] }) {
  return (
    <div className="detail">
      <div className="detail__block">
        <div className="detail__label">Emails sent</div>
        {guest.emails.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            Nothing sent yet.
          </p>
        ) : (
          <ul style={{ margin: 0, paddingLeft: 18 }} className="small">
            {guest.emails.map((email, index) => (
              <li key={index} style={{ marginBottom: 4 }}>
                <strong>{EMAIL_KIND[email.kind] ?? email.kind}</strong>
                {email.kind === "reminder" ? ` ${email.seq} of 2` : ""} &mdash;{" "}
                {email.status === "sent"
                  ? `sent ${istFull(email.sent_at)} IST`
                  : email.status === "suppressed"
                    ? "not sent (guest opted out)"
                    : `${email.status}${email.error ? `: ${email.error}` : ""}`}
                <div className="muted">{email.subject}</div>
              </li>
            ))}
          </ul>
        )}
      </div>

      <div className="detail__block" style={{ marginBottom: 0 }}>
        <div className="detail__label">Replies received</div>
        {guest.replies.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            No reply yet.
          </p>
        ) : (
          guest.replies.map((reply, index) => (
            <div key={index} style={{ marginBottom: 12 }}>
              <div className="small muted" style={{ marginBottom: 4 }}>
                {istFull(reply.received_at)} IST
                {reply.outcome && reply.outcome !== "applied"
                  ? ` · ${reply.outcome.replace(/_/g, " ")}`
                  : ""}
              </div>
              {reply.text && <div className="quote">{reply.text}</div>}
              {reply.parsed ? (
                <div className="small muted" style={{ marginTop: 6 }}>
                  Understood by {reply.parser === "gemini" ? "Gemini" : "the keyword parser"} as:{" "}
                  <code>{JSON.stringify(reply.parsed)}</code>
                </div>
              ) : null}
            </div>
          ))
        )}
      </div>
    </div>
  );
}
