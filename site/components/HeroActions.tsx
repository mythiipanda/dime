"use client";

import { MotionConfig } from "motion/react";
import { ButtonLink } from "@/components/motion/button/base";

const REPO_URL = "https://github.com/mythiipanda/dime";

export function HeroActions() {
  return (
    <MotionConfig reducedMotion="user">
      <div className="mt-6 flex flex-wrap items-center gap-3">
        <ButtonLink
          href={REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          variant="primary"
          size="md"
          className="h-11 rounded-full bg-ink px-5 text-sm font-medium text-page hover:bg-ink/90"
        >
          View on GitHub
        </ButtonLink>
        <ButtonLink
          href="#quickstart"
          variant="secondary"
          size="md"
          className="h-11 rounded-full border border-line-strong bg-transparent px-4 text-sm font-normal text-ink-2 hover:bg-white/[0.04] hover:text-ink"
        >
          Run locally
        </ButtonLink>
        <p className="w-full text-sm text-ink-2">Local queries need a warehouse invite. The example below is open.</p>
      </div>
    </MotionConfig>
  );
}
