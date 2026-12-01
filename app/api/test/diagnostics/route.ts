import { NextResponse } from "next/server";
import { adminAuthorised, safeRoute } from "@/lib/api";
import { geminiModel, isGeminiConfigured, parseReply } from "@/lib/ai/gemini";
import { describeInboxError, gmailInbox, isInboxConfigured } from "@/lib/mail/inbox";
import { isMailConfigured, verifyMailer } from "@/lib/mail/sender";
import { databaseUrl } from "@/lib/db/sql";
import { listRuns } from "@/lib/db/repo";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * GET /api/test/diagnostics - does each outside service actually answer?
 *
 * `/api/health` only reports whether the variables are *set*. This proves the
 * credentials work: it signs in to SMTP without sending anything, opens IMAP
 * read-only and counts recent messages without reading them, asks Gemini to
 * parse one fixed sentence, and touches the database.
 *
 * Guarded by ADMIN_SECRET, and it returns no credential or message content -
 * only whether each one worked and, when it did not, the error a person needs
 * in order to fix it.
 */
/** Ask the API which models this key may use, newest-looking first. */
async function listModels(): Promise<string[]> {
  const key = (process.env.GEMINI_API_KEY ?? '').trim();
  const response = await fetch(
    'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200',
    { headers: { 'x-goog-api-key': key } },
  );
  if (!response.ok) {
    throw new Error('models list failed: HTTP ' + response.status);
  }
  const body = (await response.json()) as {
    models?: Array<{ name?: string; supportedGenerationMethods?: string[] }>;
  };
  return (body.models ?? [])
    .filter((m) =>
      (m.supportedGenerationMethods ?? []).includes('generateContent'),
    )
    .map((m) => (m.name ?? '').replace(/^models\//, ''))
    .filter(Boolean);
}

/**
 * Try a one-line generation against each named model and report what came
 * back. Used to choose the fallback chain from evidence rather than guesswork.
 */
async function probeModels(names: string[]): Promise<Record<string, string>> {
  const key = (process.env.GEMINI_API_KEY ?? "").trim();
  const results: Record<string, string> = {};

  await Promise.all(
    names.map(async (model) => {
      try {
        const response = await fetch(
          `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`,
          {
            method: "POST",
            headers: {
              "x-goog-api-key": key,
              "content-type": "application/json",
            },
            body: JSON.stringify({
              contents: [{ parts: [{ text: "Reply with the single word: ok" }] }],
              generationConfig: { maxOutputTokens: 16, temperature: 0 },
            }),
            signal: AbortSignal.timeout(15_000),
          },
        );
        if (!response.ok) {
          const text = await response.text();
          results[model] = `HTTP ${response.status}: ${text.slice(0, 110)}`;
          return;
        }
        results[model] = "ok";
      } catch (error) {
        results[model] =
          error instanceof Error ? error.message.slice(0, 110) : String(error);
      }
    }),
  );

  return results;
}

const PROBE_CANDIDATES = [
  "gemini-3.8-flash",
  "gemini-3.7-flash",
  "gemini-3.6-flash",
  "gemini-3.5-flash",
  "gemini-3.5-flash-lite",
  "gemini-3.1-flash-lite",
  "gemini-3-flash-preview",
  "gemini-flash-latest",
  "gemini-flash-lite-latest",
  "gemini-2.5-flash",
];

export async function GET(request: Request) {
  return safeRoute(async () => {
    const url = new URL(request.url);

    if (url.searchParams.has("probe")) {
      if (!adminAuthorised(request)) {
        return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
      }
      return NextResponse.json({
        ok: true,
        probe: await probeModels(PROBE_CANDIDATES),
      });
    }
    if (!adminAuthorised(request)) {
      return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
    }

    const checks: Record<string, unknown> = {};

    // --- database ---
    try {
      const runs = await listRuns(1);
      checks.database = {
        ok: true,
        configured: databaseUrl() !== null,
        runs_visible: runs.length,
      };
    } catch (error) {
      checks.database = {
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }

    // --- SMTP: sign in, send nothing ---
    if (!isMailConfigured()) {
      checks.smtp = { ok: false, error: "GMAIL_USER / GMAIL_APP_PASSWORD are not set." };
    } else {
      const result = await verifyMailer();
      checks.smtp = result.ok ? { ok: true } : { ok: false, error: result.error };
    }

    // --- IMAP: connect read-only, count only ---
    if (!isInboxConfigured()) {
      checks.imap = { ok: false, error: "GMAIL_USER / GMAIL_APP_PASSWORD are not set." };
    } else {
      try {
        const since = new Date(Date.now() - 60 * 60_000);
        const messages = await gmailInbox.fetchSince(since, 5);
        checks.imap = { ok: true, messages_in_last_hour: messages.length };
      } catch (error) {
        checks.imap = { ok: false, error: describeInboxError(error) };
      }
    }

    // --- Gemini: parse one fixed sentence ---
    if (!isGeminiConfigured()) {
      checks.gemini = { ok: false, error: "GEMINI_API_KEY is not set." };
    } else {
      const outcome = await parseReply(
        "Yes, I'll be there with my wife. We are both vegetarian.",
      );
      checks.gemini = {
        ok: outcome.parser === "gemini",
        model: geminiModel(),
        parser_used: outcome.parser,
        parsed: outcome.parsed,
        error: outcome.error ?? null,
      };

      // When the model is the problem, say which ones this key can reach.
      if (outcome.parser !== "gemini" || url.searchParams.has("models")) {
        try {
          checks.gemini_models = await listModels();
        } catch (error) {
          checks.gemini_models = {
            error: error instanceof Error ? error.message : String(error),
          };
        }
      }
    }

    const allOk = Object.values(checks).every(
      (c) => (c as { ok?: boolean }).ok === true,
    );

    return NextResponse.json(
      { ok: allOk, checks, time: new Date().toISOString() },
      { status: allOk ? 200 : 503 },
    );
  });
}
