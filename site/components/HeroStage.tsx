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
  question: "How do Jokić and Embiid compare in 2025–26?",
  explanation: "In the regular season, Jokić played 65 games for Denver and Embiid played 38 for Philadelphia.",
  rows: [
    { label: "Points per game", a: "27.7", b: "26.9", answer: "Jokić scored 0.8 more points per game." },
    { label: "Rebounds per game", a: "12.9", b: "7.7", answer: "Jokić led by 5.2 rebounds per game." },
    { label: "Assists per game", a: "10.7", b: "3.9", answer: "Jokić averaged 6.8 more assists per game." },
    { label: "Games played", a: "65", b: "38", answer: "Jokić played 27 more games than Embiid." },
  ],
};

const teams = {
  left: { name: "Boston", logo: "boston" },
  right: { name: "New York", logo: "new-york" },
  caption: "Through Nov 20, 2026",
  question: "How did Boston match up with New York?",
  explanation: "Net rating is point differential per 100 possessions. Lineup figures cover each team’s most-used five.",
  rows: [
    { label: "Net rating", a: "+8.3", b: "+6.4", answer: "Boston’s net rating was 1.9 points higher." },
    { label: "League rank", a: "4th", b: "5th", answer: "Boston ranked one place higher." },
    { label: "Lineup margin per 48 min", a: "+19.2", b: "+1.8", answer: "Boston’s five led by 17.4 points per 48." },
    { label: "Lineup minutes", a: "200", b: "541", answer: "New York’s five played 341 more minutes." },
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

function Comparison({ example, initialRow }: {
  example: typeof players | typeof teams;
  initialRow: number;
}) {
  const { left, right, rows, caption, question, explanation } = example;
  const [selected, setSelected] = useState(initialRow);

  return (
    <div className="example-grid">
      <div>
        <p className="question">{question}</p>
        <p className="answer grid" aria-live="polite" aria-atomic="true">
          {rows.map(({ label, answer }, index) => (
            <span key={label} className="col-start-1 row-start-1 aria-hidden:invisible" aria-hidden={selected !== index}>
              {answer}
            </span>
          ))}
        </p>
        <p className="explanation">{explanation}</p>
      </div>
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
          {rows.map(({ label, a, b }, index) => (
            <tr key={label} className="border-t border-line">
              <td className="text-base font-medium">{a}</td>
              <th scope="row" className="font-normal">
                <button type="button" aria-pressed={selected === index} onClick={() => setSelected(index)}>
                  {label}
                </button>
              </th>
              <td className="text-base font-medium">{b}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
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
          <div className="h-full bg-ink motion-safe:transition-[width] motion-safe:duration-300 motion-safe:ease-out" style={{ width: `${result.share * 100}%` }} />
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
          <Comparison example={players} initialRow={2} />
        </TabsContent>
        <TabsContent value="payroll" className="mt-0">
          <PayrollExample />
        </TabsContent>
        <TabsContent value="scout" className="mt-0">
          <Comparison example={teams} initialRow={0} />
        </TabsContent>
      </Tabs>
    </section>
  );
}
