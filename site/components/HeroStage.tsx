"use client";

import { useState } from "react";
import { CaretDownIcon } from "@phosphor-icons/react";
import { Checkbox } from "@/components/motion/checkbox";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/motion/tabs";
import { publicAsset } from "@/lib/public-asset";
import { bostonTax } from "../../frontend/lib/boston-tax";

const players = {
  left: { name: "Nikola Jokić", logo: "denver", portrait: "jokic" },
  right: { name: "Joel Embiid", logo: "philadelphia", portrait: "embiid" },
  caption: "2025–26 season",
  rows: [
    ["Points per game", "27.7", "26.9"],
    ["Rebounds per game", "12.9", "7.7"],
    ["Assists per game", "10.7", "3.9"],
    ["Games played", "65", "38"],
  ],
};

const teams = {
  left: { name: "Boston", logo: "boston" },
  right: { name: "New York", logo: "new-york" },
  caption: "Team ratings through Nov 20, 2026",
  rows: [
    ["Net rating", "+8.3", "+6.4"],
    ["League rank", "4th", "5th"],
    ["Most-used lineup, margin per 48 min", "+19.2", "+1.8"],
    ["Lineup minutes", "200", "541"],
  ],
};

type Side = { name: string; logo: string; portrait?: string };

function TeamHeading({ name, logo, portrait }: Side) {
  return (
    <th scope="col" className="w-[30%] pb-4 align-bottom font-medium">
      {portrait && (
        <img src={publicAsset(`/media/${portrait}.webp`)} alt="" width={480} height={351} className="mx-auto mb-3 w-full max-w-40" />
      )}
      <span className={portrait ? "flex items-center justify-center gap-2" : "flex flex-col items-center gap-2"}>
        <img src={publicAsset(`/media/${logo}.svg`)} alt="" className={portrait ? "hidden size-6 sm:block" : "w-20 max-w-full aspect-square object-contain sm:w-24"} />
        {name}
      </span>
    </th>
  );
}

function Comparison({ left, right, rows, caption }: {
  left: Side;
  right: Side;
  rows: string[][];
  caption: string;
}) {
  return (
    <table className="comparison w-full table-fixed text-center text-sm tabular-nums">
      <caption className="sr-only">{left.name} and {right.name}, {caption}</caption>
      <thead>
        <tr>
          <TeamHeading {...left} />
          <th scope="col" className="pb-4 align-bottom text-xs font-normal text-ink-2">{caption}</th>
          <TeamHeading {...right} />
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, a, b]) => (
          <tr key={label} className="border-t border-line">
            <td className="py-3 text-base font-medium">{a}</td>
            <th scope="row" className="py-2 font-normal text-ink-2">{label}</th>
            <td className="py-3 text-base font-medium">{b}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function PayrollExample() {
  const [included, setIncluded] = useState(false);
  const result = included ? bostonTax.withOptions : bostonTax;

  return (
    <div className="example-grid">
      <div>
        <p className="question">{bostonTax.question}</p>
        <p className="answer" aria-live="polite" aria-atomic="true">Boston is {result.gap} below the tax line.</p>
        <p className="explanation">
          {included
            ? `This estimate counts all three team options. Without them, Boston would be ${bostonTax.gap} below the line.`
            : `Counting all three team options would leave ${bostonTax.withOptions.gap} below the line, before other adjustments.`}
        </p>
        <Checkbox
          checked={included}
          onCheckedChange={setIncluded}
          label={`Include team options (${bostonTax.optionCost})`}
          className="mt-4 min-h-12"
        />
      </div>
      <div className="tabular-nums">
        <div className="flex items-center gap-3">
          <img src={publicAsset("/media/boston.svg")} alt="" width={48} height={48} />
          <div>
            <p className="text-base font-medium">Boston Celtics</p>
            <p className="text-sm text-ink-2">{bostonTax.season}, {bostonTax.date}</p>
          </div>
        </div>
        <p className="mt-6 text-sm text-ink-2">{included ? "Payroll with team options" : "Committed payroll"}</p>
        <p className="mt-1 text-3xl font-medium">{result.payroll}</p>
        <div aria-hidden="true" className="mt-4 h-3 bg-line-strong">
          <div className="h-full bg-ink" style={{ width: `${result.share * 100}%` }} />
        </div>
        <div className="mt-2 flex justify-between text-sm text-ink-2">
          <span>$0</span><span>Luxury tax {bostonTax.tax}</span>
        </div>
        <details className="group mt-3">
          <summary className="flex min-h-12 cursor-pointer list-none items-center gap-2 text-sm font-medium hover:underline">
            Inspect {bostonTax.rows.length} contracts
            <CaretDownIcon aria-hidden="true" className="size-4 group-open:rotate-180" />
          </summary>
          <table className="mb-4 w-full text-left text-sm">
            <caption className="sr-only">Boston contracts, {bostonTax.season}</caption>
            <thead>
              <tr className="text-ink-2">
                <th scope="col" className="py-2 font-medium">Player</th>
                <th scope="col" className="text-right font-medium">Salary</th>
              </tr>
            </thead>
            <tbody>{bostonTax.rows.map(row => (
              <tr key={row.player} className="border-t border-line">
                <th scope="row" className="py-2 pr-3 font-normal">
                  {row.player}{"option" in row && <span className="block text-ink-2 sm:ml-2 sm:inline">Team option</span>}
                </th>
                <td className="text-right">{row.salary}</td>
              </tr>
            ))}</tbody>
          </table>
        </details>
        <p className="text-sm leading-relaxed text-ink-2">{bostonTax.source}</p>
      </div>
    </div>
  );
}

export function HeroStage() {
  return (
    <section id="agent" aria-label="Worked examples" className="demo-frame" style={{ backgroundImage: `url(${publicAsset("/media/harbor.webp")})` }}>
      <Tabs defaultValue="compare" className="example-ui">
        <TabsList aria-label="Dime product views" className="gap-0 bg-card">
          <TabsTrigger value="compare" className="h-11 px-3 max-[365px]:px-2 sm:h-10 sm:px-5">Compare</TabsTrigger>
          <TabsTrigger value="payroll" className="h-11 px-3 max-[365px]:px-2 sm:h-10 sm:px-5">Payroll</TabsTrigger>
          <TabsTrigger value="scout" className="h-11 px-3 max-[365px]:px-2 sm:h-10 sm:px-5">Scout</TabsTrigger>
        </TabsList>
        <TabsContent value="compare" className="mt-0">
          <div className="example-grid">
            <div>
              <p className="question">How do Jokić and Embiid compare in 2025–26?</p>
              <p className="answer">Jokić averaged 6.8 more assists per game.</p>
              <p className="explanation">Their scoring was close, just 0.8 points per game apart. Jokić played 65 games to Embiid’s 38.</p>
            </div>
            <Comparison {...players} />
          </div>
        </TabsContent>
        <TabsContent value="payroll" className="mt-0">
          <PayrollExample />
        </TabsContent>
        <TabsContent value="scout" className="mt-0">
          <div className="example-grid">
            <div>
              <p className="question">How did Boston match up with New York?</p>
              <p className="answer">Boston’s net rating was 1.9 points higher.</p>
              <p className="explanation">Boston outscored opponents by 8.3 points per 100 possessions. New York’s most-used lineup played 341 more minutes than Boston’s.</p>
            </div>
            <Comparison {...teams} />
          </div>
        </TabsContent>
      </Tabs>
    </section>
  );
}
