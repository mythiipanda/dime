"use client";

import { useEffect, useState, type ReactNode } from "react";
import * as RadioGroup from "@radix-ui/react-radio-group";
import { InfoIcon } from "@phosphor-icons/react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ds/Skeleton";
import { DataBar } from "@/components/ds/DataBar";
import { AskAction } from "../AskAction";
import { ErrorSurface } from "@/components/shell/ErrorSurface";
import { DataState } from "@/components/ds/DataState";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { avatarInitials } from "@/lib/player-initials";
import { formatSignedNumber } from "@/lib/numeric-semantics";
import { ImpactEvidence, scoreSigma } from "./awards-impact";
import { WinnerHistory, type WinnerReference } from "./awards-winners";
import { ContinuationFade, useScrollContinuation } from "../scroll-continuation";

type Driver = { stat: string; value: number; z: number };
export type Candidate = {
  rank: number;
  player: string;
  team: string;
  player_id?: number | null;
  score: number;
  drivers: Driver[];
  case_for: string;
  case_against: string;
  minutes?: number | null;
  floorprint?: number | null;
  floorprint_offense?: number | null;
  floorprint_defense?: number | null;
  floorprint_box?: number | null;
  floorprint_lineup?: number | null;
  lineup_reliability?: number | null;
  lineup_component_source?: string | null;
};
type AwardBoard = {
  award: string;
  ok: boolean;
  error?: string | null;
  state?: string | null;
  season?: string | null;
  caveat?: string | null;
  candidates: Candidate[];
};
type AwardsResponse = {
  ok: boolean;
  season?: string;
  awards?: AwardBoard[];
  error?: string;
};
type AwardResultRow = {
  SEASON?: string;
  AWARD?: string;
  RANK?: number | null;
  PLAYER?: string | null;
  AWARD_SHARE?: number | null;
  VOTES_FIRST?: number | null;
  _source?: string | null;
};
type AwardTableResponse = {
  ok?: boolean;
  rows?: AwardResultRow[];
};

const AWARD_LABELS: Record<string, string> = {
  MVP: "MVP",
  DPOY: "DPOY",
  ROY: "Rookie of the Year",
  "6MOY": "Sixth Man",
  MIP: "Most Improved",
};

function priorSeasonSlugs(season: string, count: number): string[] {
  const start = Number.parseInt(season.slice(0, 4), 10);
  if (!Number.isFinite(start)) return [];
  return Array.from({ length: count }, (_, index) => {
    const year = start - index - 1;
    return `${year}-${String((year + 1) % 100).padStart(2, "0")}`;
  });
}

type CaseFragment = {
  stat: string;
  value?: number | string;
  qualifier: string;
  detail?: string;
};

function parseCaseFor(text: string): CaseFragment | null {
  const poolLeader = text.match(/^leads the pool in (.+?) at (.+)$/);
  if (poolLeader) return { stat: poolLeader[1], value: poolLeader[2], qualifier: "best in pool" };
  const edge = text.match(/^strongest edge is (.+?) at (.+?) \(z [^)]+\)$/);
  if (edge) return { stat: edge[1], value: edge[2], qualifier: "strongest edge" };
  return null;
}

function parseCaseAgainst(text: string): CaseFragment | null {
  const average = text.match(/^no clear weakness - closest to the pool average in (.+?) \((.+)\)$/);
  if (average) return { stat: average[1], value: average[2], qualifier: "nearest pool average" };
  const weakest = text.match(/^weakest edge is (.+?) \((.+?) vs pool avg (.+)\)$/);
  if (weakest) return { stat: weakest[1], value: weakest[2], qualifier: "weakest edge", detail: weakest[3] };
  return null;
}

const STAT_DISPLAY_LABELS: Record<string, string> = {
  "ppg": "PPG",
  "apg": "APG",
  "rpg": "RPG",
  "bpg": "BPG",
  "spg": "SPG",
  "dreb/g": "DREB/G",
  "eff/g": "EFF/G",
  "ts%": "TS%",
  "net rating": "NET RTG",
  "def rating": "DEF RTG",
  "defensive rating": "DEF RTG",
  "team win%": "WIN%",
  "opp ppg": "OPP PPG",
  "ppg jump": "ΔPPG",
  "eff/g jump": "ΔEFF/G",
  "apg jump": "ΔAPG",
  "rpg jump": "ΔRPG",
};

function displayStatLabel(stat: string): string {
  const key = stat.trim().toLowerCase();
  const known = STAT_DISPLAY_LABELS[key];
  if (known) return known;
  return stat.trim().split(/\s+/).map((token) => token.endsWith("%") ? token.toUpperCase() : token.length > 0 ? token[0].toUpperCase() + token.slice(1) : token).join(" ");
}

