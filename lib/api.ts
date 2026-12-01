import { NextResponse } from "next/server";
import { DatabaseNotConfiguredError } from "./db/sql";

/**
 * Shared plumbing for the API routes.
 *
 * Nothing in `app/api` is allowed to throw its way out to an unhandled crash
 * page: every route body is wrapped, and every failure becomes JSON with a
 * message a person can act on.
 */

export interface ApiErrorBody {
  ok: false;
  error: string;
  detail?: string;
}

export function jsonError(
  status: number,
  error: string,
  detail?: string,
): NextResponse<ApiErrorBody> {
  return NextResponse.json({ ok: false, error, detail }, { status });
}

/** Wrap a route handler so nothing escapes as an unhandled exception. */
export async function safeRoute<T extends NextResponse<unknown>>(
  handler: () => Promise<T>,
): Promise<T | NextResponse<ApiErrorBody>> {
  try {
    return await handler();
  } catch (error) {
    if (error instanceof DatabaseNotConfiguredError) {
      return jsonError(
        503,
        "The database is not configured yet.",
        error.message,
      );
    }
    const message = error instanceof Error ? error.message : String(error);
    console.error("[api] unhandled error:", error);
    return jsonError(500, "Something went wrong handling this request.", message);
  }
}

/** The public base URL of this deployment, for building dashboard links. */
export function baseUrlFrom(request: Request): string {
  const configured = (process.env.APP_BASE_URL ?? "").trim();
  if (configured) return configured.replace(/\/$/, "");

  const headers = request.headers;
  const forwardedHost = headers.get("x-forwarded-host") ?? headers.get("host");
  const proto =
    headers.get("x-forwarded-proto") ??
    (forwardedHost?.startsWith("localhost") ? "http" : "https");
  if (forwardedHost) return `${proto}://${forwardedHost}`;

  const vercel = process.env.VERCEL_PROJECT_PRODUCTION_URL ?? process.env.VERCEL_URL;
  if (vercel) return `https://${vercel}`;
  return "http://localhost:3000";
}

/** The short commit the running code was built from. */
export function commitSha(): string {
  return (
    process.env.VERCEL_GIT_COMMIT_SHA ??
    process.env.NEXT_PUBLIC_COMMIT_SHA ??
    "local"
  );
}

export function shortSha(sha: string = commitSha()): string {
  return sha === "local" ? "local" : sha.slice(0, 7);
}

/**
 * The admin guard for the testing-only routes. When ADMIN_SECRET is unset the
 * route does not exist at all, which is why callers return 404 rather than 401.
 */
export function adminAuthorised(request: Request): boolean {
  const secret = (process.env.ADMIN_SECRET ?? "").trim();
  if (!secret) return false;
  const header =
    request.headers.get("x-admin-secret") ??
    request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ??
    "";
  return header.trim() === secret;
}
