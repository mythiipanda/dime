import type { Metadata } from "next";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/ibm-plex-sans";
import "./globals.css";
import "./dime.css";
import "./system.css";
import DimeToaster from "@/components/dime/DimeToaster";


export const metadata: Metadata = {
  title: "dime",
  description: "An AI analyst workbench for NBA data.",
};

const themeScript = `(function(){try{var t=localStorage.getItem("bui-theme");document.documentElement.classList.toggle("dark",t!=="light")}catch(e){document.documentElement.classList.add("dark")}})()`;

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="font-sans">
        {children}
        <DimeToaster />
      </body>
    </html>
  );
}
