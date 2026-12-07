"use client";

import { useState } from "react";
import { MotionConfig } from "motion/react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/motion/tabs";
import { Table, type TableColumn } from "@/components/motion/table";
import { publicAsset } from "@/lib/public-asset";

const EVIDENCE = [{ id: "top-ten", east: 6, west: 4 }];
const EVIDENCE_COLUMNS: TableColumn<(typeof EVIDENCE)[number]>[] = [
  { key: "east", header: "East", align: "right" },
  { key: "west", header: "West", align: "right" },
];

const HERO_MODES = [
  {
    id: "ask",
    label: "Ask",
    question: "Which conference has the NBA’s top scorers?",
    answer: "Six of the top ten play in the East.",
    detail: "Dime queries the warehouse, compares the results, and keeps the source rows beside its answer.",
    src: "/clips/agent-evidence.webp",
    width: 1150,
    height: 870,
    alt: "Dime source artifact: six Eastern and four Western Conference players among the top ten scorers",
  },
  {
    id: "compare",
    label: "Compare",
    question: "How do Jokić and Embiid compare in 2025–26?",
    answer: "Jokić leads 11 of 15 season-line metrics.",
    detail: "Compare season metrics in one view, then ask Dime to explain the differences.",
    src: "/media/crop-compare.png",
    width: 1096,
    height: 680,
    alt: "Dime comparing Nikola Jokić and Joel Embiid across season metrics",
  },
  {
    id: "scout",
    label: "Scout",
    question: "Where did Boston have the edge?",
    answer: "Boston leads net rating by 1.9 points.",
    detail: "Compare net rating, four factors, and rotation shape before building the opponent brief.",
    src: "/media/crop-scout.png",
    width: 1166,
    height: 800,
    alt: "Dime opponent brief comparing Boston and New York net ratings and four factors",
  },
] as const;

export function HeroStage() {
  const [activeId, setActiveId] = useState("ask");

  return (
    <MotionConfig reducedMotion="user">
      <div className="editorial-backdrop-slate rounded-2xl p-4 sm:p-8">
        <Tabs value={activeId} onValueChange={setActiveId} variant="pill">
          <div className="relative z-10 pb-4">
            <TabsList aria-label="Dime product views" className="bg-black/25 p-1">
              {HERO_MODES.map((mode) => (
                <TabsTrigger key={mode.id} value={mode.id} className="min-h-11 px-5 text-sm text-ink-2 sm:px-6">
                  {mode.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          {HERO_MODES.map((mode) => (
            <TabsContent key={mode.id} value={mode.id} className="hero-proof relative z-10 mt-0 h-[440px] overflow-hidden rounded-xl bg-inset sm:h-[700px] lg:h-[450px]">
              <div className="grid h-full grid-rows-[auto_1fr] lg:grid-cols-[0.9fr_1.1fr] lg:grid-rows-1">
                <div className="flex flex-col justify-center px-6 py-6 sm:px-7 sm:py-10">
                  <p className="max-w-sm text-[18px] leading-snug text-ink-2 sm:text-[23px]">{mode.question}</p>
                  <blockquote className="mt-4 max-w-sm font-serif text-[30px] leading-[1.12] tracking-[-0.02em] text-ink sm:mt-6 sm:text-[38px]">
                    {mode.answer}
                  </blockquote>
                  <p className="mt-6 hidden max-w-sm text-[15px] leading-relaxed text-ink-2 sm:block">{mode.detail}</p>
                </div>
                <div className="flex min-h-0 items-center bg-surface px-3 py-3 sm:px-7 sm:py-7">
                  {mode.id === "ask" && (
                    <div className="w-full sm:hidden">
                      <p className="mb-2 px-3 text-xs text-ink-2">2026–27 · top ten scorers</p>
                      <Table data={EVIDENCE} columns={EVIDENCE_COLUMNS} getRowId={(row) => row.id} height={94} rowHeight={44} className="rounded-lg border-line bg-transparent" />
                    </div>
                  )}
                  <img src={publicAsset(mode.src)} width={mode.width} height={mode.height} alt={mode.alt} className={`max-h-full w-full rounded-lg object-contain ${mode.id === "ask" ? "hidden sm:block" : "block"}`} fetchPriority={mode.id === "ask" ? "high" : "auto"} />
                </div>
              </div>
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </MotionConfig>
  );
}
