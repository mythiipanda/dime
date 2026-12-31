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
            aria-label="Remove context from draft"
            title="Remove context and any suggested text from this draft"
            className="composer-context-remove"
            onClick={onRemove}
          ><XIcon size={16} aria-hidden="true" /></button>
        )}
      </span>
    </div>
  );
}
