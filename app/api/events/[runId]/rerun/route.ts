import { NextResponse } from "next/server";
import { baseUrlFrom, jsonError, safeRoute } from "@/lib/api";
import type { EventRow, GuestRow } from "@/lib/core/types";
import * as repo from "@/lib/db/repo";
import { continueChain } from "@/lib/engine/chain";
import { defaultDeps } from "@/lib/engine/deps";
import { startRun } from "@/lib/engine/upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/events/{run_id}/rerun - run the same event again.
 *
 * The roster is already in the database, so a host whose window has closed
 * should not have to find the spreadsheet again to start another round. This
 * creates a fresh run from the stored guests and settings, with its own
 * run_id and its own clock, and leaves the old one untouched - exactly as a
 * second upload of the same file would.
 *
 * It sends real invitations to everybody on the list, so the dashboard asks
 * for a confirmation before calling it.
 */
export async function POST(
  request: Request,
  context: { params: Promise<{ runId: string }> },
) {
  return safeRoute(async () => {
    const { runId } = await context.params;

    const previous = await repo.getRun(runId);
    if (!previous) return jsonError(404, `No event run with id '${runId}'.`);

    const guests = await repo.getGuests(runId);
    if (guests.length === 0) {
      return jsonError(409, "That run has no guests to invite.");
    }

    const event: EventRow = {
      event_id: previous.event_id,
      event_name: previous.event_name,
      venue_capacity: previous.venue_capacity,
      host_email: previous.host_email,
      reminder_gap_minutes: previous.reminder_gap_minutes,
      rsvp_window_minutes: previous.rsvp_window_minutes,
    };

    // The roster as it was uploaded, with every reply and reminder forgotten.
    const roster: GuestRow[] = guests.map((g) => ({
      guest_id: g.guest_id,
      name: g.name,
      email: g.email,
      email_lc: g.email_lc,
      vip: g.vip,
      roster_order: g.roster_order,
      sheet_row: g.sheet_row,
    }));

    const deps = defaultDeps();
    const baseUrl = baseUrlFrom(request);
    const result = await startRun(
      deps,
      event,
      roster,
      [`Started again from the run of ${previous.created_at.toISOString()}.`],
      previous.file_name ?? "re-run",
      baseUrl,
    );

    await repo.log(
      result.run_id,
      null,
      "created",
      `Started again from run ${runId}.`,
    );

    const chain = await continueChain(baseUrl, deps.now());
    return NextResponse.json({ ...result, chain, from_run_id: runId }, { status: 201 });
  });
}

/** CORS preflight. The allow-headers come from next.config.ts. */
export async function OPTIONS() {
  return new Response(null, { status: 204 });
}
