"use client";

import { useState } from "react";
import { ArrowUpRight, Menu, X } from "lucide-react";
import { MotionConfig } from "motion/react";
import { Button, ButtonLink } from "@/components/motion/button/base";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/motion/popover";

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
      <header className="fixed inset-x-0 top-0 z-40 border-b border-line bg-page">
        <div className="mx-auto flex h-16 max-w-[1180px] items-center justify-between gap-4 px-5 sm:px-8 md:grid md:grid-cols-[1fr_auto_1fr]">
          <div className="flex items-center justify-start">
            <a
              href="#top"
              aria-label="dime home"
              className="inline-flex min-h-11 items-center text-ink focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink"
            >
              <span className="font-serif text-[30px] font-normal leading-none tracking-[-0.035em]">
                dime
              </span>
            </a>
          </div>

          <nav
            aria-label="Primary"
            className="hidden items-center justify-center gap-1 md:flex"
          >
            {NAV_LINKS.map((item) => (
              <a
                key={item.href}
                href={item.href}
                className="inline-flex min-h-11 items-center px-3 text-sm text-ink-2 underline-offset-8 transition-colors duration-150 hover:text-ink hover:underline hover:decoration-line-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink"
              >
                {item.label}
              </a>
            ))}
          </nav>

          <div className="flex items-center justify-end gap-2">
            <ButtonLink
              href={REPO_URL}
              target="_blank"
              rel="noopener noreferrer"
              variant="ghost"
              size="sm"
              className="h-11 rounded-none px-0 text-sm font-normal text-ink-2 hover:bg-transparent hover:text-ink"
            >
              GitHub
              <ArrowUpRight className="h-3.5 w-3.5" strokeWidth={1.5} aria-hidden="true" />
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
                    variant="ghost"
                    size="icon"
                    aria-label={menuOpen ? "Close menu" : "Open menu"}
                    className="h-11 w-11 rounded-full text-ink"
                  >
                    {menuOpen ? (
                      <X className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
                    ) : (
                      <Menu className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
                    )}
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-64 rounded-xl border-line bg-surface p-3 text-ink shadow-xl shadow-black/30">
                  <div className="flex flex-col gap-1">
                    {NAV_LINKS.map((item) => (
                      <a
                        key={item.href}
                        href={item.href}
                        onClick={() => setMenuOpen(false)}
                        className="flex min-h-12 items-center rounded-lg px-3 text-base text-ink-2 transition-colors duration-150 hover:bg-hover hover:text-ink"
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
