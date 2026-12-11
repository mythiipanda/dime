"use client";

import { useEffect, useState, type ReactNode } from "react";
import * as RadioGroup from "@radix-ui/react-radio-group";
import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Skeleton } from "@/components/ds/Skeleton";
import { Button } from "@/components/ds/Button";
import { DataBar, DataBarScale } from "@/components/ds/DataBar";
import { AskAction } from "../AskAction";
import { ErrorSurface } from "@/components/shell/ErrorSurface";
import { DataState } from "@/components/ds/DataState";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { avatarInitials } from "@/lib/player-initials";
import { humanizeSourceName } from "@/lib/provenance";
import { formatSignedNumber } from "@/lib/numeric-semantics";

type Driver = { stat: string; value: number; z: number };
type EvidenceDatum = { stat: string; value?: string; z?: number; driver: boolean };
type Candidate = {
  rank: number;
  player: string;
  team: string;
  player_id?: number | null;
  score: number;
  drivers: Driver[];
  case_for: string;
  case_against: string;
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
type WinnerReference = {
  season: string;
  player: string;
  share: number | null;
  source: string;
};
type AwardResultRow = {
  SEASON?: string;
  AWARD?: string;
  RANK?: number | null;
  PLAYER?: string | null;
  AWARD_SHARE?: number | null;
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

type WinnerGroup = { player: string; entries: WinnerReference[] };

function groupWinnersByPlayer(winners: WinnerReference[]): WinnerGroup[] {
  const groups: WinnerGroup[] = [];
  for (const winner of winners) {
    const last = groups[groups.length - 1];
    if (last && last.player === winner.player) {
      last.entries.push(winner);
    } else {
      groups.push({ player: winner.player, entries: [winner] });
    }
  }
  return groups;
}

type CaseFragment = {
  stat: string;
  value?: string;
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
  "net rating": "Net rating",
  "def rating": "Defensive rating",
  "team win%": "Team win rate",
  "opp ppg": "Opponent PPG",
  "ppg jump": "PPG jump",
  "eff/g jump": "EFF/G jump",
  "apg jump": "APG jump",
  "rpg jump": "RPG jump",
};

function displayStatLabel(stat: string): string {
  const key = stat.trim().toLowerCase();
  const known = STAT_DISPLAY_LABELS[key];
  if (known) return known;
  return stat.length > 0 ? stat[0].toUpperCase() + stat.slice(1) : stat;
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

function driverParts(driver: Driver): { value: string; label: string } {
  return { value: formatMetricValue(driver.stat, driver.value), label: displayStatLabel(driver.stat) };
}

function statKey(stat: string): string {
  return stat.trim().toLowerCase();
}

function evidenceByStat(candidate: Candidate): Map<string, EvidenceDatum> {
  const evidence = new Map<string, EvidenceDatum>();
  const drivers = Array.isArray(candidate.drivers) ? candidate.drivers : [];
  for (const driver of drivers) {
    const key = statKey(driver.stat ?? "");
    if (!key) continue;
    evidence.set(key, {
      stat: driver.stat,
      value: formatMetricValue(driver.stat, driver.value),
      z: typeof driver.z === "number" && Number.isFinite(driver.z) ? driver.z : undefined,
      driver: true,
    });
  }
  return evidence;
}

function PlayerAvatar({ playerId, name, team, size }: { playerId?: number | null; name: string; team: string; size: number }) {
  const [failed, setFailed] = useState(false);
  const url = playerHeadshotUrl(playerId);
  const color = teamColor(team);
  const px = `${size}px`;
  if (!url || failed) {
    const initials = avatarInitials(name);
    return (
      <span
        aria-hidden="true"
        className="flex shrink-0 items-center justify-center rounded-full font-bold text-ink-2"
        style={{
          width: px,
          height: px,
          fontSize: `${Math.round(size * 0.34)}px`,
          backgroundColor: color ? `color-mix(in srgb, ${color} 24%, transparent)` : undefined,
          color: color ? `color-mix(in srgb, ${color} 55%, var(--ink))` : undefined,
        }}
      >
        {initials}
      </span>
    );
  }
  return (
    <img
      src={url}
      alt=""
      loading="lazy"
      width={size}
      height={size}
      className="shrink-0 rounded-full bg-field object-cover object-top"
      style={{ width: px, height: px }}
      onError={() => setFailed(true)}
    />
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

function PlayerTeamLine({ candidate, leader = false, compactIdentity = false }: { candidate: Candidate; leader?: boolean; compactIdentity?: boolean }) {
  if (compactIdentity) {
    return (
      <span
        className="flex min-w-0 items-baseline gap-1.5 leading-snug"
        title={`${candidate.player} · ${candidate.team}`}
      >
        <span className="min-w-0 truncate whitespace-nowrap font-semibold leading-snug text-ui text-ink">
          {candidate.player}
        </span>
      </span>
    );
  }
  return (
    <span
      className="block min-w-0 whitespace-normal leading-snug lg:whitespace-nowrap"
      title={`${candidate.player} · ${candidate.team}`}
    >
      <span
        className={leader
          ? "whitespace-normal font-head text-body font-bold leading-tight tracking-tight text-ink"
          : "whitespace-normal font-semibold leading-snug text-ui text-ink lg:whitespace-nowrap"}
      >
        {candidate.player}
      </span>{" "}
      <TeamTag team={candidate.team} />
    </span>
  );
}

function scoreSigma(value: number, decimals = 1): string {
  return `${value >= 0 ? "+" : "−"}${Math.abs(value).toFixed(decimals)}σ`;
}

function scorePresentation(candidates: Candidate[]): { decimals: number; rankFor: (candidate: Candidate) => number } {
  const displayKey = (score: number, decimals: number) => score.toFixed(decimals);
  const collides = (decimals: number) => new Set(candidates.map((c) => displayKey(c.score, decimals))).size !== candidates.length;
  const decimals = collides(1) ? 2 : 1;
  const sharedRank = new Map<string, number>();
  for (const candidate of candidates) {
    const key = displayKey(candidate.score, decimals);
    const existing = sharedRank.get(key);
    sharedRank.set(key, existing === undefined ? candidate.rank : Math.min(existing, candidate.rank));
  }
  return { decimals, rankFor: (candidate) => sharedRank.get(displayKey(candidate.score, decimals)) ?? candidate.rank };
}

function ScoreValue({ score, decimals = 1 }: { score: number; decimals?: number }) {
  return (
    <div className="flex w-full min-w-0 flex-col items-end">
      <span className="text-body font-bold leading-none tabular-nums text-ink">{scoreSigma(score, decimals)}</span>
    </div>
  );
}

const LADDER_GRID_THREE = "lg:grid-cols-[1.25rem_3.5rem_minmax(9.5rem,15rem)_minmax(6.5rem,1fr)_minmax(6.5rem,1fr)_minmax(6.5rem,1fr)_4.5rem] xl:grid-cols-[1.25rem_3.5rem_minmax(13rem,15rem)_minmax(8rem,1fr)_minmax(8rem,1fr)_minmax(8rem,1fr)_5rem]";
const LADDER_GRID_FOUR = "lg:grid-cols-[1.25rem_3.5rem_minmax(10rem,15rem)_minmax(5.5rem,1fr)_minmax(5.5rem,1fr)_minmax(5.5rem,1fr)_minmax(5.5rem,1fr)_5rem] xl:grid-cols-[1.25rem_3.5rem_minmax(13rem,15rem)_minmax(7rem,1fr)_minmax(7rem,1fr)_minmax(7rem,1fr)_minmax(7rem,1fr)_5.5rem]";

function ladderGridClass(evidenceCount: number) {
  return evidenceCount === 4 ? LADDER_GRID_FOUR : LADDER_GRID_THREE;
}

function useEvidenceColumnCount() {
  const query = "(min-width: 1360px)";
  const [count, setCount] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return 4;
    return window.matchMedia(query).matches ? 4 : 3;
  });
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const media = window.matchMedia(query);
    const update = () => setCount(media.matches ? 4 : 3);
    update();
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, [query]);
  return count;
}

function DriverMagnitude({ z, label, leader = false }: { z: number; label: string; leader?: boolean }) {
  const direction = z >= 0 ? "above" : "below";
  return (
    <DataBar
      value={z}
      domain={[-3, 3]}
      signed
      tone={leader ? "accent" : "ink"}
      ariaLabel={`${label}: ${Math.abs(z).toFixed(1)} standard deviations ${direction} the pool average`}
      className="w-16 flex-none lg:w-full"
      trackClassName="h-1"
      barClassName={leader ? "opacity-90" : "opacity-70"}
    />
  );
}

function DriverEvidence({ evidence, stat, leader = false }: { evidence?: EvidenceDatum; stat: string; leader?: boolean }) {
  const label = displayStatLabel(stat);
  if (!evidence) {
    return (
      <span aria-hidden="true" className="hidden lg:block lg:min-h-9 lg:w-full lg:min-w-0 lg:self-center lg:text-right">
        <span className="text-ui tabular-nums leading-none text-ink-3">—</span>
      </span>
    );
  }
  const valueTone = leader ? "text-ui font-bold text-ink" : "text-ui font-semibold text-ink-2";
  return (
    <span className="flex items-baseline gap-2 whitespace-nowrap lg:block lg:w-full lg:min-w-0">
      <span className="text-meta text-ink-3 lg:hidden">{label}</span>
      <span className="flex flex-col items-start gap-0.5 whitespace-nowrap lg:w-full lg:items-end lg:gap-1">
        <span className={`tabular-nums lg:text-right ${valueTone}`}>{evidence.value ?? "—"}</span>
        {typeof evidence.z === "number" ? <DriverMagnitude z={evidence.z} label={label} leader={leader} /> : null}
      </span>
    </span>
  );
}

function sigmaScaleTick(value: number): string {
  if (value === 0) return "pool avg";
  return `${value > 0 ? "+" : "−"}${Math.abs(value)}σ`;
}

function ProjectionInfo() {
  return (
    <Popover>
      <PopoverTrigger asChild>
        <button
          type="button"
          aria-label="About the projection index and evidence columns"
          className="group min-w-0 whitespace-normal text-right text-meta font-bold leading-tight text-ink-2 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          Index
          <Info size={10} aria-hidden="true" className="mb-0.5 ml-1 inline-block text-ink-3 transition-colors group-hover:text-ink" />
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="text-meta leading-relaxed text-ink-2">
        <p>
          The projection index combines each candidate's evidence into one number in standard deviations from the pool average. +1.0σ is one standard deviation ahead of the pool.
        </p>
        <p>
          In the evidence columns, bold values with a bar are the player's strongest drivers, and the bar measures distance from the pool average. A dash means the player has no evidence in that column. When two candidates round to the same index value, the board adds a decimal so the ordering stays visible. Candidates still level share one rank.
        </p>
      </PopoverContent>
    </Popover>
  );
}

function caseQualifierLabel(qualifier: string): string {
  if (qualifier === "best in pool") return "Pool best";
  if (qualifier === "strongest edge") return "Top strength";
  if (qualifier === "weakest edge") return "Relative weakness";
  return qualifier;
}

function CaseFragmentView({ fragment, role }: { fragment: CaseFragment; role: "for" | "against" }) {
  const value = fragment.value !== undefined ? formatMetricValue(fragment.stat, fragment.value) : undefined;
  const detail = fragment.detail !== undefined ? formatMetricValue(fragment.stat, fragment.detail) : undefined;
  if (!value && !detail) return null;
  return (
    <span className={`flex min-w-0 items-baseline gap-1.5 whitespace-nowrap ${role === "against" ? "xl:border-l xl:border-line xl:pl-3" : ""}`}>
      <span className="shrink-0 text-ink-3">{caseQualifierLabel(fragment.qualifier)}</span>
      <span className="min-w-0 whitespace-normal xl:block xl:truncate xl:whitespace-nowrap" style={{ wordSpacing: "0.14em" }}>
        <span className="font-bold tabular-nums text-ink">{displayStatLabel(fragment.stat)}{value ? ` ${value}` : ""}</span>
        {detail ? <span className="text-ink-3">{" · "}pool average {detail}</span> : null}
      </span>
    </span>
  );
}

function humanizeFallbackCase(text: string): string {
  return text
    .replace(/^leads the pool in /, "Pool best ")
    .replace(/^strongest edge is /, "Top strength ")
    .replace(/^weakest edge is /, "Relative weakness ")
    .replace(/\s*\(z [^)]+\)/, "")
    .replace(/vs pool avg /, "vs pool average ");
}

function CaseLine({ candidate, columns = [], className = "", dedupeColumns = true }: { candidate: Candidate; columns?: string[]; className?: string; dedupeColumns?: boolean }) {
  if (!candidate.case_for && !candidate.case_against) return null;
  const visibleStats = new Set(columns.map((stat) => stat.trim().toLowerCase()));
  const duplicated = (fragment: CaseFragment | null) => fragment !== null && visibleStats.has(fragment.stat.trim().toLowerCase());
  const leaderStat = candidate.case_for.match(/^leads the pool in (.+?) at /)?.[1];
  const averageStat = candidate.case_against.match(/^no clear weakness - closest to the pool average in (.+?) \(/)?.[1];
  const repeatAverage = leaderStat !== undefined && leaderStat === averageStat;
  const parsedFor = candidate.case_for ? parseCaseFor(candidate.case_for) : null;
  const parsedAgainst = candidate.case_against && !repeatAverage ? parseCaseAgainst(candidate.case_against) : null;
  const forFragment = dedupeColumns && duplicated(parsedFor) ? null : parsedFor;
  const againstFragment = parsedAgainst?.qualifier === "nearest pool average" || (dedupeColumns && duplicated(parsedAgainst)) ? null : parsedAgainst;
  const fallback = [
    parsedFor || !candidate.case_for ? "" : humanizeFallbackCase(candidate.case_for),
    parsedAgainst || !candidate.case_against || repeatAverage ? "" : humanizeFallbackCase(candidate.case_against),
  ].filter(Boolean);
  if (!forFragment && !againstFragment && fallback.length === 0) return null;
  return (
    <div className={`mt-0.5 flex min-w-0 flex-col gap-0.5 whitespace-normal text-meta leading-4 text-ink-2 xl:flex-row xl:flex-nowrap xl:items-baseline xl:gap-x-3 xl:overflow-hidden ${className}`}>
      {forFragment ? <CaseFragmentView fragment={forFragment} role="for" /> : null}
      {againstFragment ? <CaseFragmentView fragment={againstFragment} role="against" /> : null}
      {fallback.length > 0 ? <span className="min-w-0 xl:truncate">{fallback.join(" · ")}</span> : null}
    </div>
  );
}

function evidenceColumns(board: AwardBoard, columnCount: number): string[] {
  const counts = new Map<string, number>();
  const names = new Map<string, string>();
  const firstSeen = new Map<string, number>();
  let order = 0;
  for (const candidate of rankedCandidates(board)) {
    for (const datum of evidenceByStat(candidate).values()) {
      const key = statKey(datum.stat ?? "");
      if (!key) continue;
      if (datum.driver) counts.set(key, (counts.get(key) ?? 0) + 1);
      if (!names.has(key)) names.set(key, datum.stat);
      if (!firstSeen.has(key)) firstSeen.set(key, order++);
    }
  }
  const leader = rankedCandidates(board)[0];
  if (!leader) return [];
  const leaderOrder = new Map(
    [...evidenceByStat(leader).values()].map((datum, index) => [statKey(datum.stat), index]),
  );
  return [...names.keys()]
    .sort((a, b) => {
      const countGap = (counts.get(b) ?? 0) - (counts.get(a) ?? 0);
      if (countGap) return countGap;
      const leaderGap = (leaderOrder.get(a) ?? Number.MAX_SAFE_INTEGER) - (leaderOrder.get(b) ?? Number.MAX_SAFE_INTEGER);
      return leaderGap || (firstSeen.get(a) ?? 0) - (firstSeen.get(b) ?? 0);
    })
    .slice(0, columnCount)
    .map((key) => names.get(key) ?? key);
}

function LadderRow({ candidate, columns, leader, decimals = 1, displayRank }: {
  candidate: Candidate;
  columns: string[];
  leader?: boolean;
  decimals?: number;
  displayRank?: number;
}) {
  const evidence = evidenceByStat(candidate);
  const cells = columns.map((stat) => ({ stat, evidence: evidence.get(statKey(stat)) }));
  const shownStats = cells.filter((cell) => cell.evidence).map((cell) => cell.stat);
  const fourColumns = columns.length === 4;
  return (
    <div
      className={`grid grid-cols-[1.25rem_3.5rem_minmax(0,1fr)_5rem] items-center gap-x-2 border-b transition-colors last:border-b-0 ${ladderGridClass(columns.length)} lg:gap-x-3 ${leader ? "border-line-strong bg-surface py-5 border-l-2 border-l-accent pl-0.5 pr-1 hover:bg-surface" : "border-line px-1 py-3 hover:bg-surface"}`}
      aria-label={leader ? `${candidate.player} projection leader` : undefined}
    >
      <span className={leader ? "text-meta font-bold tabular-nums text-ink" : "text-meta tabular-nums text-ink-3"}>{displayRank ?? candidate.rank}</span>
      <div className="lg:row-span-2 lg:self-center">
        <PlayerAvatar playerId={candidate.player_id} name={candidate.player} team={candidate.team} size={leader ? 56 : 40} />
      </div>
      <div className="min-w-0 lg:self-center">
        <PlayerTeamLine candidate={candidate} leader={leader} />
      </div>
      <div className={`col-start-4 row-start-1 ${fourColumns ? "lg:col-start-8" : "lg:col-start-7"} lg:row-start-1 lg:self-center`}>
        <ScoreValue score={candidate.score} decimals={decimals} />
      </div>
      <div className={`col-span-full row-start-2 flex flex-wrap items-baseline gap-x-4 gap-y-0.5 pt-0.5 ${fourColumns ? "lg:col-span-4 lg:grid-cols-4" : "lg:col-span-3 lg:grid-cols-3"} lg:col-start-4 lg:row-start-1 lg:grid lg:gap-x-3 lg:self-center lg:pt-0`}>
        {cells.map((cell) => (
          <DriverEvidence
            key={cell.stat}
            stat={cell.stat}
            evidence={cell.evidence}
            leader={leader}
          />
        ))}
      </div>
      <CaseLine candidate={candidate} columns={shownStats} dedupeColumns={!leader} className={`col-span-full row-start-3 lg:col-start-3 ${fourColumns ? "lg:col-end-9" : "lg:col-end-8"} lg:row-start-2 xl:mt-0`} />
    </div>
  );
}

function rankedCandidates(board: AwardBoard): Candidate[] {
  return [...board.candidates].sort((a, b) => a.rank - b.rank);
}

function IndexContenderRow({ candidate, leader, decimals = 1, displayRank }: { candidate: Candidate; leader?: boolean; decimals?: number; displayRank?: number }) {
  const edge = [...(Array.isArray(candidate.drivers) ? candidate.drivers : [])].sort((a, b) => b.z - a.z)[0];
  const edgeParts = edge ? driverParts(edge) : null;
  return (
    <div className={`grid grid-cols-[1rem_2rem_minmax(0,1fr)_auto] items-center gap-x-2.5 border-t px-2 py-2 ${leader ? "border-line-strong" : "border-line"}`}>
      <span className={`row-span-2 self-center text-meta tabular-nums ${leader ? "font-bold text-ink-2" : "text-ink-3"}`}>{displayRank ?? candidate.rank}</span>
      <div className="col-start-2 row-start-1 self-center">
        <PlayerAvatar playerId={candidate.player_id} name={candidate.player} team={candidate.team} size={32} />
      </div>
      <div className="col-start-3 row-start-1 min-w-0 self-center">
        <PlayerTeamLine candidate={candidate} compactIdentity />
      </div>
      <div className={`col-start-4 row-start-1 self-center text-right text-ui tabular-nums leading-tight ${leader ? "font-bold text-ink" : "text-ink-2"}`}>{scoreSigma(candidate.score, decimals)}</div>
      <span className="col-start-2 col-end-4 row-start-2 mt-0.5 flex min-w-0 items-baseline gap-1.5 overflow-hidden whitespace-nowrap">
        <TeamTag team={candidate.team} />
        {edge && edgeParts ? (
          <>
            <span className="shrink-0 text-ui font-bold tabular-nums text-ink">{edgeParts.value}</span>
            <span className="min-w-0 truncate text-ui text-ink-2">{edgeParts.label}</span>
          </>
        ) : null}
      </span>
    </div>
  );
}

function AwardRaceIndex({ boards, activeAward }: { boards: AwardBoard[]; activeAward: string }) {
  const groups = boards
    .filter((board) => board.award !== activeAward && board.ok && board.candidates.length > 0)
    .map((board) => ({ board, candidates: rankedCandidates(board).slice(0, 3) }))
    .filter((group) => group.candidates.length > 0);
  if (groups.length === 0) return null;
  return (
    <section aria-label="Other award races" className="mt-8">
      <div className="flex items-baseline px-1 pb-2">
        <h2 className="font-head text-ui font-bold leading-5 tracking-tight text-ink">Leaders across the other awards</h2>
      </div>
      <div className="grid grid-cols-1 gap-x-10 gap-y-6 md:grid-cols-2">
        {groups.map(({ board, candidates }) => {
          const presentation = scorePresentation(candidates);
          return (
            <section
              key={board.award}
              aria-label={`${AWARD_LABELS[board.award] ?? board.award} race`}
              className="min-w-0"
            >
              <div className="flex items-baseline justify-between gap-2 px-2 pb-1.5">
                <h3 className="min-w-0 truncate font-head text-ui font-bold tracking-tight text-ink">{AWARD_LABELS[board.award] ?? board.award}</h3>
              </div>
              {candidates.map((candidate, index) => (
                <IndexContenderRow
                  key={candidate.player}
                  candidate={candidate}
                  leader={index === 0}
                  decimals={presentation.decimals}
                  displayRank={presentation.rankFor(candidate)}
                />
              ))}
            </section>
          );
        })}
      </div>
    </section>
  );
}

function displayWinnerSource(source: string): string {
  const label = humanizeSourceName(source);
  return label === "Basketball reference" ? "Basketball Reference" : label;
}

function Board({ board, winners, action }: { board: AwardBoard; winners: WinnerReference[]; action?: ReactNode }) {
  const evidenceColumnCount = useEvidenceColumnCount();
  if (!board.ok || board.candidates.length === 0) {
    return (
      <div className="rounded-card bg-surface px-5 py-8 text-center shadow-hairline">
        <DataState tone={board.error && board.state !== "empty" ? "error" : "absent"} label={board.error || "No projection available for this award yet."} />
        {action ? <div className="mt-2 flex justify-center">{action}</div> : null}
      </div>
    );
  }
  const ranked = rankedCandidates(board);
  const leader = ranked[0];
  const chase = ranked.slice(1);
  const columns = evidenceColumns(board, evidenceColumnCount);
  const fourColumns = columns.length === 4;
  const presentation = scorePresentation(ranked);
  return (
    <div className="flex flex-col gap-3">
      {leader ? (
        <section aria-label="Award race ladder" className="relative min-w-0 border-y border-line lg:flex lg:w-full lg:flex-col">
          <div className={`hidden ${ladderGridClass(columns.length)} items-end gap-x-3 border-b border-line-strong px-1 pb-1.5 pt-2 lg:grid xl:gap-x-3`}>
            <span />
            <span />
            <span className="text-meta font-bold text-ink-2">Player</span>
            <span className={`${fourColumns ? "col-span-4 grid-cols-4" : "col-span-3 grid-cols-3"} col-start-4 grid gap-x-3`} aria-label="Evidence">
              {columns.map((stat) => (
                <span key={stat} className="min-w-0 text-right">
                  <span
                    className="block truncate text-meta font-bold text-ink-2"
                    title="Bold values are among the player's three strongest drivers; the bar measures distance from the pool average"
                  >
                    {displayStatLabel(stat)}
                  </span>
                </span>
              ))}
            </span>
            <span className={`${fourColumns ? "col-start-8" : "col-start-7"} min-w-0 self-end text-right`}>
              <ProjectionInfo />
            </span>
            <span className="col-start-4 row-start-2 flex min-w-0">
              <DataBarScale domain={[-3, 3]} signed format={sigmaScaleTick} showMidpoint={false} className="mt-0.5 w-full" />
            </span>
          </div>
          <LadderRow
            candidate={leader}
            columns={columns}
            leader
            decimals={presentation.decimals}
            displayRank={presentation.rankFor(leader)}
          />
          <section aria-label="Chase pack">
            {chase.map((candidate) => (
              <LadderRow
                key={candidate.player}
                candidate={candidate}
                columns={columns}
                decimals={presentation.decimals}
                displayRank={presentation.rankFor(candidate)}
              />
            ))}
          </section>
        </section>
      ) : null}
      {board.caveat ? <p className="px-1 text-meta leading-5 text-ink-2">{board.caveat}</p> : null}
      {action || winners.length > 0 ? (
        <section
          aria-label={winners.length > 0 ? "Historical award reference" : undefined}
          className="flex flex-wrap items-center justify-end gap-x-4 gap-y-2 border-t border-line px-1 py-2"
        >
          {winners.length > 0 ? (
            <p className="mr-auto min-w-0 flex-1 basis-72 break-words text-meta leading-5 text-ink-3">
              <span className="font-semibold text-ink-2">Recent winners</span>
              {groupWinnersByPlayer(winners).map((group, groupIndex) => (
                <span key={`${group.player}-${groupIndex}`}>
                  {" · "}
                  <span className="text-ink-2">{group.player}</span>
                  {group.entries.map((entry, entryIndex) => (
                    <span key={entry.season}>
                      {entryIndex > 0 ? ", " : " "}
                      <span className="font-bold tabular-nums text-ink-2">{entry.season}</span>
                      {entry.share !== null ? <span> {(entry.share * 100).toFixed(1)}% share</span> : null}
                    </span>
                  ))}
                </span>
              ))}
              {winners[0]?.source ? <span> · Source: {displayWinnerSource(winners[0].source)}</span> : null}
            </p>
          ) : null}
          {action ? <div className="shrink-0">{action}</div> : null}
        </section>
      ) : null}
    </div>
  );
}

export default function AwardsView({ onAsk }: { onAsk?: (text: string, context?: import("@/lib/view-context").ViewContext) => void }) {
  const [data, setData] = useState<AwardsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [tab, setTab] = useState("MVP");
  const [winnerHistory, setWinnerHistory] = useState<Record<string, WinnerReference[]>>({});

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
        if (value.ok === false) {
          setError(value.error || "awards unavailable");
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

  useEffect(() => {
    const seasons = priorSeasonSlugs(data?.season ?? "", 2);
    if (seasons.length === 0) {
      setWinnerHistory({});
      return;
    }
    let cancelled = false;
    setWinnerHistory({});
    const requests = seasons.flatMap((season) => [0, 100].map((offset) => ({ season, offset })));
    async function loadWinners() {
      const pages = await Promise.allSettled(requests.map(async ({ season, offset }) => {
        const query = new URLSearchParams({ season, limit: "100", offset: String(offset) });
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
            share: typeof row.AWARD_SHARE === "number" ? row.AWARD_SHARE : null,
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
  }, [data?.season]);

  const AWARD_ORDER = ["MVP", "DPOY", "ROY", "MIP", "6MOY"];
  const boards = [...(data?.awards ?? [])].sort((a, b) => {
    const ai = AWARD_ORDER.indexOf(a.award);
    const bi = AWARD_ORDER.indexOf(b.award);
    return (ai < 0 ? 99 : ai) - (bi < 0 ? 99 : bi);
  });
  const active = boards.find((b) => b.award === tab) ?? boards.find((b) => b.ok) ?? boards[0];

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 px-4 py-1">
        {!loading && !error && boards.length > 0 ? (
          <div role="region" aria-label="Award race selector" tabIndex={0} className="min-w-0 flex-1 overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
            <RadioGroup.Root
              aria-label="Award race"
              value={active?.award ?? tab}
              onValueChange={(next) => { if (boards.some((board) => board.award === next)) setTab(next); }}
              className="flex w-max items-end gap-1"
            >
              {boards.map((board) => (
                <RadioGroup.Item
                  key={board.award}
                  value={board.award}
                  onFocus={() => { if ((active?.award ?? tab) !== board.award) setTab(board.award); }}
                  className="relative flex min-h-9 items-center whitespace-nowrap border-b-2 border-transparent px-3 text-ui font-bold text-ink-3 transition-colors hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent data-[state=checked]:border-accent data-[state=checked]:text-ink"
                >
                  {AWARD_LABELS[board.award] ?? board.award}
                </RadioGroup.Item>
              ))}
            </RadioGroup.Root>
          </div>
        ) : <span className="flex-1" />}
        {data?.season ? (
          <span className="ml-auto shrink-0 whitespace-nowrap border-l border-line py-0.5 pl-3 text-meta font-normal tabular-nums leading-none text-ink-3">
            {data.season}
          </span>
        ) : null}
      </div>

      {loading && (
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
      )}

      {!loading && error && (
        <ErrorSurface
          compact
          level={2}
          title="Award projections couldn't be loaded"
          detail="Dime couldn't reach the live projections right now. Retrying reloads the same board."
          onRetry={() => setAttempt(current => current + 1)}
        />
      )}

      {!loading && !error && boards.length === 0 && (
        <div className="px-4 pt-4">
          <div className="rounded-card border border-line bg-surface px-5 py-8 text-center shadow-hairline">
            <DataState tone="absent" label="No award boards returned" />
          </div>
        </div>
      )}

      {!loading && !error && boards.length > 0 && (
        <>
          <div className="mt-3 min-h-0 flex-1 overflow-y-auto px-4 pb-8" role="region" aria-label="Award projection candidates" tabIndex={0}>
            {active && (
              <div key={active.award} className="flex min-h-full flex-col">
                <Board
                  board={active}
                  winners={winnerHistory[active.award] ?? []}
                  action={onAsk ? (
                    <AskAction
                      onAsk={onAsk}
                      label="Analyze race"
                      size="sm"
                      variant="secondary"
                      className="shrink-0"
                      text={
                        active.candidates.length > 0
                          ? `Break down the ${data?.season ?? ""} ${active.award} race: who leads, who is closing, and what the case against the favorite is.`
                          : `The ${data?.season ?? ""} ${active.award} race has no qualified candidates in the warehouse yet. When do players typically become eligible, and who would be the early favorites from last season\'s form?`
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
                  ) : undefined}
                />
                <AwardRaceIndex boards={boards} activeAward={active.award} />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
