"use client";

import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { playerInitials } from "@/lib/player-initials";
import { formatMoney, type ProjectionSeason } from "@/lib/planner";
import { exactnessLabel } from "@/lib/contract-labels";
import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { DataBarScale, type DataBarDomain } from "@/components/ds/DataBar";

export const BASE_SEASON = "2026-27";

export const EXCEPTIONS = ["cap_room", "ntmle", "tmle", "bae", "room_exception", "minimum", "bird"] as const;

const EXCEPTION_LABELS: Record<string, string> = {
  cap_room: "cap room",
  ntmle: "non-taxpayer MLE",
  tmle: "taxpayer MLE",
  bae: "bi-annual exception",
  room_exception: "room exception",
  minimum: "minimum exception",
  bird: "Bird rights",
};

export function exceptionLabel(exception: string): string {
  return EXCEPTION_LABELS[exception] ?? exception.replace(/_/g, " ");
}

function hardCapLabel(hardCap: string): string {
  const normalized = hardCap.replace(/_/g, " ");
  if (normalized === "first apron" || normalized === "apron 1") return "first apron";
  if (normalized === "second apron" || normalized === "apron 2") return "second apron";
  return normalized;
}

export function PlayerIdentity({ name, team, playerIds }: { name: string; team: string; playerIds: Record<string, number> }) {
  const headshot = playerHeadshotUrl(playerIds[name.trim().toLowerCase()]);
  const color = teamColor(team);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span
        className="relative flex h-[20px] w-[27px] shrink-0 items-center justify-center overflow-hidden rounded bg-surface-2"
        style={color ? { backgroundColor: `color-mix(in srgb, ${color} 20%, var(--surface-2))` } : undefined}
        aria-hidden="true"
      >
        <span className="font-bold tracking-[0.02em] text-ink-2" style={{ fontSize: "9px" }}>{playerInitials(name)}</span>
        {headshot ? (
          <img
            src={headshot}
            alt=""
            loading="lazy"
            width={27}
            height={20}
            className="absolute inset-0 h-full w-full object-cover object-top"
            onError={(e) => {
              (e.target as HTMLImageElement).style.display = "none";
            }}
          />
        ) : null}
      </span>
      <span className="min-w-0 truncate">{name}</span>
    </span>
  );
}

const clampPercent = (value: number) => Math.min(100, Math.max(0, value));

const LINE_TICKS = [
  { key: "cap" as const, name: "cap", color: "var(--ink-2)" },
  { key: "tax" as const, name: "tax", color: "var(--accent)" },
  { key: "apron1" as const, name: "apron 1", color: "var(--orange)" },
  { key: "apron2" as const, name: "apron 2", color: "var(--red)" },
];

function PayrollThresholdBar({ block, domain, className = "" }: { block: ProjectionSeason; domain: DataBarDomain; className?: string }) {
  const lines = block.lines;
  if (!lines) return null;
  const span = domain[1] - domain[0];
  if (!Number.isFinite(span) || span <= 0) return null;
  const pos = (value: number) => clampPercent(((value - domain[0]) / span) * 100);
  const payPos = pos(block.pay_after);
  const capPos = pos(lines.cap);
  const violation = Boolean(block.hard_cap_violation) || block.pay_after > lines.apron2;
  const overCapWidth = Math.max(0, payPos - capPos);
  const underCapWidth = payPos - overCapWidth;
  const overageColor = violation ? "var(--red)" : "var(--orange)";
  const ticks = LINE_TICKS.map((tick) => ({ ...tick, value: lines[tick.key] })).filter((tick) => Number.isFinite(tick.value));
  return (
    <div className={`flex min-w-0 flex-col self-center ${className}`}>
      <span
        className="relative block h-3 bg-inset"
        role="meter"
        aria-label={`${block.season} payroll of ${formatMoney(block.pay_after)} against the ${formatMoney(lines.cap)} salary cap, ${formatMoney(lines.tax)} tax line, ${formatMoney(lines.apron1)} first apron and ${formatMoney(lines.apron2)} second apron on a shared scale of $0 to ${formatMoney(domain[1])}`}
        aria-valuemin={domain[0]}
        aria-valuemax={domain[1]}
        aria-valuenow={Math.min(domain[1], Math.max(domain[0], block.pay_after))}
      >
        {underCapWidth > 0 && (
          <span
            className="absolute inset-y-0 left-0"
            style={{
              width: `${underCapWidth}%`,
              backgroundColor: `color-mix(in srgb, var(--ink) 70%, transparent)`,
            }}
          />
        )}
        {overCapWidth > 0 && (
          <span
            className="absolute inset-y-0"
            style={{
              left: `${capPos}%`,
              width: `${overCapWidth}%`,
              backgroundColor: `color-mix(in srgb, ${overageColor} 75%, transparent)`,
            }}
          />
        )}
        {ticks.map((tick) => (
          <span
            key={tick.key}
            className="absolute -inset-y-[4px] w-[2px] -translate-x-1/2"
            style={{ left: `${pos(tick.value)}%`, backgroundColor: tick.color, boxShadow: "0 0 0 1px var(--surface)" }}
          />
        ))}
        {payPos > 0 && payPos < 100 && (
          <span className="absolute inset-y-0 w-px bg-ink" style={{ left: `${payPos}%` }} aria-hidden="true" />
        )}
      </span>
    </div>
  );
}

