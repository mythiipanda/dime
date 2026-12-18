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
  title: "dime | The agent for NBA front offices",
  description:
    "Ask a basketball question, inspect the contracts behind a cap estimate or compare players by season. Run Dime locally.",
  alternates: { canonical: "https://mythiipanda.github.io/dime/" },
  openGraph: {
    url: "https://mythiipanda.github.io/dime/",
    title: "dime | The agent for NBA front offices",
    description:
      "Ask a basketball question, inspect the contracts behind a cap estimate or compare players by season. Run Dime locally.",
    type: "website",
    images: [{ url: publicAsset("/og.png"), width: 1200, height: 630, alt: "Dime NBA front-office agent workspace" }],
  },
  twitter: {
    card: "summary_large_image",
    title: "dime | The agent for NBA front offices",
    description:
      "Ask a basketball question, inspect the contracts behind a cap estimate or compare players by season. Run Dime locally.",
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
