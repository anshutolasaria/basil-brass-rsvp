import { NextResponse } from "next/server";
import { jsonError, safeRoute } from "@/lib/api";
import {
  buildReportWorkbook,
  reportFileName,
} from "@/lib/core/report-workbook";
import type { GuestState } from "@/lib/core/types";
import * as repo from "@/lib/db/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET /api/events/{run_id}/report.xlsx - the headcount as a spreadsheet.
 *
 * Available while the event is still open as well as after it closes: a host
 * watching the numbers build up has as much use for the list as one reading
 * the final version, and the sheet says which it is.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ runId: string }> },
) {
  return safeRoute(async () => {
    const { runId } = await context.params;

    const run = await repo.getRun(runId);
    if (!run) return jsonError(404, `No event run with id '${runId}'.`);

    const guests = await repo.getGuests(runId);
    const event = {
      event_id: run.event_id,
      event_name: run.event_name,
      venue_capacity: run.venue_capacity,
      host_email: run.host_email,
      invites_started_at: run.invites_started_at,
      window_closes_at: run.window_closes_at,
      closed_at: run.closed_at,
      status: run.status === "CLOSED" ? "Closed" : "Still collecting replies",
    };

    const { buffer } = await buildReportWorkbook(event, guests as GuestState[]);

    return new NextResponse(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "content-type":
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "content-disposition": `attachment; filename="${reportFileName(event)}"`,
        "content-length": String(buffer.length),
        "cache-control": "no-store",
      },
    });
  });
}

/** CORS preflight. The allow-headers come from next.config.ts. */
export async function OPTIONS() {
  return new Response(null, { status: 204 });
}
