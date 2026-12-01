import { NextResponse } from "next/server";
import { jsonError, safeRoute } from "@/lib/api";
import { buildRunStatus } from "@/lib/engine/status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * GET /api/events/{run_id}/report - the final headcount as text/plain, byte
 * for byte what was emailed to the host. 409 while the window is still open.
 */
export async function GET(
  _request: Request,
  context: { params: Promise<{ runId: string }> },
) {
  return safeRoute(async () => {
    const { runId } = await context.params;
    const status = await buildRunStatus(runId);
    if (!status) return jsonError(404, `No event run with id '${runId}'.`);

    if (!status.closed || status.report === null) {
      return NextResponse.json(
        {
          ok: false,
          error: "The RSVP window has not closed yet, so there is no final report.",
          status: status.status,
          window_closes_at: status.window_closes_at,
        },
        { status: 409 },
      );
    }

    return new NextResponse(status.report, {
      status: 200,
      headers: {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      },
    });
  });
}
