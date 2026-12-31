"use client";

import { WarningIcon, ArrowRightIcon } from "@phosphor-icons/react";
import { StatusPill } from "@/components/ds/StatusPill";
import { tradePayrollAfter, tradeVerdictLabel } from "@/lib/trade-terms";
import type {
  TradeVerdictArtifactPayload,
  TradeVerdictCapLinesPayload,
  TradeVerdictDecisiveMarginPayload,
  TradeVerdictHardCapLinePayload,
  TradeVerdictPlayerSalaryPayload,
  TradeVerdictTeamPayload,
} from "@/lib/dime-stream";

function money(value: number | undefined): string {
  if (value === undefined) return "-";
  const rendered = `$${Math.abs(value).toLocaleString("en-US")}`;
  return value < 0 ? `−${rendered}` : rendered;
}

function marginCopy(value: number): string {
  if (value < 0) return `${money(Math.abs(value))} over`;
  if (value > 0) return `${money(value)} room`;
  return "exactly at the line";
}

function pickLabel(pick: { year: number; round: number; swap?: boolean; protection?: string }): string {
  const round = pick.round === 1 ? "1st" : pick.round === 2 ? "2nd" : `R${pick.round}`;
  return `${pick.year} ${round}${pick.swap ? " swap" : ""}${pick.protection ? ` (${pick.protection})` : ""}`;
}

function assetLine(
  players: string[],
  picks: { year: number; round: number; swap?: boolean; protection?: string }[] | undefined,
  details?: TradeVerdictPlayerSalaryPayload[],
): string {
  const parts = players.map((player, index) => {
    const detail = details?.length === players.length
      ? details[index]
      : details?.find(row => row.player.trim().toLowerCase() === player.trim().toLowerCase());
    if (!detail) return player;
    const kicker = detail.tradeKickerAmount ? `, incl. ${money(detail.tradeKickerAmount)} kicker` : "";
    return `${player} (${money(detail.salary)}${kicker})`;
  });
  if (picks) parts.push(...picks.map(pickLabel));
  return parts.length ? parts.join(", ") : "-";
}

function MarginValue({ label, value, detail, tone }: { label: string; value: number; detail?: string; tone?: "red" }) {
  return (
    <div className="min-w-0">
      <dt className="text-meta text-ink-3">{label}</dt>
      <dd className={`mt-0 break-words tabular-nums text-ui font-bold ${tone === "red" ? "text-red" : "text-ink"}`}>
        {money(value)}{detail ? ` ${detail}` : ""}
      </dd>
    </div>
  );
}

function DecisiveMarginPanel({ margin }: { margin: TradeVerdictDecisiveMarginPayload }) {
  const hardCap = margin.payrollAfter !== undefined && margin.line !== undefined;
  const base = hardCap ? margin.payrollAfter : margin.incoming;
  const line = hardCap ? margin.line : margin.allowedIncoming;
  const baseLabel = hardCap ? "Post-trade payroll" : "Incoming salary";
  const ruleLine = hardCap && margin.rule.endsWith(" hard cap") ? margin.rule.slice(0, -" hard cap".length) : margin.rule;
  const lineLabel = hardCap ? ruleLine : "Allowed incoming";
  const constraint = hardCap ? margin.rule : "the salary-matching ceiling";
  const over = margin.margin < 0;
  const atLine = margin.margin === 0;
  const headline = atLine
    ? `${margin.team} lands exactly on ${constraint}`
    : over
      ? `${margin.team} is ${money(Math.abs(margin.margin))} over ${constraint}`
      : `${margin.team} is ${money(margin.margin)} inside ${constraint}`;
  return (
    <section aria-label="Decisive trade margin" className="mb-6">
      <p className="text-meta text-ink-3">Decisive margin</p>
      <p className={`mt-1 break-words text-body font-bold tracking-tight ${over ? "text-red" : "text-ink"}`}>{headline}</p>
      {base !== undefined && line !== undefined && (
        <dl className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
          <MarginValue label={baseLabel} value={base} />
          <MarginValue label={lineLabel} value={line} />
          <MarginValue label="Margin" value={Math.abs(margin.margin)} detail={margin.margin < 0 ? "over" : margin.margin > 0 ? "room" : "even"} tone={over ? "red" : undefined} />
        </dl>
      )}
      {margin.causes && margin.causes.length > 0 && (
        <p className="mt-3 break-words text-meta leading-relaxed text-ink-3">
          {`Hard-cap chain: ${margin.causes.join(" + ")} → ${ruleLine}`}
        </p>
      )}
    </section>
  );
}