function PayrollThresholdLegend({ blocks }: { blocks: ProjectionSeason[] }) {
  const linedBlocks = blocks.filter((block): block is ProjectionSeason & { lines: NonNullable<ProjectionSeason["lines"]> } => block.lines != null);
  return (
    <div className="min-w-0 text-meta leading-tight">
      <table className="w-fit border-collapse">
        <thead>
          <tr>
            <th scope="col" className="pr-4 text-left font-semibold text-ink-3">
              cap lines
            </th>
            {linedBlocks.map((block) => (
              <th key={block.season} scope="col" className="px-3 pb-1 text-right font-semibold text-ink-3">
                {block.season}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {LINE_TICKS.map((tick) => (
            <tr key={tick.key}>
              <th scope="row" className="pr-4 pt-1.5 text-left font-semibold text-ink-2">
                <span className="flex items-center gap-1.5">
                  <span className="h-3 w-[2px] shrink-0" style={{ backgroundColor: tick.color, boxShadow: "0 0 0 1px var(--surface)" }} aria-hidden="true" />
                  {tick.name}
                </span>
              </th>
              {linedBlocks.map((block) => (
                <td key={block.season} className="px-3 pt-1.5 text-right font-semibold tabular-nums text-ink">
                  {formatMoney(block.lines[tick.key])}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function BeyondCoverageContinuation({ blocks }: { blocks: ProjectionSeason[] }) {
  const disclosures = [...new Set(blocks.map((block) => block.coverage_disclosure).filter((d): d is string => Boolean(d)))];
  return (
    <div
      className="flex min-h-8 w-fit max-w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-[var(--radius-control)] border border-dashed border-line/70 px-3 py-1.5"
      title={disclosures.join("\n") || undefined}
    >
      <span className="text-meta font-semibold text-ink-3">Beyond coverage</span>
      <span className="flex items-center divide-x divide-line/70">
        {blocks.map((block) => (
          <span key={block.season} className="flex items-baseline gap-2 whitespace-nowrap px-3 tabular-nums first:pl-0 last:pr-0">
            <span className="text-meta font-semibold text-ink-3">{block.season}</span>
            <span className="text-ui font-semibold text-ink">{formatMoney(block.pay_after)}</span>
          </span>
        ))}
      </span>
      <span className="text-meta text-ink-3">Line math unavailable beyond projection coverage</span>
    </div>
  );
}

function SeasonSummary({ block, domain, separator }: { block: ProjectionSeason; domain: DataBarDomain; separator?: boolean }) {
  const over = (block.cap_room ?? 0) < 0;
  const violation = Boolean(block.hard_cap_violation) || (block.lines != null && block.pay_after > block.lines.apron2);
  return (
    <div className={`min-w-0 ${separator ? "border-t border-line/70 pt-3" : ""}`}>
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
        <h2 className="font-head text-body font-bold tracking-tight text-ink">
          {block.season}
          {block.lines_projected ? <span className="font-normal text-ink-3"> · projected</span> : null}
        </h2>
        <p className="font-head text-title font-bold tracking-tight tabular-nums text-ink">{formatMoney(block.pay_after)}</p>
        <span className={`whitespace-nowrap text-ui font-semibold ${violation ? "text-red" : over ? "text-orange" : "text-ink-2"}`}>
          {over ? `${formatMoney(Math.abs(block.cap_room ?? 0))} over the cap` : `${formatMoney(block.cap_room ?? 0)} room`}
        </span>
      </div>
      <div>
        <div className="mt-1.5 flex flex-wrap gap-1">
          {block.hard_cap && <span className="rounded bg-orange-tint px-1.5 py-0.5 text-meta font-bold text-orange">hard-capped at the {hardCapLabel(block.hard_cap)}</span>}
          {(block.exception_usage ?? []).map((ex) => (
            <span key={ex} className="rounded bg-surface-2 px-1.5 py-0.5 text-meta font-bold text-ink-2">
              {exceptionLabel(ex)}
            </span>
          ))}
          {(block.trade_exceptions ?? []).map((tpe, i) => (
            <span key={`tpe-${i}`} title={tpe.note} className={`rounded px-1.5 py-0.5 text-meta font-bold ${tpe.status === "active" ? "bg-surface-2 text-ink-2" : "bg-surface-2/50 text-ink-3 line-through"}`}>
              TPE ${(tpe.amount / 1_000_000).toFixed(1)}M · {exactnessLabel(tpe.exactness)}
            </span>
          ))}
        </div>
        {block.hard_cap_violation && <p className="mt-1.5 text-meta leading-[1.5] text-red">{block.hard_cap_violation}</p>}
        {(block.ordering_notes ?? []).map((note, i) => (
          <p key={i} className="mt-1.5 text-meta leading-[1.5] text-orange">
            {note}
          </p>
        ))}
      </div>
      <PayrollThresholdBar block={block} domain={domain} className="mt-2" />
    </div>
  );
}

export function SeasonSummaries({ covered, beyond, domain }: { covered: ProjectionSeason[]; beyond: ProjectionSeason[]; domain: DataBarDomain }) {
  return (
    <div className="mt-4 rounded-control bg-surface px-4 py-3 shadow-hairline">
      <div className="flex min-w-0 flex-col gap-3">
        {covered.map((block, index) => (
          <SeasonSummary key={block.season} block={block} domain={domain} separator={index > 0} />
        ))}
        {covered.length > 0 && (
          <div className="min-w-0">
            <DataBarScale domain={domain} format={formatMoney} className="min-w-0 [&>span]:text-ink-2" />
          </div>
        )}
        {covered.length > 0 && (
          <div className="min-w-0">
            <div className="flex flex-wrap items-end gap-x-8 gap-y-2">
              <PayrollThresholdLegend blocks={covered} />
              <div className="flex items-center gap-x-4 pb-0.5 text-meta text-ink-2">
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-3 shrink-0" style={{ backgroundColor: "color-mix(in srgb, var(--ink) 70%, transparent)" }} aria-hidden="true" />
                  payroll
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="h-2.5 w-3 shrink-0" style={{ backgroundColor: "color-mix(in srgb, var(--orange) 75%, transparent)" }} aria-hidden="true" />
                  over the cap
                </span>
              </div>
            </div>
          </div>
        )}
        {beyond.length > 0 && <BeyondCoverageContinuation blocks={beyond} />}
      </div>
    </div>
  );
}

export function moveLabel(move: ScenarioMove): string {
  if (move.label) return move.label;
  if (move.kind === "waive") return `Waive ${move.player ?? ""}${move.stretch ? " (stretch)" : ""}`.trim();
  if (move.kind === "option_decision") return `${move.exercise ? "Exercise" : "Decline"} option · ${move.player ?? ""}`;
  if (move.kind === "extend") return `Extend ${move.player ?? ""} · ${move.years ?? 1}yr`;
  if (move.kind === "renounce") return `Renounce ${move.player ?? ""} · cap hold released`;
  if (move.kind === "signing") return `Sign ${move.player ?? move.label ?? "free agent"}`;
  if (move.kind === "trade_out") return `Trade out ${move.player ?? ""}`;
  if (move.kind === "trade_in") return `Trade in ${move.player ?? ""}`;
  return move.kind;
}