function formatMetricValue(stat: string, rawValue: number | string): string {
  const numeric = typeof rawValue === "number" ? rawValue : Number.parseFloat(rawValue);
  if (!Number.isFinite(numeric)) return String(rawValue);
  const percent = stat.trimEnd().endsWith("%");
  const scaled = percent && Math.abs(numeric) <= 1 ? numeric * 100 : numeric;
  const key = stat.trim().toLowerCase();
  if (key === "net rating" || key.includes("jump")) return `${formatSignedNumber(scaled, 1)}${percent ? "%" : ""}`;
  return `${scaled.toFixed(1)}${percent ? "%" : ""}`;
}

function PlayerAvatar({ playerId, name, size }: { playerId?: number | null; name: string; size: number }) {
  const [failed, setFailed] = useState(false);
  const url = playerHeadshotUrl(playerId);
  const px = `${size}px`;
  if (!url || failed) {
    const initials = avatarInitials(name);
    return (
      <span
        aria-hidden="true"
        className="flex shrink-0 items-center justify-center rounded-full bg-inset font-semibold text-ink-2 shadow-hairline"
        style={{
          width: px,
          height: px,
          fontSize: `${Math.round(size * 0.34)}px`,
        }}
      >
        {initials}
      </span>
    );
  }
  return (
    <span
      aria-hidden="true"
      className="isolate block shrink-0 overflow-hidden rounded-full bg-inset shadow-hairline"
      style={{ width: px, height: px }}
    >
      <img
        src={url}
        alt=""
        loading="lazy"
        width={size}
        height={size}
        className="block h-full w-full object-cover object-top"
        onError={() => setFailed(true)}
      />
    </span>
  );
}

function TeamTag({ team }: { team: string }) {
  const color = teamColor(team);
  return (
    <span className="inline-flex shrink-0 items-center gap-1.5 align-middle text-meta font-normal text-ink-2">
      {color ? (
        <span
          className="inline-block h-2 w-2 shrink-0 rounded-full"
          style={{ backgroundColor: `color-mix(in srgb, ${color} 62%, var(--ink))` }}
          aria-hidden="true"
        />
      ) : null}
      {team}
    </span>
  );
}

function PlayerTeamLine({ candidate, leader = false }: { candidate: Candidate; leader?: boolean }) {
  return (
    <span
      className="block min-w-0 whitespace-normal leading-snug [overflow-wrap:anywhere]"
      title={`${candidate.player} · ${candidate.team}`}
    >
      <span
        className={leader
          ? "block whitespace-normal font-head text-lg font-bold leading-tight tracking-tight text-ink lg:text-xl"
          : "block whitespace-normal font-semibold leading-snug text-body text-ink"}
      >
        {candidate.player}
      </span>
      <span className="mt-0.5 block">
        <TeamTag team={candidate.team} />
      </span>
    </span>
  );
}

function scorePresentation(candidates: Candidate[]): {
  rankFor: (candidate: Candidate) => number;
  tied: (candidate: Candidate) => boolean;
} {
  const bestRankByScore = new Map<number, number>();
  const countByScore = new Map<number, number>();
  for (const candidate of candidates) {
    const best = bestRankByScore.get(candidate.score);
    bestRankByScore.set(candidate.score, best === undefined ? candidate.rank : Math.min(best, candidate.rank));
    countByScore.set(candidate.score, (countByScore.get(candidate.score) ?? 0) + 1);
  }
  return {
    rankFor: (candidate) => bestRankByScore.get(candidate.score) ?? candidate.rank,
    tied: (candidate) => (countByScore.get(candidate.score) ?? 0) > 1,
  };
}

function RankNumber({ rank, tied, leader }: { rank: number; tied?: boolean; leader?: boolean }) {
  return (
    <span className={leader ? "whitespace-nowrap text-data-lg font-bold leading-none tabular-nums text-accent-ink" : "whitespace-nowrap text-ui font-semibold leading-none tabular-nums text-ink"}>
      {tied ? `T-${rank}` : rank}
    </span>
  );
}

const LADDER_GRID_CASE = "lg:grid-cols-[1.75rem_3.5rem_minmax(15rem,19rem)_minmax(19rem,1fr)_9rem] xl:grid-cols-[1.75rem_3.5rem_minmax(16rem,19rem)_minmax(19rem,20rem)_minmax(9rem,13rem)_9rem]";
const LADDER_GRID_PLAIN = "lg:grid-cols-[1.75rem_3.5rem_minmax(16rem,19rem)_minmax(19rem,1fr)_9rem] xl:grid-cols-[1.75rem_3.5rem_minmax(16rem,19rem)_minmax(19rem,1fr)_9rem]";

