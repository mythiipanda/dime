"use client";

import { useState } from "react";
import { Menu, X } from "lucide-react";
import { MotionConfig } from "motion/react";
import { Button, ButtonLink } from "@/components/motion/button/base";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/motion/popover";
import { SharedLayoutBg } from "@/components/motion/shared-layout-bg";
import { DimeMark } from "./DimeMark";

const REPO_URL = "https://github.com/mythiipanda/dime";

const NAV_LINKS = [
  { href: "#capabilities", label: "Capabilities" },
  { href: "#agent", label: "Agent" },
  { href: "#warehouse", label: "Warehouse" },
  { href: "#quickstart", label: "Quickstart" },
] as const;

export function SiteNav() {
  const [menuOpen, setMenuOpen] = useState(false);

  return (
    <MotionConfig reducedMotion="user">
      <header className="fixed inset-x-0 top-0 z-40 border-b border-line bg-[#0a0a09]/92 backdrop-blur-md">
        <div className="mx-auto flex h-16 max-w-[1180px] items-center justify-between gap-4 px-5 sm:px-8 md:grid md:grid-cols-[1fr_auto_1fr]">
          <div className="flex items-center justify-start">
            <a
              href="#top"
              className="inline-flex min-h-[44px] items-center gap-2.5 text-[17px] font-medium tracking-[-0.02em] text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
            >
              <DimeMark className="h-[19px] w-[19px] text-ink" />
              <span className="font-serif text-[21px] font-normal tracking-[-0.02em]">
                Dime
              </span>
            </a>
          </div>

          <nav
            aria-label="Primary"
            className="hidden items-center justify-center md:flex"
          >
            <SharedLayoutBg
              inset={0}
              pillClassName="rounded-md bg-white/[0.06]"
              className="w-auto flex-row items-center gap-1"
            >
              {NAV_LINKS.map((item) => (
                <a
                  key={item.href}
                  href={item.href}
                  className="inline-flex min-h-[44px] items-center rounded-md px-3.5 text-[13.5px] text-ink-2 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
                >
                  {item.label}
                </a>
              ))}
            </SharedLayoutBg>
          </nav>

          <div className="flex items-center justify-end gap-2">
            <ButtonLink
              href={REPO_URL}
              target="_blank"
              rel="noreferrer"
              variant="secondary"
              size="sm"
              className="h-9 rounded-md border border-line-strong bg-white/[0.04] px-3.5 text-[13px] font-normal text-ink hover:bg-white/[0.09]"
            >
              GitHub
            </ButtonLink>

            <div className="md:hidden">
              <Popover
                open={menuOpen}
                onOpenChange={setMenuOpen}
                align="end"
                sideOffset={8}
              >
                <PopoverTrigger>
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    aria-label={menuOpen ? "Close menu" : "Open menu"}
                    className="h-10 w-10 rounded-md"
                  >
                    {menuOpen ? (
                      <X className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Menu className="h-4 w-4" aria-hidden="true" />
                    )}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-56 border-line bg-surface p-2 text-ink shadow-2xl">
                  <div className="flex flex-col gap-1">
                    {NAV_LINKS.map((item) => (
                      <a
                        key={item.href}
                        href={item.href}
                        onClick={() => setMenuOpen(false)}
                        className="flex min-h-[44px] items-center rounded-md px-3 text-[14px] text-ink-2 transition-colors hover:bg-hover hover:text-ink"
                      >
                        {item.label}
                      </a>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          </div>
        </div>
      </header>
    </MotionConfig>
  );
}
