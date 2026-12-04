"use client";

import { useEffect, useMemo, useState } from "react";
import { AlertTriangle, Loader2, Search } from "lucide-react";
import type { DirectoryView } from "@/lib/engine/directory";

type Filter = "all" | "attended" | "never" | "vip" | "dietary";

const FILTERS: Array<{ key: Filter; label: string }> = [
  { key: "all", label: "Everyone" },
  { key: "attended", label: "Have attended" },
  { key: "never", label: "Never replied" },
  { key: "vip", label: "VIPs" },
  { key: "dietary", label: "With dietary needs" },
];

export default function GuestDirectory() {
  const [data, setData] = useState<DirectoryView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const response = await fetch("/api/guests", { cache: "no-store" });
        const payload = (await response.json()) as DirectoryView | { error?: string };
        if (cancelled) return;
        if (!response.ok || !("ok" in payload)) {
          setError(
            ("error" in payload && payload.error) ||
              `Could not load the guest list (HTTP ${response.status}).`,
          );
          return;
        }
        setError(null);
        setData(payload);
      } catch (e) {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : "Could not load the guest list.");
        }
      }
    };
    const timer = setTimeout(() => void load(), 0);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, []);

  const shown = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data.guests.filter((g) => {
      if (q && !`${g.name} ${g.email}`.toLowerCase().includes(q)) return false;
      switch (filter) {
        case "attended":
          return g.events_attended > 0;
        case "never":
          return !g.has_ever_replied;
        case "vip":
          return g.vip;
        case "dietary":
          return g.dietary.length > 0;
        default:
          return true;
      }
    });
  }, [data, query, filter]);

  if (error && !data) {
    return (
      <div className="alert" role="alert">
        <p className="alert__title">
          <AlertTriangle size={18} aria-hidden />
          The guest list could not be loaded
        </p>
        <p className="small" style={{ margin: 0 }}>
          {error} Once an event has been uploaded, everyone on it appears here.
        </p>
      </div>
    );
  }

  if (!data) {
    return (
      <p className="muted" style={{ display: "flex", gap: 10, alignItems: "center" }}>
        <Loader2 size={18} className="spin" aria-hidden />
        Gathering everyone...
      </p>
    );
  }

  if (data.guests.length === 0) {
    return (
      <div className="card">
        <h2 className="card__title serif">Nobody yet</h2>
        <p className="card__sub" style={{ marginBottom: 0 }}>
          Upload a guest list and everyone on it will appear here, with how
          often they come and what they eat.
        </p>
      </div>
    );
  }

  return (
    <>
      <div className="stat-row">
        <Stat n={data.totals.people} label="People" />
        <Stat n={data.totals.events} label="Events run" />
        <Stat n={data.totals.vips} label="VIPs" />
        <Stat n={data.totals.ever_replied} label="Have replied" />
        <Stat n={data.totals.never_replied} label="Never replied" />
        <Stat n={data.totals.opted_out} label="Opted out" />
      </div>

      {data.dietary.length > 0 && (
        <section className="card">
          <h2 className="card__title serif">Dietary requirements on file</h2>
          <p className="card__sub">
            Across everyone invited, not one event. Each person counted once.
          </p>
          <div className="pill-row">
            {data.dietary.map((d) => (
              <span className="pill" key={d.requirement}>
                {d.requirement} &middot; {d.count}
              </span>
            ))}
          </div>
        </section>
      )}

      <section className="card">
        <div className="header-row" style={{ marginBottom: 16, alignItems: "center" }}>
          <div>
            <h2 className="card__title serif">Everyone</h2>
            <p className="card__sub" style={{ marginBottom: 0 }}>
              {shown.length === data.guests.length
                ? `${data.guests.length} people, most frequent attenders first.`
                : `${shown.length} of ${data.guests.length} people.`}
            </p>
          </div>
          <label className="searchbox">
            <Search size={16} aria-hidden />
            <input
              id="guest-search"
              type="search"
              placeholder="Search name or email"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
            />
          </label>
        </div>

        <div className="tabs" style={{ marginBottom: 16 }}>
          {FILTERS.map((f) => (
            <button
              key={f.key}
              type="button"
              className={`tab${filter === f.key ? " tab--active" : ""}`}
              onClick={() => setFilter(f.key)}
            >
              {f.label}
            </button>
          ))}
        </div>

        {shown.length === 0 ? (
          <p className="small muted" style={{ margin: 0 }}>
            Nobody matches that.
          </p>
        ) : (
          <div className="tablewrap">
            <table className="grid">
              <thead>
                <tr>
                  <th>Guest</th>
                  <th>Email</th>
                  <th className="num">Invited</th>
                  <th className="num">Attended</th>
                  <th className="num">People brought</th>
                  <th>Replies</th>
                  <th>Dietary</th>
                  <th>Last event</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((g) => (
                  <tr key={g.email}>
                    <td>
                      <span style={{ fontWeight: 600 }}>{g.name}</span>
                      {g.vip && <span className="tag-vip" style={{ marginLeft: 8 }}>VIP</span>}
                      {g.opted_out && (
                        <div className="ledger__note">Asked not to be emailed</div>
                      )}
                      {g.bounced && <div className="ledger__note">Address bounced</div>}
                    </td>
                    <td style={{ wordBreak: "break-all" }}>{g.email}</td>
                    <td className="num">{g.events_invited}</td>
                    <td className="num">
                      <strong>{g.events_attended}</strong>
                    </td>
                    <td className="num">{g.people_brought}</td>
                    <td>
                      {g.has_ever_replied ? (
                        <span className="status status--attending">
                          Yes &middot; {g.replies_sent}
                        </span>
                      ) : (
                        <span className="status status--no_reply">Never</span>
                      )}
                    </td>
                    <td>
                      {g.dietary.length === 0 ? (
                        <span className="muted">&mdash;</span>
                      ) : (
                        g.dietary
                          .map((d) => (d.count > 1 ? `${d.requirement} x${d.count}` : d.requirement))
                          .join(", ")
                      )}
                    </td>
                    <td>
                      <span>{g.last_event_name}</span>
                      <div className="ledger__note">{g.last_status}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </>
  );
}

function Stat({ n, label }: { n: number; label: string }) {
  return (
    <div className="stat">
      <div className="stat__n">{n}</div>
      <div className="stat__label">{label}</div>
    </div>
  );
}
