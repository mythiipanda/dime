import { useEffect, useState } from "react";
import type { SourceSummary } from "@/lib/integrations";

export function useSheetDraft<T>(source: SourceSummary, field: string, initial: T, valid: (draft: T) => boolean) {
  const key = `dime.analysis:${source.project_id}:${source.id}:${source.revision}:${field}`;
  const [value, setValue] = useState<T>(() => {
    try {
      const raw = window.sessionStorage.getItem(key);
      if (raw !== null) {
        const saved = JSON.parse(raw);
        if (valid(saved)) return saved;
      }
    } catch {}
    return initial;
  });

  useEffect(() => {
    try { window.sessionStorage.setItem(key, JSON.stringify(value)); } catch {}
  }, [key, value]);

  return [value, setValue] as const;
}
