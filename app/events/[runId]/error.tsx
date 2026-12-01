"use client";

import Link from "next/link";
import { AlertTriangle } from "lucide-react";

export default function EventError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <main className="page page--narrow stack">
      <div className="alert" role="alert">
        <p className="alert__title">
          <AlertTriangle size={18} aria-hidden />
          This event could not be shown
        </p>
        <p className="small" style={{ margin: 0 }}>
          {error.message || "Something went wrong loading the dashboard."}
        </p>
      </div>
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
