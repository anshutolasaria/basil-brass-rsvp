"use client";

/**
 * The last line of defence: this replaces the root layout itself, so it cannot
 * rely on any of the app's styles being loaded.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  return (
    <html lang="en">
      <body
        style={{
          background: "#f7f3ea",
          color: "#1f2a22",
          fontFamily: "system-ui, sans-serif",
          padding: "48px 16px",
          margin: 0,
        }}
      >
        <main style={{ maxWidth: 640, margin: "0 auto" }}>
          <h1 style={{ fontSize: 28, marginBottom: 12 }}>
            Basil &amp; Brass could not start
          </h1>
          <p style={{ color: "#4a5548" }}>
            {error.message || "An unexpected error occurred."}
          </p>
          <button
            type="button"
            onClick={reset}
            style={{
              minHeight: 44,
              padding: "0 18px",
              background: "#2f5d3a",
              color: "#fff",
              border: 0,
              borderRadius: 8,
              fontSize: 15,
              cursor: "pointer",
            }}
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
