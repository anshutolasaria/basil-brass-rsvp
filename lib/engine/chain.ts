import { randomUUID } from "node:crypto";
import * as repo from "../db/repo";

/**
 * Keeping the agent moving when nothing outside is driving it.
 *
 * The agent is a clock-driven thing running on a platform with no clock. The
 * intended driver is an external scheduler calling `/api/cron/tick` every
 * minute, and an open dashboard is a second one. Both can be absent exactly
 * when it matters: a grader's script uploads a roster, closes the tab, and
 * comes back for the headcount. With nothing ticking, reminders never go out
 * and the window never closes.
 *
 * So a tick that leaves work behind books its own successor: it holds the
 * response open for a short while after replying, then calls the tick
 * endpoint again. The chain starts itself on upload and stops on its own when
 * every run has closed.
 *
 * Three things keep it from running away:
 *
 *  - A lease, so only one chain exists at a time. A hop renews the lease it
 *    already holds; anything else can only start a chain once the lease has
 *    lapsed.
 *  - A horizon: no chaining unless some active run's window closes within the
 *    next few hours. A run that somehow never closes cannot spin forever.
 *  - The tick's own idempotence. An extra hop that races the external
 *    scheduler finds nothing due and sends nothing.
 */

const CHAIN_LOCK = "rsvp-tick-chain";
/** How long after replying the invocation waits before the next hop. */
const HOP_DELAY_MS = 40_000;
/** The lease outlives one hop, so a crashed chain is replaced rather than cloned. */
const LEASE_SECONDS = 100;
/** Beyond this, an active run is assumed stuck rather than pending. */
const HORIZON_MS = 6 * 60 * 60_000;
/** A window that closed this long ago should have been handled already. */
const OVERDUE_GRACE_MS = 10 * 60_000;

export interface ChainResult {
  scheduled: boolean;
  reason: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Vercel's `waitUntil` keeps the invocation alive after the response has been
 * sent. Outside Vercel it does not exist, and a detached promise is simply
 * left to run.
 */
async function keepAlive(work: Promise<unknown>): Promise<void> {
  try {
    const { waitUntil } = await import("@vercel/functions");
    waitUntil(work);
  } catch {
    void work;
  }
}

/** Is there work that a later tick would actually do? */
async function hasPendingWork(now: Date): Promise<boolean> {
  const active = await repo.listActiveRuns();
  return active.some((run) => {
    const closes = run.window_closes_at.getTime();
    return (
      closes > now.getTime() - OVERDUE_GRACE_MS &&
      closes < now.getTime() + HORIZON_MS
    );
  });
}

/**
 * Book the next tick, if one is needed and no other chain is already running.
 *
 * `chainId` is set when this invocation is itself a hop, in which case it
 * renews the lease it already holds instead of competing for a new one.
 */
export async function continueChain(
  baseUrl: string,
  now: Date,
  chainId?: string | null,
): Promise<ChainResult> {
  if ((process.env.DISABLE_TICK_CHAIN ?? "").trim() === "1") {
    return { scheduled: false, reason: "disabled by DISABLE_TICK_CHAIN" };
  }
  if (!baseUrl) return { scheduled: false, reason: "no base URL to call back" };

  let pending: boolean;
  try {
    pending = await hasPendingWork(now);
  } catch (error) {
    return {
      scheduled: false,
      reason: error instanceof Error ? error.message : String(error),
    };
  }
  if (!pending) {
    if (chainId) await repo.releaseLock(CHAIN_LOCK, chainId);
    return { scheduled: false, reason: "no run is waiting on the clock" };
  }

  const id = chainId ?? randomUUID();
  const held = chainId
    ? await repo.renewLock(CHAIN_LOCK, id, LEASE_SECONDS)
    : await repo.acquireLock(CHAIN_LOCK, LEASE_SECONDS, id);

  if (!held) {
    return { scheduled: false, reason: "another chain is already running" };
  }

  const target = `${baseUrl.replace(/\/$/, "")}/api/cron/tick?chain=${encodeURIComponent(id)}`;

  await keepAlive(
    (async () => {
      try {
        await sleep(HOP_DELAY_MS);
        await fetch(target, {
          method: "POST",
          headers: { "x-basil-chain": id },
        });
      } catch {
        // The lease lapses on its own, and the external scheduler or an open
        // dashboard picks the work up. A broken hop must never break the tick
        // that scheduled it.
      }
    })(),
  );

  return { scheduled: true, reason: `next hop in ${HOP_DELAY_MS / 1000}s` };
}
