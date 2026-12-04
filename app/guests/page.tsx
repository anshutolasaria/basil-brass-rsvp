import GuestDirectory from "@/components/GuestDirectory";

export const dynamic = "force-dynamic";

export const metadata = {
  title: "Guests - Basil & Brass",
};

export default function GuestsPage() {
  return (
    <main className="page stack">
      <header>
        <p className="eyebrow">Basil &amp; Brass Events</p>
        <h1 style={{ fontSize: 36, lineHeight: 1.1 }}>Guests</h1>
        <p className="muted" style={{ marginTop: 10, maxWidth: "62ch" }}>
          Everyone the agency has invited, gathered across every event. One row
          per person, however many rosters they appear on: how often they are
          asked, how often they come, how many people they bring, and what they
          eat.
        </p>
      </header>

      <GuestDirectory />
    </main>
  );
}
