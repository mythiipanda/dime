import type { ReactNode } from "react";

export function MintedLink({ link, copied, onCopy, note, onRotate, rotating }: { link: string; copied: boolean; onCopy: (link: string) => void; note: ReactNode; onRotate?: () => void; rotating?: boolean }) {
  return (
    <div className="w-full rounded-[7px] border border-line bg-field p-2">
      <p className="text-meta leading-[1.45] text-ink-2">{note}</p>
      <div className="mt-1.5 flex items-center gap-1.5">
        <input
          readOnly
          value={link}
          aria-label="share link"
          onFocus={(e) => e.currentTarget.select()}
          className="h-7 w-0 flex-1 rounded-[7px] border border-line bg-surface px-2 text-meta text-ink"
        />
        <button
          className="h-7 shrink-0 rounded-[7px] bg-[var(--accent)] px-2.5 text-meta font-bold text-page hover:opacity-90"
          onClick={() => onCopy(link)}
        >
          {copied ? "Copied" : "Copy link"}
        </button>
        {onRotate && (
          <button
            className="h-7 shrink-0 rounded-[7px] border border-line px-2.5 text-meta text-ink-2 transition-colors hover:text-ink disabled:opacity-50"
            disabled={rotating}
            title="Retire this link and mint a new one"
            onClick={onRotate}
          >
            {rotating ? "Rotating…" : "Rotate"}
          </button>
        )}
      </div>
    </div>
  );
}

export function copyToClipboard(text: string, done: () => void) {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done, () => {});
  }
}
