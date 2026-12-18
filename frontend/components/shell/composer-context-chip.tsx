"use client";

import { XIcon } from "@phosphor-icons/react";

export function ComposerContextChip({ summary, onRemove }: { summary: string; onRemove?: () => void }) {
  return (
    <div className="composer-context">
      <span className="composer-context-chip">
        <span className="composer-context-summary">{summary}</span>
        {onRemove && (
          <button
            type="button"
            aria-label="Remove the staged handoff from the draft"
            title="Remove the staged handoff text and context from the draft"
            className="composer-context-remove"
            onClick={onRemove}
          ><XIcon size={14} aria-hidden="true" /></button>
        )}
      </span>
    </div>
  );
}
