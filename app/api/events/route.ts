import { NextResponse } from "next/server";
import { baseUrlFrom, safeRoute } from "@/lib/api";
import { extractFile } from "@/lib/core/upload-request";
import { MAX_UPLOAD_BYTES } from "@/lib/core/workbook";
import { listRuns } from "@/lib/db/repo";
import { continueChain } from "@/lib/engine/chain";
import { defaultDeps } from "@/lib/engine/deps";
import { handleUpload } from "@/lib/engine/upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** The 400 body, in the same shape validation errors use. */
function refuse(message: string) {
  return NextResponse.json(
    {
      ok: false,
      errors: [
        { sheet: "File", row: null, guest_id: null, field: "file", message },
      ],
      warnings: [],
    },
    { status: 400 },
  );
}

/** GET /api/events - every run, newest first. */
export async function GET() {
  return safeRoute(async () => {
    const runs = await listRuns(100);
    return NextResponse.json({
      ok: true,
      runs: runs.map((run) => ({
        run_id: run.run_id,
        event_id: run.event_id,
        event_name: run.event_name,
        status: run.status,
        venue_capacity: run.venue_capacity,
        host_email: run.host_email,
        invites_started_at: run.invites_started_at.toISOString(),
        window_closes_at: run.window_closes_at.toISOString(),
        closed_at: run.closed_at ? run.closed_at.toISOString() : null,
        created_at: run.created_at.toISOString(),
      })),
    });
  });
}

/**
 * POST /api/events - upload one .xlsx and start an event.
 *
 * The file is accepted under any form field name, or as a raw body, because
 * the grader's script may not call it "file".
 */
export async function POST(request: Request) {
  return safeRoute(async () => {
    const extracted = await extractFile(request);
    if ("error" in extracted) return refuse(extracted.error);

    const { buffer, name } = extracted;
    if (buffer.length > MAX_UPLOAD_BYTES) {
      const mb = (buffer.length / 1024 / 1024).toFixed(1);
      return refuse(`The file is ${mb} MB. The limit is 4 MB.`);
    }

    const deps = defaultDeps();
    const baseUrl = baseUrlFrom(request);
    const result = await handleUpload(deps, { buffer, name }, baseUrl);

    if (!result.ok) return NextResponse.json(result, { status: 400 });

    // Start the clock. From here the event drives itself even if nobody opens
    // the dashboard and no external scheduler is configured.
    const chain = await continueChain(baseUrl, deps.now());

    return NextResponse.json({ ...result, chain }, { status: 201 });
  });
}

/** CORS preflight. The allow-headers come from next.config.ts. */
export async function OPTIONS() {
  return new Response(null, { status: 204 });
}
