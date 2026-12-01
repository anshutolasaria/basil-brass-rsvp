import Link from "next/link";

export default function NotFound() {
  return (
    <main className="page page--narrow stack">
      <p className="eyebrow">Basil &amp; Brass Events</p>
      <h1 style={{ fontSize: 34 }}>That page isn&apos;t here</h1>
      <p className="muted">
        The link may be out of date, or the event run may have been removed.
      </p>
      <p>
        <Link className="btn" href="/">
          Back to the upload page
        </Link>
      </p>
    </main>
  );
}
