"use client";

import { useEffect, useRef, useState } from "react";
import { GithubLogoIcon, ListIcon, XIcon } from "@phosphor-icons/react";
import { Button, ButtonLink } from "@/components/motion/button/base";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/motion/popover";
import { repository } from "@/lib/links";

const links = [
  { href: "#agent", label: "Examples" },
  { href: "#harness", label: "Agent" },
  { href: "#capabilities", label: "Workspaces" },
  { href: "#research", label: "Research" },
  { href: "#docs", label: "Docs" },
];

export function SiteNav() {
  const [open, setOpen] = useState(false);
  const firstLink = useRef<HTMLAnchorElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const desktop = matchMedia("(min-width: 48rem)");
    const close = () => setOpen(false);
    desktop.addEventListener("change", close);
    return () => desktop.removeEventListener("change", close);
  }, [open]);

  return (
    <header className="sticky top-0 z-40 bg-page">
      <div className="site-width flex h-16 items-center gap-2 md:h-[72px]">
        <a href="#top" aria-label="Dime home" className="wordmark mr-auto md:mr-5">
          dime
        </a>
        <nav aria-label="Primary" className="mr-auto hidden gap-1 md:flex">
          {links.map(({ href, label }) => (
            <ButtonLink key={href} href={href} variant="ghost" className="min-h-11 px-3 text-ink">
              {label}
            </ButtonLink>
          ))}
        </nav>
        <ButtonLink href={repository} className="px-4 max-md:min-h-11">
          <GithubLogoIcon aria-hidden="true" className="size-4" />
          GitHub
        </ButtonLink>
        <div className="md:hidden">
          <Popover open={open} onOpenChange={setOpen} align="end" sideOffset={8}>
            <PopoverTrigger>
              <Button ref={trigger} type="button" variant="ghost" size="icon" className="size-11 text-ink" title={open ? "Close menu" : "Open menu"} aria-label={open ? "Close menu" : "Open menu"}>
                {open ? <XIcon aria-hidden="true" size={20} /> : <ListIcon aria-hidden="true" size={20} />}
              </Button>
            </PopoverTrigger>
            <PopoverContent initialFocus={firstLink} aria-label="Site navigation" className="w-60 rounded-2xl border border-line-strong bg-surface p-2 text-ink">
              <nav
                aria-label="Mobile"
                className="max-h-[calc(100dvh-6rem)] overflow-y-auto"
                onKeyDown={(event) => {
                  if (event.key !== "Tab") return;
                  const nav = event.currentTarget;
                  if (event.target !== (event.shiftKey ? nav.firstElementChild : nav.lastElementChild)) return;
                  // The popover is portalled after the footer. Continue from its trigger.
                  event.preventDefault();
                  setOpen(false);
                  trigger.current?.focus();
                }}
              >
                {links.map(({ href, label }, index) => (
                  <a key={href} ref={index === 0 ? firstLink : undefined} href={href} onClick={() => setOpen(false)} className="flex min-h-12 items-center rounded-lg px-3 text-base hover:bg-hover focus-visible:bg-hover">
                    {label}
                  </a>
                ))}
              </nav>
            </PopoverContent>
          </Popover>
        </div>
      </div>
    </header>
  );
}
