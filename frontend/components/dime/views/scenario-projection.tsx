"use client";

import type { ProjectionSeason } from "@/lib/planner";
import { formatMoneyCompact as formatMoney } from "@/lib/money";
import { thresholdDelta } from "@/lib/scenario-simulator";
import { rosterIssues } from "@/lib/scenario-step-results";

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

function QualifiedAmount({ text }: { text: string }) {
  const splitAt = text.lastIndexOf(" ");
  const qualifier = splitAt >= 0 ? text.slice(splitAt + 1) : "";
  if (qualifier !== "over" && qualifier !== "below" && qualifier !== "even") return <>{text}</>;
  const amount = text.slice(0, splitAt);
  return <span className="grid justify-items-end whitespace-nowrap leading-none">
    <span className="font-semibold">{amount}</span>
    <span className="mt-0.5 lowercase font-normal leading-none text-ink-3">{qualifier}</span>
  </span>;
}

export type SeasonNotice = { key: string; text: string; tone: string };

export function projectionSeasonNotices(season: ProjectionSeason, index: number): SeasonNotice[] {
  const label = seasonLabel(season);
  const notices: SeasonNotice[] = [];
  const hardCap = typeof season.hard_cap === "string" ? season.hard_cap : "";
  const hardCapViolation = typeof season.hard_cap_violation === "string" ? season.hard_cap_violation : "";
  if (hardCap && hardCap !== "none") notices.push({ key: `${index}-hard-cap`, text: `${label}: hard-capped at the ${hardCap.replace(/_/g, " ")}`, tone: "text-orange" });
  if (hardCapViolation) notices.push({ key: `${index}-hard-cap-violation`, text: `${label}: ${hardCapViolation}`, tone: "text-red" });
  rosterIssues(season).forEach((issue, issueIndex) => notices.push({ key: `${index}-roster-${issueIndex}`, text: `${label}: ${issue}`, tone: "text-red" }));
  return notices;
}

export function consolidateSeasonNotices(notices: SeasonNotice[]): SeasonNotice[] {
  const groups = new Map<string, SeasonNotice & { labels: string[] }>();
  const out: SeasonNotice[] = [];
  notices.forEach(notice => {
    const sep = notice.text.indexOf(": ");
    if (sep <= 0) {
      out.push(notice);
      return;
    }
    const label = notice.text.slice(0, sep);
    const body = notice.text.slice(sep + 2);
    const groupKey = `${notice.tone}|${body}`;
    const existing = groups.get(groupKey);
    if (existing) {
      existing.labels.push(label);
      existing.text = `${existing.labels.join(", ")}: ${body}`;
      return;
    }
    const entry: SeasonNotice & { labels: string[] } = { ...notice, labels: [label] };
    groups.set(groupKey, entry);
    out.push(entry);
  });
  return out;
}

export function ScenarioProjectionMatrix({ seasons }: { seasons: ProjectionSeason[] }) {
  const metrics: ProjectionMetric[] = [
    { label: "Cap room", value: season => capRoomText(season.cap_room), tone: season => !Number.isFinite(season.cap_room) ? "text-ink-3" : "text-ink"},
    { label: "Tax", value: season => seasonThresholdText(season, season.lines?.tax), tone: season => seasonThresholdTone(season, season.lines?.tax)},
    { label: "Apron 1", value: season => seasonThresholdText(season, season.lines?.apron1), tone: season => seasonThresholdTone(season, season.lines?.apron1, "text-orange")},
    { label: "Apron 2", value: season => seasonThresholdText(season, season.lines?.apron2), tone: season => seasonThresholdTone(season, season.lines?.apron2, "text-orange")},
  ];
  return <div className="mt-3">
    <div className="overflow-x-auto overscroll-x-contain focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent-ink" role="region" aria-label="Multi-year projection" tabIndex={0}>
      <table className="w-full min-w-[32rem] table-fixed border-collapse text-meta">
        <thead>
          <tr>
            <th scope="col" className="sticky left-0 z-20 w-24 border-b border-r border-line-strong bg-surface px-3 pb-2 pt-2.5 text-left align-bottom font-semibold text-ink-3">Season</th>
            <th scope="col" className="w-20 border-b border-line-strong px-2 pb-2 pt-2.5 text-right align-bottom font-semibold leading-tight text-balance text-ink-3">Payroll</th>
            {metrics.map(metric => <th key={metric.label} scope="col" className="border-b border-line-strong px-2 pb-2 pt-2.5 text-right align-bottom font-semibold leading-tight text-balance text-ink-3">{metric.label}</th>)}
            <th scope="col" className="w-14 border-b border-line-strong px-1.5 pb-2 pt-2.5 text-right align-bottom font-semibold leading-tight text-balance text-ink-3">Roster</th>
          </tr>
        </thead>
        <tbody>
          {seasons.map((season, seasonIndex) => {
            const hasLines = Boolean(season.lines);
            const rosterAvailable = Number.isFinite(season.roster_after);
            return <tr key={`${seasonLabel(season)}-${seasonIndex}`}>
              <th scope="row" className="sticky left-0 z-10 border-t border-r border-line bg-surface px-3 py-2 text-left align-middle">
                <span className="block font-head text-ui font-semibold tracking-[-0.01em] text-ink">{seasonLabel(season)}</span>
                <span className="mt-0.5 block whitespace-nowrap text-meta text-ink-3">{seasonLinesLabel(season)}</span>
              </th>
              <td className="whitespace-nowrap border-t border-line px-2 py-2 text-right align-middle font-head text-ui font-semibold tabular-nums tracking-[-0.01em] text-ink"><QualifiedAmount text={moneyText(season.pay_after)} /></td>
              {hasLines ? metrics.map(metric => {
                const tone = metric.tone?.(season) ?? "text-ink-2";
                return <td key={metric.label} className={`whitespace-nowrap border-t border-line px-2 py-2 text-right align-middle tabular-nums ${tone}`}><QualifiedAmount text={metric.value(season)} /></td>;
              }) : metrics.map(metric => <td key={metric.label} className="whitespace-nowrap border-t border-line px-2 py-2 text-right align-middle tabular-nums text-ink-3">–</td>)}
              <td className={`whitespace-nowrap border-t border-line px-1.5 py-2 text-right align-middle tabular-nums ${rosterAvailable ? "text-ink" : "text-ink-3"}`}>{rosterAvailable ? String(season.roster_after) : "–"}</td>
            </tr>;
          })}
        </tbody>
      </table>
    </div>
  </div>;
}