function DriverMagnitude({ z, label }: { z: number; label: string }) {
  const direction = z === 0 ? "at" : z > 0 ? "above" : "below";
  return (
    <DataBar
      value={z}
      domain={[-3, 3]}
      signed
      tone="ink"
      trackless
      ariaLabel={`${label}: ${Math.abs(z).toFixed(1)} standard deviations ${direction} the field average`}
      className="w-full"
      trackClassName="h-3 min-w-0 overflow-hidden bg-line-strong"
      baselineClassName="bg-ink"
      barClassName={z >= 0 ? "bg-accent" : "bg-orange"}
    />
  );
}

function DriverUnit({ driver }: { driver: Driver }) {
  const label = displayStatLabel(driver.stat);
  const z = typeof driver.z === "number" && Number.isFinite(driver.z) ? driver.z : null;
  return (
    <span className="flex flex-col gap-1 whitespace-nowrap" aria-label={`${label} evidence`}>
      <span className="flex items-baseline gap-1.5">
        <span className="max-w-24 truncate text-meta leading-none text-ink-3">{label}</span>
        <span className="text-right tabular-nums text-ui leading-none text-ink">{formatMetricValue(driver.stat, driver.value)}</span>
      </span>
      <span className="flex w-16 min-w-0">{z !== null ? <DriverMagnitude z={z} label={label} /> : null}</span>
    </span>
  );
}

function caseQualifierLabel(qualifier: string): string {
  if (qualifier === "best in pool") return "Leads field";
  if (qualifier === "strongest edge") return "Strength";
  if (qualifier === "key driver") return "Strength";
  if (qualifier === "weakest edge") return "Concern";
  return qualifier;
}

function CaseFragmentView({ fragment, suppressValue = false }: { fragment: CaseFragment; suppressValue?: boolean }) {
  const value = fragment.value !== undefined ? formatMetricValue(fragment.stat, fragment.value) : undefined;
  const detail = fragment.detail !== undefined ? formatMetricValue(fragment.stat, fragment.detail) : undefined;
  if (!value && !detail) return null;
  if (fragment.qualifier === "nearest pool average") return null;
  return (
    <span className="flex min-w-0 flex-col whitespace-normal" style={{ wordSpacing: "0.14em" }}>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-1.5">
        <span className="shrink-0 text-ink-3">{caseQualifierLabel(fragment.qualifier)}:</span>
        <span className="min-w-0 font-medium tabular-nums text-ink">{displayStatLabel(fragment.stat)}{value && !suppressValue ? ` ${value}` : ""}</span>
      </span>
      {detail ? <span className="min-w-0 truncate text-ink-3">field average {detail}</span> : null}
    </span>
  );
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function humanizeFallbackCase(text: string): string {
  let cleaned = text
    .replace(/^leads the pool in /i, "Leads field in ")
    .replace(/^strongest edge is /i, "Strength ")
    .replace(/^weakest edge is /i, "Concern ")
    .replace(/\s*\(z [^)]+\)/i, "")
    .replace(/pool avg /gi, "field average ")
    .replace(/pool average /gi, "field average ")
    .replace(/\bpool\b/gi, "field");
  for (const [stat, label] of Object.entries(STAT_DISPLAY_LABELS)) {
    cleaned = cleaned.replace(new RegExp(`(^|\\s)${escapeRegExp(stat)}(?=\\s|$|[),.:;])`, "gi"), `$1${label}`);
  }
  return cleaned.length > 0 ? cleaned[0].toUpperCase() + cleaned.slice(1) : cleaned;
}

type CaseEdge =
  | { kind: "fragment"; fragment: CaseFragment }
  | { kind: "noise"; text: string };

function caseEdgeKey(edge: CaseEdge): string {
  return edge.kind === "fragment"
    ? `${edge.fragment.qualifier}:${edge.fragment.stat.trim().toLowerCase()}`
    : `noise:${edge.text.trim().toLowerCase()}`;
}

function finiteMetricInput(value: unknown): boolean {
  if (typeof value === "number") return Number.isFinite(value);
  return typeof value === "string" && value.trim().length > 0 && Number.isFinite(Number(value));
}

function candidateDrivers(candidate: Candidate): Driver[] {
  if (!Array.isArray(candidate.drivers)) return [];
  return candidate.drivers.filter((driver) =>
    driver
    && typeof driver.stat === "string"
    && driver.stat.trim().length > 0
    && finiteMetricInput(driver.value)
  );
}

