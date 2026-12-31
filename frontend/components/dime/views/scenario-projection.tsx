"use client";

import { useState } from "react";
import { Select } from "@/components/ds/Select";
import type { ProjectionSeason } from "@/lib/planner";
import { formatMoneyCompact as formatMoney } from "@/lib/money";
import { isPartialPayroll } from "@/lib/scenario-step-results";
import { thresholdDelta } from "@/lib/scenario-simulator";

function thresholdWords(payroll: number, threshold: number | null | undefined, format: (value: number) => string = formatMoney): { text: string; over: boolean } | null {
  const delta = thresholdDelta(payroll, threshold);
  if (delta == null || !Number.isFinite(delta)) return null;
  if (delta === 0) return { text: `${format(0)} even`, over: false };
  return { text: delta > 0 ? `${format(delta)} below` : `${format(Math.abs(delta))} over`, over: delta < 0 };
}

function moneyText(value: unknown): string {
  return typeof value === "number" && Number.isFinite(value) ? formatMoney(value) : "–";
}

function capRoomText(value: unknown): string {
  if (typeof value !== "number" || !Number.isFinite(value)) return "–";
  return value < 0 ? `${formatMoney(Math.abs(value))} over` : formatMoney(value);
}

function seasonThresholdText(season: ProjectionSeason, threshold: number | null | undefined): string {
  return thresholdWords(season.pay_after, threshold)?.text ?? "–";
}

function seasonThresholdTone(season: ProjectionSeason, threshold: number | null | undefined, overTone = "text-ink"): string {
  const words = thresholdWords(season.pay_after, threshold);
  if (!words) return "text-ink-3";
  return words.over ? overTone : "text-ink";
}

function seasonLinesLabel(season: ProjectionSeason): string {
  return season.lines ? (season.lines_projected ? "projected lines" : "official lines") : "lines not projected";
}

function seasonLabel(season: ProjectionSeason): string {
  return typeof season.season === "string" && season.season ? season.season : "Season unavailable";
}

type ProjectionMetric = {
  label: string;
  value: (season: ProjectionSeason) => string;
  tone?: (season: ProjectionSeason) => string;
};

function Bound({ lower }: { lower: boolean }) {
  return <><span className="sr-only">{lower ? "At least " : "At most "}</span><span aria-hidden>{lower ? "≥" : "≤"}</span></>;
}

function QualifiedAmount({ text, partial }: { text: string; partial: boolean }) {
  const splitAt = text.lastIndexOf(" ");
  const qualifier = splitAt >= 0 ? text.slice(splitAt + 1) : "";
  if (qualifier !== "over" && qualifier !== "below" && qualifier !== "even") return <>{partial && text !== "–" && <Bound lower={false} />}{text}</>;
  const amount = text.slice(0, splitAt);
  return <span className="grid justify-items-end whitespace-nowrap leading-none">
    <span className="font-semibold">{partial && <Bound lower={qualifier === "over"} />}{amount}</span>
    <span className="mt-0 lowercase font-normal leading-none text-ink-3">{qualifier}</span>
  </span>;
}

const metrics: ProjectionMetric[] = [
  { label: "Cap room", value: season => capRoomText(season.cap_room), tone: season => !Number.isFinite(season.cap_room) ? "text-ink-3" : "text-ink"},
  { label: "Tax", value: season => seasonThresholdText(season, season.lines?.tax), tone: season => seasonThresholdTone(season, season.lines?.tax)},
  { label: "Apron 1", value: season => seasonThresholdText(season, season.lines?.apron1), tone: season => seasonThresholdTone(season, season.lines?.apron1, "text-orange")},
  { label: "Apron 2", value: season => seasonThresholdText(season, season.lines?.apron2), tone: season => seasonThresholdTone(season, season.lines?.apron2, "text-orange")},
  { label: "Roster", value: season => Number.isFinite(season.roster_after) ? String(season.roster_after) : "–" },
];
const choices = metrics.map(({ label }) => ({ label, value: label }));

export function ScenarioProjectionMatrix({ seasons }: { seasons: ProjectionSeason[] }) {
  const [metric, setMetric] = useState("Tax");
  const visibility = (label: string) => metric === label ? "" : "hidden @min-[34rem]:table-cell";
  return <div className="@container mt-3">
    <div className="mb-2 flex flex-wrap items-center justify-between gap-2 @min-[34rem]:hidden">
      <span className="text-meta font-medium text-ink-2">Compare by</span>
      <Select aria-label="Compare seasons by" value={metric} options={choices} onValueChange={setMetric}
        className="min-h-10 w-36 any-pointer-coarse:min-h-11" />
    </div>
    <div role="region" aria-label="Multi-year projection">
      <table className="w-full table-fixed border-collapse text-right text-meta tabular-nums">
        <thead className="border-b border-line-strong align-bottom text-ink-2">
          <tr>
            <th scope="col" className="w-[37%] py-2 pr-2 text-left font-medium @min-[34rem]:w-28">Season</th>
            <th scope="col" className="px-1 py-2 font-medium @min-[34rem]:w-20">Payroll</th>
            {metrics.map(({ label }) => <th key={label} scope="col"
              className={`px-1 py-2 text-balance font-medium @min-[34rem]:last:w-14 ${visibility(label)}`}>{label}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {seasons.map((season, index) => {
            const partial = isPartialPayroll(season) && Number.isFinite(season.pay_after);
            return (
              <tr key={`${seasonLabel(season)}-${index}`}>
                <th scope="row" className="py-2 pr-2 text-left">
                  <span className="block text-ui font-medium text-ink">{seasonLabel(season)}</span>
                  <span className="block text-balance font-normal leading-4 text-ink-3">{seasonLinesLabel(season)}</span>
                </th>
                <td className="whitespace-nowrap px-1 py-2 text-ui font-semibold text-ink">{partial && <Bound lower />}{moneyText(season.pay_after)}</td>
                {metrics.map(item => {
                  const text = item.label === "Roster" || season.lines ? item.value(season) : "–";
                  const tone = text === "–" ? "text-ink-3" : item.tone?.(season) ?? "text-ink";
                  return <td key={item.label} className={`whitespace-nowrap px-1 py-2 ${visibility(item.label)} ${tone}`}>
                    <QualifiedAmount text={text} partial={partial && item.label !== "Roster"} />
                  </td>;
                })}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  </div>;
}
