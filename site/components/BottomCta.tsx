"use client";

import { Copy } from "lucide-react";
import { MotionConfig } from "motion/react";
import { ButtonLink } from "@/components/motion/button/base";
import { StatefulButton } from "@/components/motion/button/stateful";
import { useCopy } from "@/lib/hooks/use-copy";
import { DimeMark } from "./DimeMark";

const REPO_URL = "https://github.com/mythiipanda/dime";
const CLONE_CMD = "gh repo clone mythiipanda/dime";

export function BottomCta() {
  const { copied, copy } = useCopy({ text: CLONE_CMD });

  return (
    <MotionConfig reducedMotion="user">
      <section id="quickstart" className="border-t border-line py-20 sm:py-24">
        <div className="mx-auto max-w-[1180px] px-5 sm:px-8">
          <div className="editorial-backdrop-bronze rounded-2xl px-6 py-10 sm:px-8 sm:py-12">
            <div className="relative z-10 grid items-center gap-8 lg:grid-cols-12 lg:gap-6">
              <div className="lg:col-span-6">
                <h2 className="font-serif text-4xl font-normal leading-[1.06] tracking-[-0.025em] text-ink sm:text-[48px]">
                  Run Dime on your machine
                </h2>
                <p className="mt-4 text-[15px] leading-relaxed text-ink-2">
                  MIT-licensed NBA analyst. Bring your model key and run the
                  analysis locally. The beta warehouse requires an invite token.
                </p>
                <a href={`${REPO_URL}#quickstart`} target="_blank" rel="noopener noreferrer" className="mt-3 inline-flex min-h-11 items-center text-[14px] text-ink underline decoration-ink-3 underline-offset-4 hover:decoration-ink">Read the setup instructions →</a>
              </div>

              <div className="flex flex-wrap items-center gap-3 lg:col-span-6 lg:justify-end">
                <StatefulButton
                  state={copied ? "success" : "idle"}
                  onClick={copy}
                  variant="secondary"
                  size="md"
                  icon={<Copy className="h-3.5 w-3.5" />}
                  successText="Copied"
                  className="h-11 rounded-full border border-line-strong bg-canvas px-4 font-mono text-xs text-ink"
                >
                  <span className="text-ink-3">$</span> {CLONE_CMD}
                </StatefulButton>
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
            className="grid grid-cols-2 items-center gap-x-6 gap-y-1 text-[13px] text-ink-2 sm:flex sm:flex-wrap"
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
