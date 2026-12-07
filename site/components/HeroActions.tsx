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
          className="h-10 rounded-md bg-ink px-5 text-[13.5px] font-medium text-page hover:bg-[#e5e3db]"
        >
          View on GitHub
        </ButtonLink>
        <ButtonLink
          href="#quickstart"
          variant="secondary"
          size="md"
          className="h-10 rounded-md border border-line-strong bg-transparent px-4 text-[13.5px] font-normal text-ink hover:bg-white/[0.06]"
        >
          Run locally
        </ButtonLink>
      </div>
    </MotionConfig>
  );
}
