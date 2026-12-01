import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { adminAuthorised, jsonError, safeRoute } from "@/lib/api";
import { isLateReply } from "@/lib/core/schedule";
import * as repo from "@/lib/db/repo";
import { defaultDeps } from "@/lib/engine/deps";
import { runTick } from "@/lib/engine/tick";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

/**
 * POST /api/test/inbound - inject a reply without going anywhere near Gmail.
 *
 * This exists so the lifecycle can be exercised end to end on the live
 * deployment without needing a human to type an email. It is only reachable
 * when ADMIN_SECRET is set and the caller sends it; otherwise the route
 * reports 404, so it does not advertise its own existence.
 *
 * Body: { run_id, guest_email | guest_id, body, received_at?, tick? }
 */
export async function POST(request: Request) {
  return safeRoute(async () => {
    if (!adminAuthorised(request)) {
      return NextResponse.json({ ok: false, error: "Not found" }, { status: 404 });
    }

    let payload: Record<string, unknown>;
    try {
      payload = (await request.json()) as Record<string, unknown>;
    } catch {
      return jsonError(400, "The request body must be JSON.");
    }

    const runId = String(payload.run_id ?? "").trim();
    const guestEmail = String(payload.guest_email ?? "").trim().toLowerCase();
    const guestId = String(payload.guest_id ?? "").trim();
    const body = String(payload.body ?? "");

    if (!runId) return jsonError(400, "run_id is required.");
    if (!guestEmail && !guestId) {
      return jsonError(400, "guest_email or guest_id is required.");
    }
    if (body.trim() === "") return jsonError(400, "body is required.");

    const run = await repo.getRun(runId);
    if (!run) return jsonError(404, `No event run with id '${runId}'.`);

    const guests = await repo.getGuests(runId);
    const guest = guestEmail
      ? guests.find((g) => g.email_lc === guestEmail)
      : guests.find((g) => g.guest_id === guestId);
    if (!guest) {
      return jsonError(
        404,
        `No guest matching ${guestEmail || guestId} on run ${runId}.`,
      );
    }

    const deps = defaultDeps();
    const receivedAt = payload.received_at
      ? new Date(String(payload.received_at))
      : deps.now();
    if (Number.isNaN(receivedAt.getTime())) {
      return jsonError(400, "received_at is not a valid date.");
    }

    const messageId = `test-${randomUUID()}@basil-brass.local`;

    if (run.status === "CLOSED" || isLateReply(receivedAt, run.window_closes_at)) {
      await repo.recordInbound({
        message_id: messageId,
        run_id: runId,
        guest_id: guest.guest_id,
        from_email: guest.email,
        subject: `[${run.event_id}] Re: injected test reply`,
        received_at: receivedAt,
        raw_text: body,
        parsed: null,
        parser: null,
        outcome: "ignored_late",
      });
      await repo.log(
        runId,
        guest.guest_id,
        "reply_late",
        "Injected reply arrived after the RSVP window closed; logged but not counted.",
      );
      return NextResponse.json({
        ok: true,
        applied: false,
        reason: "The RSVP window has closed, so this reply was logged and ignored.",
        guest_id: guest.guest_id,
      });
    }

    const outcome = await deps.parseReply(body, {
      guestName: guest.name,
      eventName: run.event_name,
    });

    await repo.recordInbound({
      message_id: messageId,
      run_id: runId,
      guest_id: guest.guest_id,
      from_email: guest.email,
      subject: `[${run.event_id}] Re: injected test reply`,
      received_at: receivedAt,
      raw_text: body,
      parsed: outcome.parsed,
      parser: outcome.parser,
      outcome: "applied",
    });

    await repo.applyReply(runId, guest.guest_id, outcome.parsed, receivedAt);
    await repo.log(
      runId,
      guest.guest_id,
      "reply_applied",
      `injected via /api/test/inbound - ${outcome.parser}: attendance=${outcome.parsed.attendance}, plus_ones=${outcome.parsed.plus_ones}`,
    );

    let tickResult = null;
    if (payload.tick === true || payload.tick === "1") {
      tickResult = await runTick(deps, { runId });
    }

    return NextResponse.json({
      ok: true,
      applied: true,
      guest_id: guest.guest_id,
      parser: outcome.parser,
      parser_error: outcome.error ?? null,
      parsed: outcome.parsed,
      tick: tickResult,
    });
  });
}

/** CORS preflight. The allow-headers come from next.config.ts. */
export async function OPTIONS() {
  return new Response(null, { status: 204 });
}