function candidateEvidenceDrivers(candidate: Candidate): Driver[] {
  const uniqueDrivers: Driver[] = [];
  const seenStats = new Set<string>();
  for (const driver of candidateDrivers(candidate)) {
    const key = driver.stat.trim().toLowerCase();
    if (seenStats.has(key)) continue;
    seenStats.add(key);
    uniqueDrivers.push(driver);
  }
  return uniqueDrivers
    .sort((a, b) => (Number.isFinite(b.z) ? b.z : -Infinity) - (Number.isFinite(a.z) ? a.z : -Infinity))
    .slice(0, 3);
}

function evidenceStatKeys(candidate: Candidate): Set<string> {
  return new Set(candidateEvidenceDrivers(candidate).map((driver) => driver.stat.trim().toLowerCase()));
}

function hiddenDriverEdge(candidate: Candidate): CaseEdge | null {
  const visibleStats = evidenceStatKeys(candidate);
  for (const driver of candidateDrivers(candidate)) {
    if (!visibleStats.has(driver.stat.trim().toLowerCase())) {
      return { kind: "fragment", fragment: { stat: driver.stat, value: driver.value, qualifier: "key driver" } };
    }
  }
  return null;
}

function caseChoices(candidate: Candidate): CaseEdge[] {
  const visibleStats = evidenceStatKeys(candidate);
  const caseFor = typeof candidate.case_for === "string" ? candidate.case_for : "";
  const caseAgainst = typeof candidate.case_against === "string" ? candidate.case_against : "";
  const leaderStat = caseFor.match(/^leads the pool in (.+?) at /)?.[1];
  const averageStat = caseAgainst.match(/^no clear weakness - closest to the pool average in (.+?) \(/)?.[1];
  const repeatAverage = leaderStat !== undefined && leaderStat === averageStat;
  const parsedFor = caseFor ? parseCaseFor(caseFor) : null;
  const parsedAgainst = caseAgainst ? parseCaseAgainst(caseAgainst) : null;
  const noiseFor = caseFor && !parsedFor ? humanizeFallbackCase(caseFor) : "";
  const noiseAgainst = caseAgainst && !parsedAgainst && !repeatAverage ? humanizeFallbackCase(caseAgainst) : "";
  const choices: CaseEdge[] = [];
  const seen = new Set<string>();
  const add = (edge: CaseEdge | null) => {
    if (!edge) return;
    const key = caseEdgeKey(edge);
    if (seen.has(key)) return;
    seen.add(key);
    choices.push(edge);
  };
  if (parsedFor && !visibleStats.has(parsedFor.stat.trim().toLowerCase())) add({ kind: "fragment", fragment: parsedFor });
  if (parsedAgainst?.qualifier === "weakest edge") add({ kind: "fragment", fragment: parsedAgainst });
  if (noiseFor) add({ kind: "noise", text: noiseFor });
  if (noiseAgainst) add({ kind: "noise", text: noiseAgainst });
  add(hiddenDriverEdge(candidate));
  return choices;
}

function renderableCaseEdge(edge: CaseEdge | null | undefined): boolean {
  if (!edge) return false;
  if (edge.kind === "noise") return edge.text.trim().length > 0;
  const { fragment } = edge;
  if (fragment.qualifier === "nearest pool average") return false;
  return fragment.value !== undefined || fragment.detail !== undefined;
}

function selectCaseEdges(candidates: Candidate[]): Map<Candidate, CaseEdge> {
  const choicesByCandidate = new Map(candidates.map((candidate) => [candidate, caseChoices(candidate)]));
  const firstChoiceCounts = new Map<string, number>();
  for (const choices of choicesByCandidate.values()) {
    const first = choices[0];
    if (first) firstChoiceCounts.set(caseEdgeKey(first), (firstChoiceCounts.get(caseEdgeKey(first)) ?? 0) + 1);
  }
  const repeatedFirstChoices = new Set([...firstChoiceCounts].filter(([, count]) => count > 1).map(([key]) => key));
  const used = new Set<string>();
  const selected = new Map<Candidate, CaseEdge>();
  for (const [candidate, choices] of choicesByCandidate) {
    const edge = choices.find((choice) => {
      const key = caseEdgeKey(choice);
      return !used.has(key) && !repeatedFirstChoices.has(key);
    });
    if (!edge) continue;
    used.add(caseEdgeKey(edge));
    selected.set(candidate, edge);
  }
  return selected;
}

function CaseLine({ edge, candidate, caseColumn }: { edge: CaseEdge | null; candidate: Candidate; caseColumn: boolean }) {
  const placement = caseColumn
    ? "col-span-full row-start-3 lg:col-start-4 lg:col-end-6 lg:row-start-2 xl:col-start-5 xl:col-end-6 xl:row-start-1 xl:mt-0 xl:self-center"
    : "col-span-full row-start-3 lg:col-start-4 lg:col-end-6 lg:row-start-2";
  if (!edge || !renderableCaseEdge(edge)) {
    if (!caseColumn) return null;
    return (
      <div className={`max-xl:hidden ${placement}`}>
        <span aria-hidden="true" className="text-meta leading-4 text-ink-3">—</span>
        <span className="sr-only">No case beyond the visible drivers</span>
      </div>
    );
  }
  const visibleStats = evidenceStatKeys(candidate);
  return (
    <div className={`mt-0.5 flex min-w-0 whitespace-normal text-meta leading-4 text-ink-2 ${placement}`}>
      {edge.kind === "fragment" ? <CaseFragmentView fragment={edge.fragment} suppressValue={visibleStats.has(edge.fragment.stat.trim().toLowerCase())} /> : <span className="min-w-0 line-clamp-2">{edge.text}</span>}
    </div>
  );
}

function LadderRow({ candidate, leader, displayRank, tied, grid, caseColumn, caseEdge, floorprintMode }: {
  candidate: Candidate;
  leader?: boolean;
  displayRank?: number;
  tied?: boolean;
  grid: string;
  caseColumn: boolean;
  caseEdge: CaseEdge | null;
  floorprintMode: boolean;
}) {
  const evidence = candidateEvidenceDrivers(candidate);
  return (
    <div
      className={`grid ${leader ? "grid-cols-[1.75rem_3.5rem_minmax(0,1fr)_4.75rem]" : "grid-cols-[1.75rem_3rem_minmax(0,1fr)_4.75rem]"} items-center gap-x-2 px-1 transition-colors last:border-b-0 hover:bg-surface ${grid} lg:gap-x-3 ${leader ? "border-b-2 border-line-strong py-5 lg:py-7" : "border-b border-line py-3 lg:py-5"}`}
      aria-label={leader ? `${candidate.player} projection leader` : undefined}
    >
      <RankNumber rank={displayRank ?? candidate.rank} tied={tied} leader={leader} />
      <div className={caseColumn ? "lg:row-span-2 lg:self-center xl:row-span-1" : "lg:row-span-2 lg:self-center"}>
        <PlayerAvatar playerId={candidate.player_id} name={candidate.player} size={leader ? 56 : 40} />
      </div>
      <div className="min-w-0 lg:self-center">
        <PlayerTeamLine candidate={candidate} leader={leader} />
      </div>
      <div className={caseColumn
        ? "col-start-4 row-start-1 lg:col-start-5 lg:row-start-1 lg:self-center xl:col-start-6"
        : "col-start-4 row-start-1 lg:col-start-5 lg:row-start-1 lg:self-center"}>
        <ImpactEvidence candidate={candidate} leader={leader} floorprintMode={floorprintMode} />
      </div>
      <div className="col-span-full row-start-2 flex flex-wrap items-center gap-x-5 gap-y-2 pt-1.5 lg:col-span-1 lg:col-start-4 lg:row-start-1 lg:self-center lg:pt-0">
        {evidence.map((driver) => <DriverUnit key={`${driver.stat}-${driver.value}`} driver={driver} />)}
      </div>
      <CaseLine edge={caseEdge} candidate={candidate} caseColumn={caseColumn} />
    </div>
  );
}

function rankedCandidates(board: AwardBoard): Candidate[] {
  return [...board.candidates].sort((a, b) => a.rank - b.rank);
}

function raceIndexGroups(boards: AwardBoard[], activeAward: string): { board: AwardBoard; leader: Candidate }[] {
  return boards
    .filter((board) => board.award !== activeAward && board.ok && board.candidates.length > 0)
    .flatMap((board) => {
      const leader = rankedCandidates(board)[0];
      return leader ? [{ board, leader }] : [];
    });
}

function AwardRaceIndex({ groups }: { groups: { board: AwardBoard; leader: Candidate }[] }) {
  if (groups.length === 0) return null;
  return (
    <section aria-label="Other award races">
      <div className="flex items-baseline justify-between gap-3 px-1 pb-2">
        <h2 className="text-ui font-semibold leading-5 text-ink">Other award leaders</h2>
        <p className="shrink-0 text-meta leading-4 text-ink-3">Index vs field average</p>
      </div>
      <div className="grid grid-cols-2 gap-x-4 border-t border-line-strong lg:grid-cols-4">
        {groups.map(({ board, leader }) => (
          <div key={board.award} className="min-w-0 border-b border-line px-1 py-2.5">
            <span className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 truncate text-meta leading-4 text-ink-3">{AWARD_LABELS[board.award] ?? board.award}</span>
              <span className="shrink-0 text-right text-ui tabular-nums leading-tight text-ink-2">{scoreSigma(leader.score)}</span>
            </span>
            <span className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5">
              <span className="min-w-0 whitespace-normal font-medium leading-snug text-ui text-ink [overflow-wrap:anywhere]" title={`${leader.player} · ${leader.team}`}>{leader.player}</span>
              <TeamTag team={leader.team} />
            </span>
          </div>
        ))}
      </div>
    </section>
  );
}

function LadderInfoPopover() {
  return (
    <Popover>
      <PopoverTrigger
        aria-label="About the evidence bars and index"
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-ink-3 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent any-pointer-coarse:size-11"
      >
        <InfoIcon size={14} aria-hidden="true" />
      </PopoverTrigger>
      <PopoverContent align="end" className="text-meta leading-5">
        <p className="text-ink-2">
          Each bar measures how far that statistic sits from the field average, in standard deviations. Bars extend right above the field average and left below it, capped at 3σ.
        </p>
        <p className="text-ink-2">
          Each row shows up to three of the player's strongest statistical measures, ordered from strongest to weakest.
        </p>
        <p className="text-ink-2">
          Impact estimates how many points per 100 possessions a player adds relative to an average player, blending lineup outcomes with box-score and play-by-play evidence. Positive values are better on offense and defense; low-reliability rows lean more heavily on the box-score component.
        </p>
        <p className="text-ink-2">
          The award index combines these measures into one number, in standard deviations from the field average: beyond +1σ is a strong case, beyond +2σ a dominant one. Candidates with exactly equal index scores share a rank, marked with a T.
        </p>
      </PopoverContent>
    </Popover>
  );
}

function Board({ board }: { board: AwardBoard }) {
  if (!board.ok || board.candidates.length === 0) {
    return (
      <div className="rounded-card bg-surface px-4 py-2 shadow-hairline">
        <DataState tone={board.error && board.state !== "empty" ? "error" : "absent"} label={board.error || "No projection available for this award yet."} />
      </div>
    );
  }
  const ranked = rankedCandidates(board);
  const leader = ranked[0];
  const chase = ranked.slice(1);
  const presentation = scorePresentation(ranked);
  const caseEdges = selectCaseEdges(ranked);
  const casedRows = ranked.filter((candidate) => renderableCaseEdge(caseEdges.get(candidate))).length;
  const caseColumn = casedRows * 2 > ranked.length;
  const grid = caseColumn ? LADDER_GRID_CASE : LADDER_GRID_PLAIN;
  const floorprintMode = ranked.some((candidate) => typeof candidate.floorprint === "number" && Number.isFinite(candidate.floorprint));
  return (
    <div className="flex flex-col gap-3">
      {leader ? (
        <section aria-label="Award race ladder" className="relative min-w-0 border-y border-line lg:flex lg:w-full lg:flex-col">
          <div className={`hidden ${grid} items-end gap-x-3 border-b border-line-strong px-1 pb-1.5 pt-2 lg:grid`}>
            <span />
            <span />
            <span className="self-end text-meta font-bold text-ink-2">Player</span>
            <span className="self-end text-meta font-bold text-ink-2">Strongest evidence</span>
            {caseColumn ? <span className="max-xl:hidden self-end text-meta font-bold text-ink-2">Case</span> : null}
            <span className="flex min-w-0 items-center justify-end gap-1 self-end text-meta font-bold text-ink-2">
              Award index
              <LadderInfoPopover />
            </span>
          </div>
          <div className="flex items-center justify-end gap-1 px-1 py-0.5 lg:hidden">
            <span className="text-meta font-bold leading-4 text-ink-2">Award index</span>
            <LadderInfoPopover />
          </div>
          <LadderRow
            candidate={leader}
            leader
            displayRank={presentation.rankFor(leader)}
            tied={presentation.tied(leader)}
            grid={grid}
            caseColumn={caseColumn}
            caseEdge={caseEdges.get(leader) ?? null}
            floorprintMode={floorprintMode}
          />
          <section aria-label="Chase pack">
            {chase.map((candidate, index) => (
              <LadderRow
                key={`${candidate.player}-${candidate.team}-${candidate.rank}-${index}`}
                candidate={candidate}
                leader={candidate.score === leader.score}
                displayRank={presentation.rankFor(candidate)}
                tied={presentation.tied(candidate)}
                grid={grid}
                caseColumn={caseColumn}
                caseEdge={caseEdges.get(candidate) ?? null}
                floorprintMode={floorprintMode}
              />
            ))}
          </section>
        </section>
      ) : null}
      {board.caveat ? <p className="px-1 text-meta leading-5 text-ink-2">{board.caveat}</p> : null}
    </div>
  );
}

function numericTableValue(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) return value;
  if (typeof value === "string" && value.trim().length > 0) {
    const numeric = Number(value);
    if (Number.isFinite(numeric)) return numeric;
  }
  return null;
}

