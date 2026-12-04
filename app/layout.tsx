import type { Metadata } from "next";
import { Fraunces, Inter } from "next/font/google";
import "./globals.css";
import SiteNav from "@/components/SiteNav";
import { shortSha } from "@/lib/api";

const fraunces = Fraunces({
  subsets: ["latin"],
  weight: ["400", "600", "700"],
  variable: "--font-fraunces",
  display: "swap",
});

const inter = Inter({
  subsets: ["latin"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Basil & Brass - RSVP & Headcount Agent",
  description:
    "Upload one guest list. The agent invites everyone, reads their replies, chases the quiet ones, keeps the room within capacity and emails the host a final headcount.",
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html lang="en" className={`${fraunces.variable} ${inter.variable}`}>
      <body>
        <SiteNav />
        {children}
        <footer className="footer">
          Basil &amp; Brass Events &middot; Build <code>{shortSha()}</code>
        </footer>
      </body>
    </html>
  );
}