function CapLinesStrip({ lines }: { lines: TradeVerdictCapLinesPayload }) {
  const entries = [
    ["Cap", lines.cap],
    ["Luxury tax", lines.tax],
    ["First apron", lines.apron1],
    ["Second apron", lines.apron2],
  ] as const;
  const caption = [lines.season, lines.source, lines.projected === true ? "projected" : lines.projected === false ? "exact" : undefined].filter(Boolean).join(", ");
  return (
    <section aria-label="Cap lines" className="mb-4">
      <div className="mb-2 flex flex-wrap items-baseline gap-x-2">
        <h4 className="text-meta font-bold text-ink-2">Cap lines</h4>
        {caption && <p className="break-words text-meta text-ink-3">{caption}</p>}
      </div>
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        {entries.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-meta text-ink-3">{label}</dt>
            <dd className="mt-0 break-words tabular-nums text-ui font-bold text-ink">{money(value)}</dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

function HardCapLineBlock({ team, line }: { team: TradeVerdictTeamPayload; line: TradeVerdictHardCapLinePayload }) {
  const over = line.violated || (line.room !== null && line.room < 0);
  return (
    <div className="mt-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-meta font-bold text-ink-2">{`${line.apron} hard cap`}</p>
        <p className={`tabular-nums text-meta font-bold ${over ? "text-red" : "text-ink"}`}>{line.room === null ? `Room at most ${money(line.room_upper_bound)}` : marginCopy(line.room)}</p>
      </div>
      {team.payrollAfter !== undefined && (
        <p className="mt-2 break-words tabular-nums text-ui text-ink-2">
          {`${tradePayrollAfter(team)} post-trade payroll vs ${money(line.amount)} ${line.apron}`}
        </p>
      )}
      {line.causes && line.causes.length > 0 && (
        <p className="mt-2 break-words text-meta leading-relaxed text-ink-3">
          {`Hard-cap chain: ${line.causes.join(" + ")} → ${line.apron}`}
        </p>
      )}
    </div>
  );
}

function TeamPanel({ team }: { team: TradeVerdictTeamPayload }) {
  const flags = [
    team.overApron2 ? "over second apron" : undefined,
    team.overApron1 && !team.overApron2 ? "over first apron" : undefined,
    team.aggregates ? "aggregates" : undefined,
  ].filter(Boolean) as string[];
  return (
    <div className="min-w-0 flex-1 sm:min-w-[260px]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 className="min-w-0 break-words text-body font-bold tracking-tight text-ink [overflow-wrap:anywhere]">{team.team}</h4>
        {team.hardCap ? (
          <StatusPill tone="orange" dot={false} className="h-auto min-h-6 min-w-0 max-w-full leading-normal"><span className="min-w-0 break-words [overflow-wrap:anywhere]">{`hard-cap: ${team.hardCap}`}</span></StatusPill>
        ) : null}
      </div>
      {flags.length > 0 && <p className="mt-1 text-meta text-ink-3">{flags.join(", ")}</p>}
      <dl className="mt-3 space-y-3 text-ui">
        <div>
          <dt className="text-meta text-ink-3">Out</dt>
          <dd className="mt-0 break-words text-ink">{assetLine(team.playersOut, team.picksOut, team.playersOutDetail)}</dd>
          <dd className="break-words tabular-nums text-ink-2">
            {money(team.outgoing)}{team.outgoing !== undefined ? " total" : ""}
            {team.outgoingMatching !== undefined && team.outgoingMatching !== team.outgoing ? `, ${money(team.outgoingMatching)} counts for matching` : ""}
          </dd>
        </div>
        <div>
          <dt className="text-meta text-ink-3">In</dt>
          <dd className="mt-0 break-words text-ink">{assetLine(team.playersIn, team.picksIn, team.playersInDetail)}</dd>
          <dd className="tabular-nums text-ink-2">{money(team.incoming)}{team.incoming !== undefined ? " total" : ""}</dd>
        </div>
        {(team.payrollBefore !== undefined || team.payrollAfter !== undefined) && (
          <div>
            <dt className="text-meta text-ink-3">Payroll</dt>
            <dd className="mt-0 flex flex-wrap items-center gap-2 tabular-nums text-ink-2">
              {money(team.payrollBefore)}
              {team.payrollAfter !== undefined && team.payrollAfter !== team.payrollBefore && (
                <>
                  <ArrowRightIcon size={16} aria-hidden="true" className="text-ink-3" />
                  {tradePayrollAfter(team)}
                </>
              )}
            </dd>
          </div>
        )}
        {team.allowedIncoming !== undefined && (
          <div>
            <dt className="text-meta text-ink-3">Salary matching</dt>
            <dd className="mt-0 break-words tabular-nums text-ink-2">
              {`${money(team.incoming)} incoming vs ${money(team.allowedIncoming)} allowed`}
            </dd>
            {team.matchingMargin != null && (
              <dd className={`mt-0 tabular-nums text-meta font-bold ${team.matchingMargin < 0 ? "text-red" : "text-ink"}`}>
                {marginCopy(team.matchingMargin)}
              </dd>
            )}
          </div>
        )}
      </dl>
      {team.hardCapLines?.map((line, index) => (
        <HardCapLineBlock key={`${line.apron}-${index}`} team={team} line={line} />
      ))}
      {team.matchRule && <p className="mt-3 break-words pt-2 text-meta leading-relaxed text-ink-3 [overflow-wrap:anywhere]">{team.matchRule}</p>}
      {team.tpeCreation && (
        <p className="mt-2 break-words text-meta leading-relaxed text-ink-2">
          {`Creates a ${money(team.tpeCreation.amount)} trade exception`}{team.tpeCreation.condition ? " if executed non-simultaneously" : ""}
        </p>
      )}
    </div>
  );
}

export default function ArtifactTradeVerdict({ artifact }: { artifact: TradeVerdictArtifactPayload }) {
  return (
    <div className="p-3">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <StatusPill tone={artifact.legal === null ? "neutral" : artifact.legal ? "green" : "red"}>
          {tradeVerdictLabel(artifact)}
        </StatusPill>
        <span className="text-meta text-ink-3">
          {artifact.evaluationTool ? "salary-matching evaluation" : "evaluator verdict"}
          {artifact.provenance?.season ? `, ${artifact.provenance.season}` : ""}
        </span>
      </div>
      {artifact.decisiveMargin && <DecisiveMarginPanel margin={artifact.decisiveMargin} />}
      {artifact.capLines && <CapLinesStrip lines={artifact.capLines} />}
      {artifact.issues && artifact.issues.length > 0 && (
        <ul className="mb-4 space-y-2 pt-3">
          {artifact.issues.map((issue, index) => (
            <li key={index} className="flex items-start gap-2 text-ui leading-relaxed text-ink">
              <WarningIcon size={16} aria-hidden="true" className="mt-0 shrink-0 text-red" />
              <span className="min-w-0 break-words">{issue}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-6 sm:flex-row sm:flex-wrap sm:gap-x-8">
        {artifact.teams.map((team, index) => (
          <TeamPanel key={`${team.team}-${index}`} team={team} />
        ))}
      </div>
      {artifact.checks && artifact.checks.length > 0 && (
        <dl className="mt-4 space-y-2 pt-3">
          {artifact.checks.map((check, index) => (
            <div key={index} className="flex flex-wrap items-baseline gap-x-2 text-meta">
              <dt className="min-w-0 break-words font-bold text-ink-2 [overflow-wrap:anywhere]">{check.rule}</dt>
              {check.note && <dd className="min-w-0 flex-1 break-words text-ink-3">{check.note}</dd>}
            </div>
          ))}
        </dl>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 pt-3">
        <p className="text-meta text-ink-3">
          The verdict is the evaluator&apos;s, resolved server-side. Estimate only; confirm with a cap specialist.
        </p>
      </div>
    </div>
  );
}
