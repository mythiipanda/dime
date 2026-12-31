import type { Metadata, Viewport } from "next";
import "@fontsource-variable/newsreader";
import "@fontsource-variable/inter";
import "./globals.css";
import { AgentationOverlay } from "../components/AgentationOverlay";

export const viewport: Viewport = {
  themeColor: "#faf9f7",
  colorScheme: "light",
};

const title = "Dime | An AI workspace for NBA analysts";
const description = "Research players, scout matchups and test roster moves with Dime. Run the open-source web app locally and save your analysis in notebooks and dashboards.";
const canonical = "https://mythiipanda.github.io/dime/";
const image = new URL("og.png", canonical);

export const metadata: Metadata = {
  metadataBase: new URL(canonical),
  title,
  description,
  alternates: { canonical },
  openGraph: {
    url: canonical,
    title,
    description,
    type: "website",
    images: [{ url: image, width: 1200, height: 630, alt: "Dime NBA front-office workspace" }],
  },
  twitter: { card: "summary_large_image", title, description, images: [image] },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-page text-ink">
        {children}
        <AgentationOverlay />
      </body>
    </html>
  );
}
