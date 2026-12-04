import { NextResponse } from "next/server";
import { safeRoute } from "@/lib/api";
import { buildDirectory } from "@/lib/engine/directory";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/guests - everyone ever invited, gathered across every event. */
export async function GET() {
  return safeRoute(async () => NextResponse.json(await buildDirectory()));
}

/** CORS preflight. The allow-headers come from next.config.ts. */
export async function OPTIONS() {
  return new Response(null, { status: 204 });
}
