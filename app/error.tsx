"use client";

import Link from "next/link";
import { AlertTriangle } from "lucide-react";

/** The React error boundary for the whole app. */
export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="page page--narrow stack">
      <p className="eyebrow">Basil &amp; Brass Events</p>
      <h1 style={{ fontSize: 34 }}>Something went wrong</h1>
      <div className="alert" role="alert">
        <p className="alert__title">
          <AlertTriangle size={18} aria-hidden />
          The page could not be rendered
        </p>
        <p className="small" style={{ margin: 0 }}>
          {error.message || "An unexpected error occurred."}
          {error.digest ? ` (reference ${error.digest})` : ""}
        </p>
      </div>
      <p className="muted small">
        Nothing has been sent to any guest because of this. Try again, or go
        back and upload the list once more.
      </p>
      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
        <button type="button" className="btn" onClick={reset}>
          Try again
        </button>
        <Link className="btn btn--ghost" href="/">
          Back to the upload page
        </Link>
      </div>
    </main>
  );
}
