"use client";

import { X } from "lucide-react";

export function ComposerContextChip({ summary, onRemove }: { summary: string; onRemove?: () => void }) {
  return (
    <div className="composer-context">
      <span>
        {summary}
        {onRemove && (
          <button
            type="button"
            aria-label="Remove the staged handoff from the draft"
            title="Remove the staged handoff text and context from the draft"
            className="composer-context-remove"
            onClick={onRemove}
          ><X size={12} aria-hidden="true" /></button>
        )}
      </span>
    </div>
  );
}
