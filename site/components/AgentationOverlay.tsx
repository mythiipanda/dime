"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";

const Agentation = dynamic(() => import("agentation").then(mod => mod.Agentation), { ssr: false });

export function AgentationOverlay() {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    const envEnabled = process.env.NEXT_PUBLIC_ENABLE_AGENTATION === "true";
    const params = new URLSearchParams(window.location.search);
    const queryEnabled =
      params.get("annotate") === "1" || params.get("agentation") === "1";

    if (envEnabled || queryEnabled) {
      setEnabled(true);
    }
  }, []);

  if (!enabled) {
    return null;
  }

  return <Agentation appName="Dime landing page" />;
}
