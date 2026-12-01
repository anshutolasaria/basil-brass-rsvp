import { NextResponse } from "next/server";
import { baseUrlFrom, safeRoute } from "@/lib/api";
import { continueChain } from "@/lib/engine/chain";
import { defaultDeps } from "@/lib/engine/deps";
import { runTick } from "@/lib/engine/tick";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * The heartbeat. An external scheduler calls this every minute; the dashboard
 * and the "Check inbox now" button call it too; and, when neither is around,
 * each tick books its own successor for as long as an event is still open.
 *
 * It needs no secret because it is idempotent and does only what the clock
 * says is due: calling it a hundred times in a row changes nothing that
 * calling it once would not.
 */
async function tick(request: Request) {
  return safeRoute(async () => {
    const url = new URL(request.url);
    const runId = url.searchParams.get("run_id") ?? undefined;
    const chainId = url.searchParams.get("chain");

    const deps = defaultDeps();
    const result = await runTick(deps, { runId });

    // Book the next one while anything is still waiting on the clock. This
    // runs after the work, so a failure here cannot cost us a tick.
    const chain = await continueChain(baseUrlFrom(request), deps.now(), chainId);

    return NextResponse.json(
      { ...result, chain },
      { status: result.ok ? 200 : 500 },
    );
  });
}

export async function GET(request: Request) {
  return tick(request);
}

export async function POST(request: Request) {
  return tick(request);
}

/** CORS preflight. The allow-headers come from next.config.ts. */
export async function OPTIONS() {
  return new Response(null, { status: 204 });
}
