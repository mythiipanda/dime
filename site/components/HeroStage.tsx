"use client";

import { useState } from "react";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "motion/react";
import { Tabs, TabsList, TabsTrigger } from "@/components/motion/tabs";

const HERO_MODES = [
  {
    id: "compare",
    label: "Ask & Compare",
    src: "/media/crop-compare.png",
    mobileSrc: "/media/crop-compare.png",
    alt: "Dime analyst workspace comparing Nikola Jokic and Joel Embiid across 15 NBA season metrics with player headshots and Ask Dime trigger",
  },
  {
    id: "ask",
    label: "Cited Artifacts",
    src: "/clips/hero-agent.webp",
    mobileSrc: "/clips/hero-mobile.webp",
    alt: "Dime NBA front-office agent workspace showing Ask analysis alongside live cited artifacts and provenance",
  },
  {
    id: "scout",
    label: "Opponent Scout",
    src: "/media/crop-scout.png",
    mobileSrc: "/media/crop-scout.png",
    alt: "Dime opponent prep workspace comparing Boston Celtics and New York Knicks net rating, four factors, and rotation shape",
  },
] as const;

export function HeroStage() {
  const [activeId, setActiveId] = useState<(typeof HERO_MODES)[number]["id"]>("compare");
  const reduce = useReducedMotion();
  const active = HERO_MODES.find((m) => m.id === activeId) ?? HERO_MODES[0];

  return (
    <MotionConfig reducedMotion="user">
      <div className="editorial-backdrop-slate rounded-2xl px-3 pt-3 pb-0 sm:px-7 sm:pt-5 lg:px-9 lg:pt-6">
        <div className="relative z-10 mb-3 flex flex-wrap items-center justify-between gap-3 sm:mb-4">
          <div className="flex items-center gap-2 text-[12px] text-ink-2">
            <span className="h-1.5 w-1.5 rounded-full bg-emerald-400/80" aria-hidden="true" />
            <span className="font-mono tracking-[-0.01em]">2026–27 · local DuckDB</span>
          </div>
          <Tabs
            value={activeId}
            onValueChange={(v) => setActiveId(v as (typeof HERO_MODES)[number]["id"])}
            variant="pill"
          >
            <TabsList
              aria-label="Hero product views"
              className="rounded-lg border border-white/[0.08] bg-black/35 p-0.5 backdrop-blur-sm"
            >
              {HERO_MODES.map((mode) => (
                <TabsTrigger
                  key={mode.id}
                  value={mode.id}
                  className="min-h-[32px] rounded-md px-3 text-[12px] text-ink-2 data-[state=active]:text-ink"
                >
                  {mode.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </Tabs>
        </div>

        <div className="product-window relative overflow-hidden rounded-t-xl border-b-0 bg-[#0d0d0c] sm:hidden">
          <img
            src={active.mobileSrc}
            alt={active.alt}
            className="block h-auto w-full"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-14 bg-gradient-to-t from-[#0a0a09]/95 via-[#0a0a09]/40 to-transparent"
          />
        </div>

        <div className="product-window relative hidden aspect-[16/9] w-full overflow-hidden rounded-t-xl border-b-0 bg-[#0d0d0c] sm:block">
          <AnimatePresence mode="wait">
            <motion.img
              key={active.id}
              src={active.src}
              alt={active.alt}
              initial={reduce ? false : { opacity: 0, y: 5 }}
              animate={{ opacity: 1, y: 0 }}
              exit={reduce ? undefined : { opacity: 0, y: -4 }}
              transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
              className="h-full w-full object-cover object-top"
            />
          </AnimatePresence>
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-24 bg-gradient-to-t from-[#0a0a09] via-[#0a0a09]/45 to-transparent"
          />
        </div>
      </div>
    </MotionConfig>
  );
}
