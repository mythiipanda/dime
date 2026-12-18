import type { ReactNode } from "react";
import { Button } from "@/components/ds/Button";
import { TextField } from "@/components/ds/TextField";

export function MintedLink({ link, copied, onCopy, note, onRotate, rotating }: { link: string; copied: boolean; onCopy: (link: string) => void; note: ReactNode; onRotate?: () => void; rotating?: boolean }) {
  return (
    <div className="w-full rounded-card border border-line bg-inset p-1.5">
      <p className="px-1 pt-0.5 text-meta leading-[1.45] text-ink-2">{note}</p>
      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
        <TextField
          readOnly
          value={link}
          aria-label="share link"
          onFocus={(e) => e.currentTarget.select()}
          className="h-8 min-w-36 flex-1 bg-surface px-2 text-meta any-pointer-coarse:h-11 any-pointer-coarse:text-base"
        />
        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            variant="primary"
            size="sm"
            className="shrink-0 px-2.5 text-meta any-pointer-coarse:min-h-11"
            onClick={() => onCopy(link)}
          >
            {copied ? "Copied" : "Copy link"}
          </Button>
          {onRotate && (
            <Button
              variant="quiet"
              size="sm"
              className="shrink-0 px-2.5 text-meta text-ink-2 hover:text-ink any-pointer-coarse:min-h-11"
              disabled={rotating}
              title="Retire this link and mint a new one"
              onClick={onRotate}
            >
              {rotating ? "Rotating…" : "Rotate"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
}

export function copyToClipboard(text: string, done: () => void) {
  if (navigator.clipboard?.writeText) {
    navigator.clipboard.writeText(text).then(done, () => {});
  }
}
