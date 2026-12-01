import Link from "next/link";
import { ChevronRight } from "lucide-react";
import UploadCard from "@/components/UploadCard";
import { listRuns, type RunRecord } from "@/lib/db/repo";
import { istDateTime } from "@/lib/time";

export const dynamic = "force-dynamic";

/**
 * The home page must render even with no database, an empty database or a
 * third-party service down, so the recent-events list is best-effort and a
 * failure to load it is shown as a line of text, never as a crash.
 */
async function loadRuns(): Promise<{ runs: RunRecord[]; error: string | null }> {
  try {
    return { runs: await listRuns(8), error: null };
  } catch (error) {
    return {
      runs: [],
      error:
        error instanceof Error
          ? error.message
          : "The event list could not be loaded.",
    };
  }
}

const STATUS_WORDS: Record<string, string> = {
  SENDING_INVITES: "Sending invites",
  OPEN: "Collecting RSVPs",
  CLOSING: "Closing",
  CLOSED: "Closed",
};

export default async function HomePage() {
  const { runs, error } = await loadRuns();

  return (
    <main className="page page--narrow stack">
      <header>
        <p className="eyebrow">Basil &amp; Brass Events</p>
        <h1 style={{ fontSize: 40, lineHeight: 1.1 }}>RSVP &amp; Headcount Agent</h1>
        <p className="muted" style={{ marginTop: 10, maxWidth: "58ch" }}>
          Upload one guest list. The agent emails every guest, reads their
          replies in their own words, chases the quiet ones, keeps the room
          within capacity and sends the host a final headcount when the window
          closes. Nobody has to chase anyone.
        </p>
      </header>

      <UploadCard />

      <section className="card">
        <h2 className="card__title serif">Recent events</h2>
        <p className="card__sub">
          Every upload creates its own run, so the same event ID can be used
          again without disturbing an earlier one.
        </p>

        {error && (
          <p className="small muted" style={{ margin: 0 }}>
            The event list is unavailable right now ({error}). Uploading still
            works once the database is connected.
          </p>
        )}

        {!error && runs.length === 0 && (
          <p className="small muted" style={{ margin: 0 }}>
            No events yet. Upload a guest list above to start one.
          </p>
        )}

        {runs.length > 0 && (
          <ul className="recent">
            {runs.map((run) => (
              <li key={run.run_id}>
                <Link href={`/events/${run.run_id}`}>
                  <span>
                    <span style={{ fontWeight: 600 }}>{run.event_name}</span>
                    <span className="ledger__note">
                      {run.event_id} &middot; venue for {run.venue_capacity}{" "}
                      &middot; {STATUS_WORDS[run.status] ?? run.status} &middot;{" "}
                      {istDateTime(run.created_at)} IST
                    </span>
                  </span>
                  <ChevronRight size={18} aria-hidden className="muted" />
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </main>
  );
}
