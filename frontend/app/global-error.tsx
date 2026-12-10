"use client";

import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/inter";
import "@fontsource-variable/jetbrains-mono";
import "./globals.css";
import "./dime.css";
import "./system.css";

import { useEffect } from "react";
import { ErrorSurface, digestOf } from "@/components/shell/ErrorSurface";

const themeScript = `(function(){try{var t=localStorage.getItem("bui-theme");document.documentElement.classList.toggle("dark",t!=="light")}catch(e){document.documentElement.classList.add("dark")}})()`;

export default function GlobalError({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
        <title>Dime · something went wrong</title>
      </head>
      <body className="font-sans">
        <ErrorSurface
          title="Dime couldn't finish loading"
          detail="The workbench hit an unexpected error while rendering. Your conversations, boards and notebooks are saved — nothing was lost."
          digest={digestOf(error)}
          onRetry={retry}
          homeLabel="Reload the workbench"
          homeHref="/"
        />
      </body>
    </html>
  );
}
