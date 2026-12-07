"use client";

import { useReducedMotion } from "@/lib/hooks/use-reduced-motion";
import { useId, useState, type KeyboardEvent } from "react";
import { AnimatePresence, MotionConfig, motion } from "motion/react";
import { SharedLayoutBg } from "@/components/motion/shared-layout-bg";
import { SPRING_LAYOUT } from "@/lib/ease";
import { publicAsset } from "@/lib/public-asset";

const PILLARS = [
  {
    id: "scenarios",
    title: "Scenario simulator",
    description:
      "Chain trades, signings, extensions, and waivers. See the payroll and apron consequences of each move.",
    src: "/media/crop-scenarios.png",
    mobileSrc: "/media/crop-scenarios-mobile.png",
    alt: "Dime scenario simulator showing Boston's baseline payroll and first-apron position before any moves",
    backdrop: "editorial-backdrop-bronze",
  },
  {
    id: "notebooks",
    title: "Live notebooks",
    description:
      "Rerun SQL beside your notes. Here, 2023–24 scoring leaders come straight from your local data.",
    src: "/media/crop-notebooks.png",
    mobileSrc: "/media/crop-notebooks-mobile.png",
    alt: "Dime notebook with executed SQL and 2023–24 scoring leaders, led by Luka Dončić at 33.9 points per game",
    backdrop: "editorial-backdrop-slate",
  },
  {
    id: "scouting",
    title: "Opponent prep",
    description:
      "Prepare the matchup with net rating, four factors, rotation shape, and injury reports in one brief.",
    src: "/media/crop-scout.png",
    mobileSrc: "/media/crop-scout-mobile.png",
    alt: "Dime Boston–New York opponent prep showing Boston's 1.9 net-rating edge and New York's rotation",
    backdrop: "editorial-backdrop-bronze",
  },
  {
    id: "warehouse",
    title: "Local warehouse",
    description:
      "Open the tables behind any answer and check the source rows yourself. Everything stays on your machine.",
    src: "/clips/warehouse-zoom-poster.webp",
    mobileSrc: "/clips/warehouse-zoom-poster.webp",
    alt: "Dime warehouse explorer showing tables and source rows in the local database",
    backdrop: "editorial-backdrop-slate",
  },
] as const;

export function WorkspacesShowcase() {
  const id = useId();
  const [activeId, setActiveId] = useState<(typeof PILLARS)[number]["id"]>("notebooks");
  const [keyboard, setKeyboard] = useState(false);
  const reduce = useReducedMotion();
  const instant = reduce || keyboard;
  const active = PILLARS.find((p) => p.id === activeId) ?? PILLARS[0];

  function handleKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    let next = index;
    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      next = (index + 1) % PILLARS.length;
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      next = (index - 1 + PILLARS.length) % PILLARS.length;
    } else if (e.key === "Home") next = 0;
    else if (e.key === "End") next = PILLARS.length - 1;
    else return;
    e.preventDefault();
    setKeyboard(true);
    setActiveId(PILLARS[next].id);
    e.currentTarget.closest('[role="tablist"]')?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[next]?.focus();
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="grid items-start gap-8 lg:grid-cols-12 lg:gap-6">
        <div
          role="tablist"
          aria-label="Dime agent capabilities"
          aria-orientation="vertical"
          className="border-t border-line lg:col-span-4"
        >
          <SharedLayoutBg
            inset={0}
            pillClassName="rounded-none bg-white/[0.03]"
          >
            {PILLARS.map((pillar, index) => {
              const isActive = pillar.id === activeId;
              return (
                <button
                  key={pillar.id}
                  type="button"
                  role="tab"
                  id={`${id}-${pillar.id}`}
                  aria-controls={`${id}-panel`}
                  aria-selected={isActive}
                  tabIndex={isActive ? 0 : -1}
                  onClick={() => {
                    setKeyboard(false);
                    setActiveId(pillar.id);
                  }}
                  onKeyDown={(e) => handleKeyDown(e, index)}
                  className="group relative w-full border-b border-line py-5 pl-5 pr-4 text-left transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink"
                >
                  {isActive && (
                    <motion.span
                      layoutId="agent-pillar-bar"
                      transition={instant ? { duration: 0 } : SPRING_LAYOUT}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 -left-5 w-[2px] bg-ink"
                    />
                  )}
                  <span
                    className={`block font-serif text-[25px] font-normal leading-tight tracking-[-0.015em] transition-colors sm:text-[27px] ${
                      isActive
                        ? "text-ink"
                        : "text-ink-2 group-hover:text-ink"
                    }`}
                  >
                    {pillar.title}
                  </span>
                  {isActive && (
                    <p className="mt-3 max-w-md text-base leading-relaxed text-ink-2">
                      {pillar.description}
                    </p>
                  )}
                </button>
              );
            })}
          </SharedLayoutBg>
        </div>

        <div id={`${id}-panel`} role="tabpanel" aria-labelledby={`${id}-${active.id}`} tabIndex={0} className="rounded-2xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-ink lg:col-span-8">
          <div className={`${active.backdrop} rounded-2xl px-4 pt-5 pb-0 sm:px-6 sm:pt-7`}>
            <div className="product-window relative aspect-[16/10] w-full overflow-hidden rounded-t-xl border-b-0 bg-[#0d0d0c]">
              <AnimatePresence mode="wait">
                <motion.picture
                  key={active.id}
                  initial={instant ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={instant ? undefined : { opacity: 0, transition: { duration: 0.1 } }}
                  transition={{ duration: instant ? 0 : 0.16 }}
                  className="block h-full w-full"
                >
                  <source media="(max-width: 639px)" srcSet={publicAsset(active.mobileSrc)} />
                  <img src={publicAsset(active.src)} alt={active.alt} width={1856} height={1160} loading="lazy" decoding="async" className="h-full w-full object-cover object-top" />
                </motion.picture>
              </AnimatePresence>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-6 bg-gradient-to-t from-[#0d0d0c] via-[#0d0d0c]/20 to-transparent"
              />
            </div>
          </div>
        </div>
      </div>
    </MotionConfig>
  );
}
