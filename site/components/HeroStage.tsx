"use client";

import { useState } from "react";
import { MotionConfig } from "motion/react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/motion/tabs";
import { publicAsset } from "@/lib/public-asset";
import { bostonTax as example } from "../../frontend/lib/boston-tax";

const HERO_MODES = [
  {
    id: "ask",
    label: "Ask",
    question: example.question,
    answer: `Boston is ${example.gap} below the tax line.`,
    detail: example.note,
  },
  {
    id: "compare",
    label: "Compare",
    question: "How do Jokić and Embiid compare in 2025-26?",
    answer: "Jokić leads 11 of 15 season-line metrics.",
    detail: "Jokić averaged 10.7 assists per game to Embiid’s 3.9. He played 65 games to Embiid’s 38.",
    src: "/media/crop-compare.png",
    mobileSrc: "/media/crop-compare-mobile.png",
    width: 1096,
    height: 680,
    alt: "Dime comparing Nikola Jokić and Joel Embiid across season metrics",
  },
  {
    id: "scout",
    label: "Scout",
    question: "How did Boston match up with New York?",
    answer: "Boston led by 1.9 points per 100 possessions.",
    detail: "Boston’s net rating was +8.3, compared with +6.4 for New York.",
    src: "/media/crop-scout.png",
    mobileSrc: "/media/crop-scout-mobile.png",
    width: 1856,
    height: 1160,
    alt: "Dime opponent brief comparing Boston and New York net ratings and four factors",
  },
] as const;

function BostonPayroll() {
  return (
    <div className="w-full px-2 py-3 sm:px-4">
      <p className="text-sm text-ink-2">{example.season} · {example.date}</p>
      <div aria-hidden="true" className="mt-5 h-2 overflow-hidden rounded-full bg-white/20">
        <div className="h-full bg-ink" style={{ width: `${example.share * 100}%` }} />
      </div>
      <dl className="mt-3 flex justify-between gap-3 text-sm text-ink-2">
        <div><dt>Committed payroll</dt><dd className="text-xl font-medium text-ink tabular-nums">{example.payroll}</dd></div>
        <div className="text-right"><dt>Luxury tax</dt><dd className="text-xl font-medium text-ink tabular-nums">{example.tax}</dd></div>
      </dl>
      <p className="mt-4 text-sm leading-relaxed text-ink-2 sm:hidden">{example.note}</p>
      <details className="mt-3">
        <summary className="cursor-pointer py-3 text-[15px] underline underline-offset-4 hover:decoration-ink-3">
          Inspect {example.rows.length} contracts
        </summary>
        <table className="mb-4 w-full text-left text-sm leading-7 tabular-nums">
          <caption className="sr-only">Boston contracts, {example.season}</caption>
          <tbody>{example.rows.map(row => (
            <tr key={row.player} className="border-b border-line">
              <th scope="row" className="pr-2 font-normal">{row.player}{"option" in row && <span className="ml-1 text-ink-2">(option)</span>}</th>
              <td className="text-right">{row.salary}</td>
            </tr>
          ))}</tbody>
        </table>
      </details>
      <p className="text-sm leading-relaxed text-ink-2">{example.source}</p>
    </div>
  );
}

export function HeroStage() {
  const [activeId, setActiveId] = useState("ask");

  return (
    <MotionConfig reducedMotion="user">
      <div className="editorial-backdrop-slate rounded-2xl p-4 sm:p-8">
        <Tabs value={activeId} onValueChange={setActiveId} variant="pill">
          <div className="relative z-10 pb-4">
            <TabsList aria-label="Dime product views" className="bg-black/25 p-1">
              {HERO_MODES.map((mode) => (
                <TabsTrigger key={mode.id} value={mode.id} className="min-h-11 px-3 text-sm text-ink-2 sm:px-6">
                  {mode.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
          {HERO_MODES.map((mode) => (
            <TabsContent key={mode.id} value={mode.id} className="hero-proof relative z-10 mt-0 overflow-hidden rounded-xl bg-inset">
              <div className="grid lg:min-h-[450px] lg:grid-cols-[0.9fr_1.1fr]">
                <div className="flex flex-col justify-center px-6 py-6 sm:px-7 sm:py-10">
                  <p className="max-w-sm text-[18px] leading-snug text-ink-2 sm:text-[23px]">{mode.question}</p>
                  <blockquote className="mt-4 max-w-sm font-serif text-[30px] leading-[1.12] tracking-[-0.02em] text-ink sm:mt-6 sm:text-[38px]">
                    {mode.answer}
                  </blockquote>
                  <p className="mt-6 hidden max-w-sm text-base leading-relaxed text-ink-2 sm:block">{mode.detail}</p>
                </div>
                <div className="flex min-h-0 items-center bg-surface px-3 py-3 sm:px-7 sm:py-7">
                  {mode.id === "ask" ? <BostonPayroll /> : (
                    <picture className="block w-full">
                      <source media="(max-width: 639px)" srcSet={publicAsset(mode.mobileSrc)} />
                      <img src={publicAsset(mode.src)} width={mode.width} height={mode.height} alt={mode.alt} className="max-h-[394px] w-full rounded-lg object-contain" />
                    </picture>
                  )}
                </div>
              </div>
            </TabsContent>
          ))}
        </Tabs>
      </div>
    </MotionConfig>
  );
}