function useWinnerHistory(season: string | undefined): Record<string, WinnerReference[]> {
  const [winnerHistory, setWinnerHistory] = useState<Record<string, WinnerReference[]>>({});
  useEffect(() => {
    const seasons = priorSeasonSlugs(season ?? "", 8);
    if (seasons.length === 0) {
      setWinnerHistory({});
      return;
    }
    let cancelled = false;
    setWinnerHistory({});
    const requests = seasons.flatMap((slug) => [0, 100].map((offset) => ({ season: slug, offset })));
    async function loadWinners() {
      const pages = await Promise.allSettled(requests.map(async ({ season: slug, offset }) => {
        const query = new URLSearchParams({ season: slug, limit: "100", offset: String(offset) });
        const response = await fetch(`${BACKEND}${apiPath(`/warehouse/tables/silver_bbref_awards?${query}`)}`);
        if (!response.ok) throw new Error(`award history request failed (${response.status})`);
        const value: AwardTableResponse = await response.json();
        return value.rows ?? [];
      }));
      if (cancelled) return;
      const rows = pages.flatMap((page) => page.status === "fulfilled" ? page.value : []);
      const next: Record<string, WinnerReference[]> = {};
      const seen = new Set<string>();
      for (const row of rows) {
        if (row.RANK !== 1 || !row.AWARD || !row.PLAYER || !row.SEASON) continue;
        const key = `${row.AWARD}:${row.SEASON}:${row.PLAYER}`;
        if (seen.has(key)) continue;
        seen.add(key);
        next[row.AWARD] = [
          ...(next[row.AWARD] ?? []),
          {
            season: row.SEASON,
            player: row.PLAYER,
            share: numericTableValue(row.AWARD_SHARE),
            firstVotes: numericTableValue(row.VOTES_FIRST),
            source: row._source ?? "",
          },
        ];
      }
      for (const winners of Object.values(next)) {
        winners.sort((a, b) => b.season.localeCompare(a.season));
      }
      setWinnerHistory(next);
    }
    loadWinners().catch(() => {
      if (!cancelled) setWinnerHistory({});
    });
    return () => {
      cancelled = true;
    };
  }, [season]);
  return winnerHistory;
}

