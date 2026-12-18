"use client";

import { FileTextIcon, TableIcon, XIcon } from "@phosphor-icons/react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { looksTabular, type ComposerAttachment } from "@/lib/attachments";

const PREVIEW_CHARS = 1200;

function attachmentMeta(file: ComposerAttachment): string {
  const lines = file.content.split("\n").filter(line => line.trim().length > 0);
  const segments: string[] = [];
  if (lines.length > 1) segments.push(`${lines.length} lines`);
  segments.push(`${file.content.length.toLocaleString()} chars`);
  if (file.truncated) segments.push("truncated");
  return segments.join(" · ");
}

function isTabularAttachment(file: ComposerAttachment): boolean {
  return /\.(csv|tsv)$/i.test(file.name) || looksTabular(file.content);
}

export function AttachmentChip({ file, onRemove }: { file: ComposerAttachment; onRemove?: () => void }) {
  const tabular = isTabularAttachment(file);
  const Icon = tabular ? TableIcon : FileTextIcon;
  const preview = file.content.slice(0, PREVIEW_CHARS);
  return (
    <span className="composer-chip" data-kind={tabular ? "table" : "text"}>
      <Popover>
        <PopoverTrigger asChild>
          <button type="button" className="composer-chip-body" aria-label={`Preview ${file.name}`} title={`${file.name}, pasted as context, not warehouse evidence`}>
            <Icon aria-hidden="true" className="size-3.5 shrink-0" />
            <span className="composer-chip-name">{file.name}</span>
            {file.truncated ? <span className="composer-chip-flag">truncated</span> : null}
          </button>
        </PopoverTrigger>
        <PopoverContent side="top" align="start" sideOffset={8} collisionPadding={12} className="w-96 max-w-[calc(100vw-24px)] rounded-2xl border-line bg-surface p-0 shadow-overlay">
          <div className="border-b border-line px-3 py-2">
            <div className="truncate text-meta font-semibold text-ink">{file.name}</div>
            <div className="mt-0.5 text-meta text-ink-3">{attachmentMeta(file)} · pasted as context, not warehouse evidence</div>
          </div>
          <pre className="composer-chip-preview">{preview}{file.content.length > PREVIEW_CHARS ? "\n…" : ""}</pre>
        </PopoverContent>
      </Popover>
      {onRemove ? (
        <button type="button" className="composer-chip-remove" aria-label={`Remove ${file.name}`} onClick={onRemove}>
          <XIcon aria-hidden="true" className="size-3.5" />
        </button>
      ) : null}
    </span>
  );
}
