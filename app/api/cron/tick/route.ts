import { NextResponse } from "next/server";
import { safeRoute } from "@/lib/api";
import { defaultDeps } from "@/lib/engine/deps";
import { runTick } from "@/lib/engine/tick";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The heartbeat. An external scheduler calls this every minute; the dashboard
 * and the "Check inbox now" button call it too.
 *
 * It needs no secret because it is idempotent and does only what the clock
 * says is due: calling it a hundred times in a row changes nothing that
 * calling it once would not.
 */
async function tick(request: Request) {
  return safeRoute(async () => {
    const url = new URL(request.url);
    const runId = url.searchParams.get("run_id") ?? undefined;
    const result = await runTick(defaultDeps(), { runId });
    return NextResponse.json(result, { status: result.ok ? 200 : 500 });
  });
}

export async function GET(request: Request) {
  return tick(request);
}

export async function POST(request: Request) {
  return tick(request);
}
