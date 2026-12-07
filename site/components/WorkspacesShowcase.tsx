"use client";

import { useState, type KeyboardEvent } from "react";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "motion/react";
import { SharedLayoutBg } from "@/components/motion/shared-layout-bg";
import { SPRING_LAYOUT } from "@/lib/ease";

const PILLARS = [
  {
    id: "scenarios",
    title: "Scenario Simulator",
    description:
      "Chain trades, signings, extensions, and waivers in sequence to model multi-move payroll and apron consequences before acting.",
    src: "/media/crop-scenarios.png",
    alt: "Dime multi-move NBA scenario simulator showing Boston Celtics payroll breakdown and sequence builder",
    backdrop: "editorial-backdrop-bronze",
  },
  {
    id: "notebooks",
    title: "Live Notebooks",
    description:
      "Turn recurring scouting and roster questions into durable notebooks pairing executable DuckDB SQL cells with interactive tables.",
    src: "/clips/notebook-zoom-poster.webp",
    alt: "Dime analytical notebook pairing live NBA scoring efficiency tables with DuckDB SQL queries",
    backdrop: "editorial-backdrop-slate",
  },
  {
    id: "scouting",
    title: "Opponent Prep",
    description:
      "Generate matchup briefs comparing net rating, four factors, rotation shape, and live injury reports before every game.",
    src: "/media/crop-scout.png",
    alt: "Dime opponent prep workspace comparing BOS vs NYK net rating, rotation shape, and injury report",
    backdrop: "editorial-backdrop-bronze",
  },
  {
    id: "warehouse",
    title: "Local Warehouse",
    description:
      "Inspect 79 local DuckDB tables and 373,093 verified box-score rows directly on your machine—zero external database or cloud lock-in.",
    src: "/clips/warehouse-zoom-poster.webp",
    alt: "Dime local DuckDB warehouse explorer displaying verified tables and schemas",
    backdrop: "editorial-backdrop-slate",
  },
] as const;

export function WorkspacesShowcase() {
  const [activeId, setActiveId] = useState<(typeof PILLARS)[number]["id"]>("scenarios");
  const reduce = useReducedMotion();
  const active = PILLARS.find((p) => p.id === activeId) ?? PILLARS[0];

  function handleKeyDown(e: KeyboardEvent<HTMLButtonElement>, index: number) {
    if (e.key === "ArrowDown" || e.key === "ArrowRight") {
      e.preventDefault();
      setActiveId(PILLARS[(index + 1) % PILLARS.length].id);
    } else if (e.key === "ArrowUp" || e.key === "ArrowLeft") {
      e.preventDefault();
      setActiveId(PILLARS[(index - 1 + PILLARS.length) % PILLARS.length].id);
    }
  }

  return (
    <MotionConfig reducedMotion="user">
      <div className="grid items-start gap-10 lg:grid-cols-12 lg:gap-12">
        <div
          role="tablist"
          aria-label="Dime agent capabilities"
          aria-orientation="vertical"
          className="border-t border-line lg:col-span-5"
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
                  aria-selected={isActive}
                  onClick={() => setActiveId(pillar.id)}
                  onKeyDown={(e) => handleKeyDown(e, index)}
                  className="group relative w-full border-b border-line py-5 pl-5 pr-4 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-ink"
                >
                  {isActive && (
                    <motion.span
                      layoutId="agent-pillar-bar"
                      transition={reduce ? { duration: 0 } : SPRING_LAYOUT}
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-y-0 left-0 w-[2px] bg-ink"
                    />
                  )}
                  <span
                    className={`block font-serif text-[25px] font-normal leading-tight tracking-[-0.015em] transition-colors sm:text-[27px] ${
                      isActive
                        ? "text-ink"
                        : "text-ink-3 group-hover:text-ink-2"
                    }`}
                  >
                    {pillar.title}
                  </span>
                  {isActive && (
                    <p className="mt-2.5 max-w-md text-[14.5px] leading-relaxed text-ink-2">
                      {pillar.description}
                    </p>
                  )}
                </button>
              );
            })}
          </SharedLayoutBg>
        </div>

        <div className="lg:col-span-7">
          <div className={`${active.backdrop} rounded-2xl px-4 pt-5 pb-0 sm:px-6 sm:pt-7`}>
            <div className="product-window relative aspect-[16/10] w-full overflow-hidden rounded-t-xl border-b-0 bg-[#0d0d0c]">
              <AnimatePresence mode="wait">
                <motion.img
                  key={active.id}
                  src={active.src}
                  alt={active.alt}
                  initial={reduce ? false : { opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={reduce ? undefined : { opacity: 0, y: -4 }}
                  transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
                  className="h-full w-full object-cover object-top"
                />
              </AnimatePresence>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-[#0d0d0c] via-[#0d0d0c]/40 to-transparent"
              />
            </div>
          </div>
        </div>
      </div>
    </MotionConfig>
  );
}
