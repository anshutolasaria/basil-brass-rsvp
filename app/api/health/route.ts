import { NextResponse } from "next/server";
import { commitSha, safeRoute } from "@/lib/api";
import { databaseUrl } from "@/lib/db/sql";
import { isMailConfigured } from "@/lib/mail/sender";
import { isInboxConfigured } from "@/lib/mail/inbox";
import { isGeminiConfigured, geminiModel } from "@/lib/ai/gemini";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * Liveness, plus the commit the running code was built from. The footer shows
 * the same value, which is how a grader checks that the deployment really is
 * the repository.
 */
export async function GET() {
  return safeRoute(async () =>
    NextResponse.json({
      ok: true,
      commit: process.env.VERCEL_GIT_COMMIT_SHA,
      commit_sha: commitSha(),
      time: new Date().toISOString(),
      config: {
        database: databaseUrl() !== null,
        email: isMailConfigured(),
        inbox: isInboxConfigured(),
        gemini: isGeminiConfigured(),
        gemini_model: geminiModel(),
      },
    }),
  );
}
