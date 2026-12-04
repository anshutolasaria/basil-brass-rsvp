"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { CalendarDays, Users } from "lucide-react";

/**
 * The two things the agency works with: events, and the people they invite.
 * Everything else lives inside one of those.
 */
const LINKS = [
  { href: "/", label: "Events", icon: CalendarDays },
  { href: "/guests", label: "Guests", icon: Users },
];

export default function SiteNav() {
  const pathname = usePathname() ?? "/";

  return (
    <header className="sitenav">
      <div className="sitenav__inner">
        <Link href="/" className="sitenav__brand">
          <span className="sitenav__mark" aria-hidden />
          <span>
            <span className="sitenav__name">Basil &amp; Brass</span>
            <span className="sitenav__sub">RSVP &amp; Headcount Agent</span>
          </span>
        </Link>

        <nav className="sitenav__links" aria-label="Sections">
          {LINKS.map(({ href, label, icon: Icon }) => {
            const active =
              href === "/" ? pathname === "/" : pathname.startsWith(href);
            return (
              <Link
                key={href}
                href={href}
                className={`sitenav__link${active ? " sitenav__link--active" : ""}`}
                aria-current={active ? "page" : undefined}
              >
                <Icon size={16} aria-hidden />
                {label}
              </Link>
            );
          })}
        </nav>
      </div>
    </header>
  );
}
