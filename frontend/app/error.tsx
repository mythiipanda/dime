"use client";

import { useEffect } from "react";
import { ErrorSurface, digestOf } from "@/components/shell/ErrorSurface";

export default function Error({ error, retry }: { error: unknown; retry: () => void }) {
  useEffect(() => {
    console.error(error);
  }, [error]);
  return (
    <ErrorSurface
      title="This page ran into an error"
      detail="The view couldn't finish rendering. Your conversations, boards and notebooks are saved — nothing was lost."
      digest={digestOf(error)}
      onRetry={retry}
      homeLabel="Back to the workbench"
      homeHref="/"
    />
  );
}