function AwardsHeader({ visible, boards, active, tab, season, raceAction, onTabChange }: {
  visible: boolean;
  boards: AwardBoard[];
  active?: AwardBoard;
  tab: string;
  season?: string;
  raceAction: ReactNode;
  onTabChange: (award: string) => void;
}) {
  const tabsContinuation = useScrollContinuation();
  return (
    <div className="relative flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1">
      {visible ? (
        <>
        <div ref={tabsContinuation.ref} role="region" aria-label="Award race selector" tabIndex={0} className="min-w-0 overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
          <RadioGroup.Root
            aria-label="Award race"
            value={active?.award ?? tab}
            onValueChange={(next) => { if (boards.some((board) => board.award === next)) onTabChange(next); }}
            className="flex w-max items-end gap-1"
          >
            {boards.map((board) => (
              <RadioGroup.Item
                key={board.award}
                value={board.award}
                onFocus={() => { if ((active?.award ?? tab) !== board.award) onTabChange(board.award); }}
                className="relative flex min-h-9 items-center whitespace-nowrap border-b-2 border-transparent px-3 text-ui font-bold text-ink-3 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent data-[state=checked]:border-accent data-[state=checked]:text-ink"
              >
                {AWARD_LABELS[board.award] ?? board.award}
              </RadioGroup.Item>
            ))}
          </RadioGroup.Root>
        </div>
        <span aria-hidden="true" className="pointer-events-none absolute right-4 top-1 h-9 w-10 overflow-hidden">
          <ContinuationFade edge="right" visible={tabsContinuation.edges.right} tone="page" />
        </span>
        <span className="flex-1" />
        {season ? (
          <span className="shrink-0 self-center whitespace-nowrap text-meta tabular-nums text-ink-3">{season} season</span>
        ) : null}
        {raceAction && season ? (
          <span aria-hidden="true" className="h-4 w-px shrink-0 self-center bg-line" />
        ) : null}
        </>
      ) : <span className="flex-1" />}
      {raceAction ? <div className="flex shrink-0 items-center py-0.5">{raceAction}</div> : null}
    </div>
  );
}

