"use client";

import { useState } from "react";
import { Copy } from "lucide-react";
import { MotionConfig } from "motion/react";
import { ButtonLink } from "@/components/motion/button/base";
import {
  StatefulButton,
  type ButtonState,
} from "@/components/motion/button/stateful";
import { DimeMark } from "./DimeMark";

const REPO_URL = "https://github.com/mythiipanda/dime";
const CLONE_CMD = "gh repo clone mythiipanda/dime";

export function BottomCta() {
  const [copyState, setCopyState] = useState<ButtonState>("idle");

  function copyClone() {
    void navigator.clipboard?.writeText(CLONE_CMD).catch(() => {});
    setCopyState("success");
    window.setTimeout(() => setCopyState("idle"), 1600);
  }

  return (
    <MotionConfig reducedMotion="user">
      <section id="quickstart" className="border-t border-line py-14 sm:py-16">
        <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
          <div className="editorial-backdrop-bronze rounded-2xl px-6 py-10 sm:px-10 sm:py-12">
            <div className="relative z-10 flex flex-col items-start justify-between gap-8 lg:flex-row lg:items-center">
              <div className="max-w-lg">
                <h2 className="font-serif text-4xl font-normal leading-[1.06] tracking-[-0.025em] text-ink sm:text-[48px]">
                  Run Dime on your machine
                </h2>
                <p className="mt-4 text-[15px] leading-relaxed text-ink-2">
                  MIT-licensed NBA front-office agent and DuckDB warehouse. Clone
                  the repository, bring your own model key, and query the full
                  2026–27 season on your machine.
                </p>
              </div>

              <div className="flex shrink-0 flex-wrap items-center gap-3 lg:flex-nowrap">
                <StatefulButton
                  state={copyState}
                  onClick={copyClone}
                  variant="secondary"
                  size="md"
                  icon={<Copy className="h-3.5 w-3.5" />}
                  successText="Copied"
                  className="h-10 rounded-md border border-line-strong bg-[#0f0f0e]/85 px-3.5 font-mono text-[12.5px] text-ink"
                >
                  <span className="text-ink-3">$</span> {CLONE_CMD}
                </StatefulButton>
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
              </div>
            </div>
          </div>
        </div>
      </section>

      <footer className="border-t border-line py-10">
        <div className="mx-auto flex max-w-[1180px] flex-col items-start justify-between gap-6 px-5 sm:flex-row sm:items-center sm:px-8">
          <div className="flex items-center gap-2.5 text-[13px] text-ink-2">
            <DimeMark className="h-4 w-4 text-ink" />
            <span className="font-serif text-[17px] text-ink">Dime</span>
            <span className="text-ink-3">·</span>
            <span>MIT License</span>
          </div>
          <nav
            aria-label="Footer"
            className="flex flex-wrap items-center gap-x-6 gap-y-1 text-[13px] text-ink-2"
          >
            <a
              href="#capabilities"
              className="inline-flex min-h-[44px] items-center transition-colors hover:text-ink"
            >
              Capabilities
            </a>
            <a
              href="#agent"
              className="inline-flex min-h-[44px] items-center transition-colors hover:text-ink"
            >
              Agent
            </a>
            <a
              href="#warehouse"
              className="inline-flex min-h-[44px] items-center transition-colors hover:text-ink"
            >
              Warehouse
            </a>
            <a
              href="#quickstart"
              className="inline-flex min-h-[44px] items-center transition-colors hover:text-ink"
            >
              Quickstart
            </a>
            <a
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center transition-colors hover:text-ink"
            >
              GitHub
            </a>
          </nav>
        </div>
      </footer>
    </MotionConfig>
  );
}
