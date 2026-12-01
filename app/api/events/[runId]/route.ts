import { NextResponse } from "next/server";
import { jsonError, safeRoute } from "@/lib/api";
import { buildRunStatus } from "@/lib/engine/status";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/events/{run_id} - the full live status of one run. */
export async function GET(
  _request: Request,
  context: { params: Promise<{ runId: string }> },
) {
  return safeRoute(async () => {
    const { runId } = await context.params;
    const status = await buildRunStatus(runId);
    if (!status) return jsonError(404, `No event run with id '${runId}'.`);
    return NextResponse.json(status);
  });
}
