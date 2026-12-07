"use client";

import { useEffect, useState } from "react";
import { Agentation } from "agentation";

export function AgentationOverlay() {
  const [enabled, setEnabled] = useState(false);

  useEffect(() => {
    const isDev = process.env.NODE_ENV === "development";
    const envEnabled = process.env.NEXT_PUBLIC_ENABLE_AGENTATION === "true";
    const params = new URLSearchParams(window.location.search);
    const queryEnabled =
      params.get("annotate") === "1" || params.get("agentation") === "1";

    if (isDev || envEnabled || queryEnabled) {
      setEnabled(true);
    }
  }, []);

  if (!enabled) {
    return null;
  }

  return <Agentation appName="Dime landing page" />;
}
