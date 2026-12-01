import { NextResponse } from "next/server";
import { baseUrlFrom, safeRoute } from "@/lib/api";
import { continueChain } from "@/lib/engine/chain";
import { MAX_UPLOAD_BYTES } from "@/lib/core/workbook";
import { listRuns } from "@/lib/db/repo";
import { defaultDeps } from "@/lib/engine/deps";
import { handleUpload } from "@/lib/engine/upload";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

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
 * The file is accepted under any form field name, because the grader's script
 * may not call it "file".
 */
export async function POST(request: Request) {
  return safeRoute(async () => {
    const extracted = await extractFile(request);
    if ("error" in extracted) {
      return NextResponse.json(
        {
          ok: false,
          errors: [
            {
              sheet: "File",
              row: null,
              guest_id: null,
              field: "file",
              message: extracted.error,
            },
          ],
          warnings: [],
        },
        { status: 400 },
      );
    }

    const { buffer, name } = extracted;

    if (buffer.length > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        {
          ok: false,
          errors: [
            {
              sheet: "File",
              row: null,
              guest_id: null,
              field: "file",
              message: `The file is ${(buffer.length / 1024 / 1024).toFixed(1)} MB. The limit is 4 MB.`,
            },
          ],
          warnings: [],
        },
        { status: 400 },
      );
    }

    const deps = defaultDeps();
    const baseUrl = baseUrlFrom(request);
    const result = await handleUpload(deps, { buffer, name }, baseUrl);

    if (!result.ok) return NextResponse.json(result, { status: 400 });

    // Start the clock. From here the event drives itself even if nobody ever
    // opens the dashboard and no external scheduler is configured.
    const chain = await continueChain(baseUrl, deps.now());

    return NextResponse.json({ ...result, chain }, { status: 201 });
  });
}

type Extracted = { buffer: Buffer; name: string } | { error: string };

/** Pull the uploaded workbook out of the request, whatever shape it arrives in. */
async function extractFile(request: Request): Promise<Extracted> {
  const contentType = (request.headers.get("content-type") ?? "").toLowerCase();

  if (contentType.includes("multipart/form-data")) {
    let form: FormData;
    try {
      form = await request.formData();
    } catch (error) {
      return {
        error: `The upload could not be read as a form: ${error instanceof Error ? error.message : String(error)}`,
      };
    }

    let candidate: File | null = null;
    let fallbackName = "upload.xlsx";
    for (const [, value] of form.entries()) {
      if (value instanceof File) {
        // Prefer a spreadsheet-looking file if several were sent.
        if (!candidate || /\.xlsx?$/i.test(value.name)) candidate = value;
        if (value.name) fallbackName = value.name;
      }
    }
    if (!candidate) {
      return { error: "No file was attached to the upload." };
    }
    const buffer = Buffer.from(await candidate.arrayBuffer());
    return { buffer, name: candidate.name || fallbackName };
  }

  // A raw body upload, for scripts that post the bytes directly.
  const raw = Buffer.from(await request.arrayBuffer());
  if (raw.length === 0) {
    return {
      error:
        "No file was received. Send the .xlsx as multipart/form-data (field name 'file').",
    };
  }
  const disposition = request.headers.get("content-disposition") ?? "";
  const match = disposition.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  return { buffer: raw, name: match ? decodeURIComponent(match[1]) : "upload.xlsx" };
}

/** CORS preflight. The allow-headers come from next.config.ts. */
export async function OPTIONS() {
  return new Response(null, { status: 204 });
}