function AwardsLoading() {
  return (
    <div className="px-4 pt-4">
      <div role="status" aria-label="Loading award projections">
        {Array.from({ length: 5 }).map((_, i) => (
          <div key={i} className="border-b border-line px-1 py-3 last:border-b-0">
            <div className="flex items-center gap-3">
              <Skeleton className="h-3.5 w-5" />
              <Skeleton className="h-3.5 w-44" />
              <Skeleton className="ml-auto h-3.5 w-8" />
            </div>
            <Skeleton className="ml-8 mt-2 h-3 w-64" />
            <Skeleton className="ml-8 mt-1.5 h-3 w-52" />
          </div>
        ))}
      </div>
    </div>
  );
}

function AwardsResult({ active, activeWinners, otherRaces }: {
  active: AwardBoard;
  activeWinners: WinnerReference[];
  otherRaces: { board: AwardBoard; leader: Candidate }[];
}) {
  return (
    <div className="mt-3 min-h-0 flex-1 overflow-y-auto px-4 pb-8" role="region" aria-label="Award projection candidates" tabIndex={0}>
      <div key={active.award} className="mx-auto flex min-h-full w-full max-w-[62rem] flex-col">
        <div className="flex min-w-0 flex-col gap-6">
          <Board board={active} />
          <AwardRaceIndex groups={otherRaces} />
          {activeWinners.length > 0 ? (
            <WinnerHistory winners={activeWinners} />
          ) : null}
        </div>
      </div>
    </div>
  );
}

