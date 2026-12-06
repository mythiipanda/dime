import type { Metadata } from "next";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/ibm-plex-sans";
import "./globals.css";
import { AgentationOverlay } from "@/components/AgentationOverlay";

export const metadata: Metadata = {
  title: "Dime | Open-source NBA analyst workbench",
  description:
    "Ask NBA roster, lineup, shot, and CBA trade questions in plain English. Every figure is computed live from a local DuckDB warehouse and cited to source rows.",
  openGraph: {
    title: "Dime | Open-source NBA analyst workbench",
    description:
      "Plain-English NBA analysis computed from a local DuckDB warehouse with row-level citations and 2026-27 CBA trade legality.",
    type: "website",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-screen bg-page text-ink antialiased">
        <a
          href="#main-content"
          className="sr-only focus:not-sr-only focus:fixed focus:top-4 focus:left-4 focus:z-50 focus:rounded-full focus:bg-ink focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-page"
        >
          Skip to content
        </a>
        {children}
        <AgentationOverlay />
      </body>
    </html>
  );
}
