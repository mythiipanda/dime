"use client";

import { useState } from "react";
import { ArrowUpRight, Check, Copy } from "lucide-react";

const CLONE_CMD = "git clone --branch v1.0-beta --depth 1 https://github.com/mythiipanda/dime.git";

export function HeroActions() {
  const [copied, setCopied] = useState(false);

  function copyClone() {
    if (typeof navigator !== "undefined" && navigator.clipboard) {
      navigator.clipboard.writeText(CLONE_CMD).catch(() => {});
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 2000);
  }

  return (
    <div className="mt-7 flex flex-wrap items-center gap-3">
      <a
        href="https://dime-fawn.vercel.app"
        target="_blank"
        rel="noreferrer"
        className="press-scale inline-flex h-11 items-center gap-2 rounded-full bg-ink px-5 text-sm font-semibold text-page hover:opacity-90"
      >
        <span>Open live demo</span>
        <ArrowUpRight className="size-4" aria-hidden="true" />
      </a>
      <button
        type="button"
        onClick={copyClone}
        className="press-scale inline-flex h-11 items-center gap-2 rounded-full border border-line-strong bg-surface px-5 text-sm font-semibold text-ink hover:bg-hover"
      >
        {copied ? (
          <>
            <Check className="size-4 text-green" aria-hidden="true" />
            <span>Copied clone command</span>
          </>
        ) : (
          <>
            <Copy className="size-4 text-ink-2" aria-hidden="true" />
            <span>Copy quickstart</span>
          </>
        )}
      </button>
      <span className="text-xs text-ink-3 sm:ml-2">
        Open source (MIT). Self-hosted. Bring your own model key.
      </span>
    </div>
  );
}
