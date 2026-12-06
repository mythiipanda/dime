"use client";

import { useEffect, useState } from "react";
import { Skeleton } from "@/components/ds/Skeleton";
import { Button } from "@/components/ds/Button";
import { DataState } from "@/components/ds/DataState";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { DataBar, DataBarLegend } from "@/components/ds/DataBar";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";

type Driver = { stat: string; value: number; z: number };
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

function winnerLabel(winner: WinnerReference): string {
  const share = winner.share === null ? "" : ` ${(winner.share * 100).toFixed(1)}% share`;
  return `${winner.season} ${winner.player}${share}`;
}

function compactCaseFor(text: string): string {
  const poolLeader = text.match(/^leads the pool in (.+?) at (.+)$/);
  if (poolLeader) return `Pool-best ${poolLeader[1]} at ${poolLeader[2]}`;
  const edge = text.match(/^strongest edge is (.+?) at (.+?) \(z ([^)]+)\)$/);
  if (edge) return `${edge[1]} edge at ${edge[2]} · z ${edge[3]}`;
  return text;
}

function compactCaseAgainst(text: string): string {
  const average = text.match(/^no clear weakness - closest to the pool average in (.+?) \((.+)\)$/);
  if (average) return `Nearest pool average: ${average[1]} ${average[2]}`;
  const weakest = text.match(/^weakest edge is (.+?) \((.+?) vs pool avg (.+)\)$/);
  if (weakest) return `Weakest edge ${weakest[1]}: ${weakest[2]} vs pool avg ${weakest[3]}`;
  return text;
}

function driverParts(driver: Driver): { value: string; label: string } {
  const value = driver.stat.trimEnd().endsWith("%") && driver.value <= 1
    ? (driver.value * 100).toFixed(1)
    : String(driver.value);
  return { value, label: driver.stat.toLowerCase() };
}

