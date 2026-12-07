import type { Metadata, Viewport } from "next";
import "@fontsource-variable/newsreader";
import "@fontsource-variable/ibm-plex-sans";
import "./globals.css";
import { AgentationOverlay } from "../components/AgentationOverlay";
import { publicAsset } from "@/lib/public-asset";

export const viewport: Viewport = {
  themeColor: "#0a0a09",
  colorScheme: "dark",
};

export const metadata: Metadata = {
  metadataBase: new URL("https://mythiipanda.github.io"),
  title: "dime — The AI agent for NBA front offices",
  description:
    "Open-source NBA front-office analyst agent backed by a local DuckDB warehouse, 2026-27 CBA trade engine, six-year cap sheets, and cited SQL artifacts.",
  openGraph: {
    title: "dime — The AI agent for NBA front offices",
    description:
      "Open-source NBA front-office analyst agent backed by a local DuckDB warehouse, 2026-27 CBA trade engine, six-year cap sheets, and cited SQL artifacts.",
    type: "website",
    images: [{ url: publicAsset("/og.png"), width: 1200, height: 630, alt: "Dime NBA front-office agent workspace" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "dime — The AI agent for NBA front offices",
    description:
      "Open-source NBA front-office analyst agent backed by a local DuckDB warehouse, 2026-27 CBA trade engine, six-year cap sheets, and cited SQL artifacts.",
    images: [publicAsset("/og.png")],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="min-h-screen bg-page text-ink">
        {children}
        <AgentationOverlay />
      </body>
    </html>
  );
}