export default function AwardsView({ onAsk }: { onAsk?: (text: string, context?: import("@/lib/view-context").ViewContext) => void }) {
  const [data, setData] = useState<AwardsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState("MVP");

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`${BACKEND}${apiPath("/awards")}`)
      .then((response) => {
        if (!response.ok) throw new Error("Award projections are unavailable right now");
        return response.json();
      })
      .then((value: AwardsResponse) => {
        if (cancelled) return;
        if (value.ok !== true || !Array.isArray(value.awards)) {
          setError(value.ok === false && value.error ? value.error : "Award projections returned an unexpected result");
          setData(null);
        } else {
          setData(value);
          setError(null);
          const first = value.awards?.find((a) => a.award === "MVP" && a.ok) ?? value.awards?.find((a) => a.ok);
          if (first) setTab((current) => current || first.award);
        }
        setLoading(false);
      })
      .catch((err) => {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : "awards unavailable");
        setData(null);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  const winnerHistory = useWinnerHistory(data?.season);
  const AWARD_ORDER = ["MVP", "DPOY", "ROY", "MIP", "6MOY"];
  const boards = [...(data?.awards ?? [])].sort((a, b) => {
    const ai = AWARD_ORDER.indexOf(a.award);
    const bi = AWARD_ORDER.indexOf(b.award);
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
  });
  const active = boards.find((b) => b.award === tab) ?? boards.find((b) => b.ok) ?? boards[0];
  const activeWinners = active ? winnerHistory[active.award] ?? [] : [];
  const otherRaces = active ? raceIndexGroups(boards, active.award) : [];
  const raceAction = active && onAsk ? (
    <AskAction
      onAsk={onAsk}
      label="Analyze race"
      variant="secondary"
      className="shrink-0 min-h-11 any-pointer-coarse:min-h-11 sm:min-h-8"
      text={
        active.candidates.length > 0
          ? `Break down the ${data?.season ?? ""} ${active.award} race: who leads, who is closing, and what the case against the favorite is.`
          : `The ${data?.season ?? ""} ${active.award} race has no qualified candidates in the warehouse yet. When do players typically become eligible, and who would be the early favorites from last season's form?`
      }
      context={{
        kind: "awards_race",
        summary: `${active.award} race · ${data?.season ?? ""}`,
        entities: {
          award: active.award,
          season: data?.season,
          candidates: active.candidates.slice(0, 8).map((c) => ({ rank: c.rank, player: c.player, team: c.team, score: c.score })),
        },
      }}
    />
  ) : null;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <h1 className="sr-only">{active ? `${AWARD_LABELS[active.award] ?? active.award} award race` : "Award races"}</h1>
      <AwardsHeader
        visible={!loading && !error && boards.length > 0}
        boards={boards}
        active={active}
        tab={tab}
        season={active?.season ?? data?.season ?? undefined}
        raceAction={raceAction}
        onTabChange={setTab}
      />
      {loading ? <AwardsLoading /> : null}
      {!loading && error ? (
        <ErrorSurface
          compact
          level={2}
          title="Award projections couldn't be loaded"
          detail="Check back shortly."
          onRetry={() => setAttempt(current => current + 1)}
        />
      ) : null}
      {!loading && !error && boards.length === 0 ? (
        <div className="flex flex-1 items-center justify-center px-4 pb-16">
          <div className="w-full max-w-[34rem] rounded-card border border-line bg-surface px-4 py-2">
            <DataState tone="absent" label="No award projections are available" />
          </div>
        </div>
      ) : null}
      {!loading && !error && active ? (
        <AwardsResult
          active={active}
          activeWinners={activeWinners}
          otherRaces={otherRaces}
        />
      ) : null}
    </div>
  );
}