function PlayerAvatar({ playerId, name, team, size }: { playerId?: number | null; name: string; team: string; size: number }) {
  const [failed, setFailed] = useState(false);
  const url = playerHeadshotUrl(playerId);
  const color = teamColor(team);
  const px = `${size}px`;
  if (!url || failed) {
    const initials = name.split(/\s+/).filter(Boolean).map((part) => part[0]).slice(0, 2).join("");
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

function PlayerTeamLine({ candidate, leader = false }: { candidate: Candidate; leader?: boolean }) {
  return (
    <span
      className="block min-w-0 whitespace-normal leading-snug lg:whitespace-nowrap"
      title={`${candidate.player} · ${candidate.team}`}
    >
      <span
        className={leader
          ? "whitespace-normal font-head text-body font-bold leading-tight tracking-tight text-ink lg:whitespace-nowrap"
          : "whitespace-normal font-medium leading-snug text-ui text-ink lg:whitespace-nowrap"}
      >
        {candidate.player}
      </span>{" "}
      <TeamTag team={candidate.team} />
    </span>
  );
}

function ScoreBar({ score, maxScore, delta, lead }: { score: number; maxScore: number; delta?: number; lead?: boolean }) {
  return (
    <div className="w-full min-w-20 text-right">
      <div className={lead ? "flex flex-col items-end" : "flex items-baseline justify-end gap-x-1.5"}>
        <span className={lead ? "font-head text-title font-bold leading-tight tracking-tight tabular-nums text-ink" : "text-body font-bold leading-none tabular-nums text-ink"}>{score.toFixed(2)}</span>
        {delta !== undefined && delta !== 0 ? (
          <span className={`whitespace-nowrap text-meta tabular-nums ${lead ? "mt-1 font-bold text-accent" : "font-normal text-ink-2"}`}>{delta > 0 ? "+" : "−"}{Math.abs(delta).toFixed(2)}{lead ? " lead" : " back"}</span>
        ) : null}
      </div>
      <DataBar
        value={score > 0 && maxScore > 0 ? score : null}
        domain={[0, maxScore > 0 ? maxScore : 1]}
        anchor="right"
        tone="accent"
        barClassName={lead ? undefined : "bg-accent/40"}
        trackClassName="h-1.5"
        labelPosition="hidden"
        ariaLabel={`${score.toFixed(2)} on a 0 to ${maxScore} projection scale`}
        className="mt-1 w-full"
      />
    </div>
  );
}

function DriverEvidence({ driver, stat, compact = false, className = "" }: { driver?: Driver; stat: string; compact?: boolean; className?: string }) {
  const label = stat.toLowerCase();
  if (!driver) {
    return (
      <div className={`min-w-0 ${className}`}>
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-meta font-bold uppercase tracking-wide text-ink-3 lg:hidden">{label}</span>
          <span className="text-meta font-bold tabular-nums text-ink-3 lg:ml-auto">—</span>
        </div>
      </div>
    );
  }
  const parts = driverParts(driver);
  return (
    <div className={`flex min-w-0 flex-col ${className}`}>
      <div className="flex items-baseline justify-between gap-2">
        <span className="text-meta font-bold uppercase tracking-wide text-ink-3 lg:hidden">{label}</span>
        <span className="flex items-baseline gap-1.5 whitespace-nowrap lg:ml-auto">
          <span className={compact ? "text-ui font-bold tabular-nums text-ink" : "text-title font-bold tabular-nums leading-tight tracking-tight text-ink"}>{parts.value}</span>
          <span className={`whitespace-nowrap rounded-full bg-inset px-1.5 py-px text-meta font-bold tabular-nums ${driver.z >= 2 ? "text-accent" : "text-ink-2"}`}>z {driver.z >= 0 ? "+" : ""}{driver.z.toFixed(1)}</span>
        </span>
      </div>
    </div>
  );
}

function CaseLine({ candidate, className = "" }: { candidate: Candidate; className?: string }) {
  if (!candidate.case_for && !candidate.case_against) return null;
  return (
    <div className={`mt-0.5 flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-0.5 text-meta leading-4 text-ink-2 ${className}`}>
      {candidate.case_for ? (
        <span className="min-w-0 whitespace-normal xl:whitespace-nowrap">
          <span className="mr-1 font-bold text-ink-3">For</span>
          {compactCaseFor(candidate.case_for)}
        </span>
      ) : null}
      {candidate.case_for && candidate.case_against ? <span aria-hidden="true" className="text-ink-3">·</span> : null}
      {candidate.case_against ? (
        <span className="min-w-0 whitespace-normal xl:whitespace-nowrap">
          <span className="mr-1 font-bold text-ink-3">Against</span>
          {compactCaseAgainst(candidate.case_against)}
        </span>
      ) : null}
    </div>
  );
}

function evidenceColumns(board: AwardBoard): string[] {
  const stats = new Map<string, { count: number; maxZ: number }>();
  for (const candidate of board.candidates) {
    for (const driver of candidate.drivers) {
      const entry = stats.get(driver.stat) ?? { count: 0, maxZ: 0 };
      entry.count += 1;
      entry.maxZ = Math.max(entry.maxZ, driver.z);
      stats.set(driver.stat, entry);
    }
  }
  return [...stats.entries()]
    .sort((a, b) => b[1].count - a[1].count || b[1].maxZ - a[1].maxZ)
    .slice(0, 3)
    .map(([stat]) => stat);
}

const EVIDENCE_GRID_POSITIONS = ["lg:col-start-4", "lg:col-start-5", "lg:col-start-6"];

function LadderRow({ candidate, columns, scoreScale, leaderScore, leader, leadGap }: {
  candidate: Candidate;
  columns: string[];
  scoreScale: number;
  leaderScore: number;
  leader?: boolean;
  leadGap?: number;
}) {
  const byStat = new Map(candidate.drivers.map((driver) => [driver.stat, driver]));
  const delta = leader ? leadGap : candidate.score - leaderScore;
  return (
    <div
      className={`grid grid-cols-[1.25rem_2.5rem_minmax(0,1fr)_6.75rem] items-center gap-x-2 border-b px-1 last:border-b-0 lg:grid-cols-[1.25rem_2.5rem_minmax(14rem,1.15fr)_repeat(3,minmax(6.25rem,0.72fr))_7rem] lg:gap-x-3 lg:gap-y-2 ${leader ? "border-line-strong py-3 lg:py-5 lg:content-center" : "border-line py-1.5 lg:flex-1 lg:content-center"}`}
      aria-label={leader ? `${candidate.player} projection leader` : undefined}
    >
      <span className={leader ? "text-meta font-bold tabular-nums text-ink" : "text-meta tabular-nums text-ink-3"}>{candidate.rank}</span>
      <div className="lg:row-span-2">
        <PlayerAvatar playerId={candidate.player_id} name={candidate.player} team={candidate.team} size={40} />
      </div>
      <div className="min-w-0">
        <PlayerTeamLine candidate={candidate} leader={leader} />
      </div>
      <div className="col-span-full grid grid-cols-3 gap-x-2 gap-y-1 pt-1 lg:contents lg:gap-x-4 lg:pt-0">
        {columns.map((stat, index) => <DriverEvidence key={stat} stat={stat} driver={byStat.get(stat)} compact={!leader} className={`lg:row-start-2 ${EVIDENCE_GRID_POSITIONS[index] ?? ""}`} />)}
      </div>
      <div className="col-start-4 row-start-1 lg:col-start-7 lg:row-start-1">
        <ScoreBar score={candidate.score} maxScore={scoreScale} delta={delta} lead={leader} />
      </div>
      <CaseLine candidate={candidate} className="col-span-full row-start-3 lg:col-start-3 lg:col-end-7" />
    </div>
  );
}

function Board({ board, winners }: { board: AwardBoard; winners: WinnerReference[] }) {
  if (!board.ok || board.candidates.length === 0) {
    return (
      <div className="rounded-card bg-surface px-5 py-8 text-center shadow-hairline">
        <DataState tone={board.error && board.state !== "empty" ? "error" : "absent"} label={board.error || "No projection available for this award yet."} />
      </div>
    );
  }
  const ranked = [...board.candidates].sort((a, b) => a.rank - b.rank);
  const leader = ranked[0];
  const chase = ranked.slice(1);
  const maxScore = Math.max(0, ...board.candidates.map((candidate) => candidate.score));
  const leaderScore = leader?.score ?? 0;
  const scoreScale = Math.max(1, Math.ceil(maxScore));
  const leaderGap = chase.length > 0 ? leaderScore - chase[0].score : undefined;
  const columns = evidenceColumns(board);
  const maxZ = Math.max(0, ...board.candidates.flatMap((candidate) => candidate.drivers.map((driver) => driver.z)));
  return (
    <div className="flex flex-1 flex-col gap-3">
      {leader ? (
        <section aria-label="Award race ladder" className="relative min-w-0 border-y border-line lg:flex lg:flex-1 lg:flex-col">
          <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-1 w-px bg-line-strong" />
          <div className="hidden grid-cols-[1.25rem_2.5rem_minmax(14rem,1.15fr)_repeat(3,minmax(6.25rem,0.72fr))_7rem] items-end gap-x-3 border-b border-line-strong px-1 pb-1.5 pt-2 lg:grid">
            <span />
            <span />
            <span className="text-meta font-bold text-ink-3">Player</span>
            {columns.map((stat) => <span key={stat} className="text-right text-meta font-bold text-ink-3">{stat}</span>)}
            <span className="text-right text-meta font-bold text-ink-3">
              Projection
              <span data-scale-endpoints aria-hidden="true" className="mt-1 flex items-baseline justify-between gap-2 font-normal tabular-nums text-ink-3">
                <span>{scoreScale}</span>
                <span>0</span>
              </span>
            </span>
          </div>
          <LadderRow
            candidate={leader}
            columns={columns}
            scoreScale={scoreScale}
            leaderScore={leaderScore}
            leader
            leadGap={leaderGap}
          />
          <section aria-label="Chase pack" className="lg:flex lg:flex-1 lg:flex-col">
            {chase.map((candidate) => (
              <LadderRow
                key={candidate.player}
                candidate={candidate}
                columns={columns}
                scoreScale={scoreScale}
                leaderScore={leaderScore}
              />
            ))}
          </section>
        </section>
      ) : null}
      {board.caveat ? <p className="px-1 text-meta leading-5 text-ink-2">{board.caveat}</p> : null}
      {winners.length > 0 || maxZ > 0 || scoreScale > 0 ? (
        <section aria-label="Historical award reference" className="border-t border-line px-1 py-2">
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-meta leading-4 text-ink-3">
            <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap tabular-nums">
              <span className="font-bold text-ink-2">projection scale</span>
              <DataBarLegend domain={[0, scoreScale]} tone="accent" />
            </span>
            {winners.length > 0 ? (
              <span>
                <span className="mr-1 font-bold text-ink-2">Winners</span>
                {winners.map(winnerLabel).join(" · ")}
              </span>
            ) : null}
            {maxZ > 0 ? (
              <span className="inline-flex items-baseline gap-1.5 whitespace-nowrap tabular-nums">
                <span className="font-bold text-ink-2">z scale</span>
                <DataBarLegend domain={[0, maxZ]} format={(value) => `+${value.toFixed(1)}`} />
              </span>
            ) : null}
            {winners[0]?.source ? (
              <span className="whitespace-nowrap">
                <span className="mr-1 font-bold text-ink-2">Source</span>
                {winners[0].source}
              </span>
            ) : null}
          </div>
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
        if (!response.ok) throw new Error(`awards request failed (${response.status})`);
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
        {data?.season ? (
          <span className="shrink-0 whitespace-nowrap text-meta font-normal tracking-wide text-ink-3">
            {data.season}
          </span>
        ) : null}
        {!loading && !error && boards.length > 0 ? (
          <div role="region" aria-label="Award race selector" tabIndex={0} className="min-w-0 flex-1 overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
            <SegmentedControl
              className="w-max"
              options={boards.map((board) => board.award)}
              value={active?.award ?? tab}
              onChange={setTab}
              labels={Object.fromEntries(boards.map((board) => [board.award, AWARD_LABELS[board.award] ?? board.award]))}
              label="Award race"
            />
          </div>
        ) : <span className="flex-1" />}
        {onAsk && active && (
          <span className="ml-auto">
            <Button
              size="sm"
              variant="quiet"
              className="whitespace-nowrap border border-line"
              onClick={() => onAsk(
                active.candidates.length > 0
                  ? `Break down the ${data?.season ?? ""} ${active.award} race: who leads, who is closing, and what the case against the favorite is.`
                  : `The ${data?.season ?? ""} ${active.award} race has no qualified candidates in the warehouse yet. When do players typically become eligible, and who would be the early favorites from last season\'s form?`,
                {
                  kind: "awards_race",
                  summary: `${active.award} race · ${data?.season ?? ""}`,
                  entities: {
                    award: active.award,
                    season: data?.season,
                    candidates: active.candidates.slice(0, 8).map((c) => ({ rank: c.rank, player: c.player, team: c.team, score: c.score })),
                  },
                },
              )}
            >
              Ask Dime about this race
            </Button>
          </span>
        )}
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
        <div className="px-4 pt-4">
          <div role="alert" className="rounded-card border border-line bg-surface px-5 py-8 text-center shadow-hairline">
            <DataState tone="error" label={error} />
            <Button size="sm" variant="secondary" className="mt-3" onClick={() => setAttempt(current => current + 1)}>Try again</Button>
          </div>
        </div>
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
                <Board board={active} winners={winnerHistory[active.award] ?? []} />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
