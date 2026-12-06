"use client";

import { useEffect, useState } from "react";
import { Skeleton } from "@/components/ds/Skeleton";
import { Button } from "@/components/ds/Button";
import { DataState } from "@/components/ds/DataState";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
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

const AWARD_LABELS: Record<string, string> = {
  MVP: "MVP",
  DPOY: "DPOY",
  ROY: "Rookie of the Year",
  "6MOY": "Sixth Man",
  MIP: "Most Improved",
};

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

function DriverStat({ driver }: { driver: Driver }) {
  const parts = driverParts(driver);
  return (
    <div className="min-w-0">
      <div className="text-meta font-bold uppercase tracking-wide text-ink-3">{parts.label}</div>
      <div className="mt-1 text-ui font-bold tabular-nums text-ink">{parts.value}</div>
    </div>
  );
}

function ScoreBar({ score, maxScore, gap }: { score: number; maxScore: number; gap?: number }) {
  const width = score > 0 && maxScore > 0 ? Math.max(7, (score / maxScore) * 100) : 0;
  return (
    <div className="w-full min-w-20 text-right">
      {gap !== undefined && gap > 0 ? (
        <div className="grid grid-cols-[auto_3rem] items-baseline justify-end gap-2 text-body font-bold tabular-nums text-ink">
          <span className="text-right">{score.toFixed(2)}</span>
          <span className="text-left text-meta font-normal text-ink-2">−{gap.toFixed(2)}</span>
        </div>
      ) : (
        <div className="text-right text-body font-bold tabular-nums text-ink">{score.toFixed(2)}</div>
      )}
      <div className="mt-1 h-2 w-full bg-line-strong">
        {width > 0 ? <span aria-hidden="true" className="ml-auto block h-full bg-accent/45" style={{ width: `${width}%` }} /> : null}
      </div>
    </div>
  );
}

function LeaderSpotlight({ candidate, maxScore }: { candidate: Candidate; maxScore: number }) {
  return (
    <section aria-label={`${candidate.player} projection leader`} className="flex h-full flex-col rounded-3xl border border-line bg-surface p-5">
      <div className="flex items-center gap-4">
        <PlayerAvatar playerId={candidate.player_id} name={candidate.player} team={candidate.team} size={72} />
        <div className="min-w-0 flex-1">
          <h2 className="break-words font-head text-title font-bold leading-tight tracking-tight text-ink">{candidate.player}</h2>
          <div className="mt-1.5 flex items-center gap-1.5 text-ui text-ink-2">
            {teamColor(candidate.team) ? <span className="inline-block h-2 w-2 rounded-full" style={{ backgroundColor: teamColor(candidate.team) ?? undefined }} aria-hidden="true" /> : null}
            <span>{candidate.team}</span>
          </div>
        </div>
        <div className="shrink-0 text-right">
          <div className="text-meta font-bold uppercase tracking-wide text-ink-3">Projection</div>
          <div className="mt-0.5 font-head text-title font-bold tabular-nums leading-none text-ink">{candidate.score.toFixed(2)}</div>
        </div>
      </div>
      <div className="mt-4">
        <div className="h-2 w-full bg-line-strong">
          <span aria-hidden="true" className="ml-auto block h-full bg-accent/60" style={{ width: `${candidate.score > 0 && maxScore > 0 ? Math.max(7, (candidate.score / maxScore) * 100) : 0}%` }} />
        </div>
      </div>
      <p className="mt-4 break-words text-body leading-6 text-ink-2">{candidate.case_for}</p>
      <div className="mt-auto grid grid-cols-3 gap-3 border-t border-line pt-4">
        {candidate.drivers.slice(0, 3).map((driver) => <DriverStat key={driver.stat} driver={driver} />)}
      </div>
    </section>
  );
}

function DriverEvidence({ driver, maxZ }: { driver: Driver; maxZ: number }) {
  const parts = driverParts(driver);
  const width = driver.z > 0 && maxZ > 0 ? Math.max(7, (driver.z / maxZ) * 100) : 0;
  return (
    <div className="min-w-0">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-meta font-bold uppercase tracking-wide text-ink-3">{parts.label}</span>
        <span className="text-meta tabular-nums text-ink-3">z {driver.z >= 0 ? "+" : ""}{driver.z.toFixed(1)}</span>
      </div>
      <div className="mt-1 text-body font-bold tabular-nums text-ink">{parts.value}</div>
      <div className="mt-1.5 h-1 bg-line-strong">
        {width > 0 ? <span aria-hidden="true" className="block h-full bg-accent/60" style={{ width: `${width}%` }} /> : null}
      </div>
    </div>
  );
}

function EvidenceProfile({ board }: { board: AwardBoard }) {
  const maxZ = Math.max(0, ...board.candidates.flatMap((candidate) => candidate.drivers.map((driver) => driver.z)));
  return (
    <section aria-label={`${AWARD_LABELS[board.award] ?? board.award} evidence profile`} className="min-w-0 pt-5 xl:col-span-2">
      <div className="flex flex-wrap items-center justify-between gap-3 px-1">
        <h2 className="text-body font-bold text-ink">{AWARD_LABELS[board.award] ?? board.award} evidence</h2>
        <div className="text-meta tabular-nums text-ink-3">z-scores vs pool · peak +{maxZ.toFixed(1)}</div>
      </div>
      <div className="mt-3 border-y border-line">
        <div className="hidden gap-4 border-b border-line px-1 pb-2 pt-3 lg:grid lg:grid-cols-[220px_minmax(0,1fr)]">
          <span />
          <div className="grid gap-x-6 sm:grid-cols-3">
            <span className="text-meta font-bold uppercase tracking-wide text-ink-3">Driver 1</span>
            <span className="text-meta font-bold uppercase tracking-wide text-ink-3">Driver 2</span>
            <span className="text-meta font-bold uppercase tracking-wide text-ink-3">Driver 3</span>
          </div>
        </div>
        {board.candidates.map((candidate) => {
          return (
            <div key={candidate.player} className="grid gap-4 border-b border-line px-1 py-4 last:border-b-0 lg:grid-cols-[220px_minmax(0,1fr)] lg:items-center">
              <div className="flex min-w-0 items-center gap-2.5">
                <span className="w-5 shrink-0 text-meta tabular-nums text-ink-3">{candidate.rank}</span>
                <PlayerAvatar playerId={candidate.player_id} name={candidate.player} team={candidate.team} size={32} />
                <span className="min-w-0 break-words text-ui text-ink">{candidate.player}</span>
              </div>
              <div className="grid gap-x-6 gap-y-4 sm:grid-cols-3">
                {candidate.drivers.slice(0, 3).map((driver) => <DriverEvidence key={driver.stat} driver={driver} maxZ={maxZ} />)}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

function Board({ board }: { board: AwardBoard }) {
  if (!board.ok || board.candidates.length === 0) {
    return (
      <div className="rounded-card bg-surface px-5 py-8 text-center shadow-hairline">
        <DataState tone={board.error && board.state !== "empty" ? "error" : "absent"} label={board.error || "No projection available for this award yet."} detail="No substitute data is shown." />
      </div>
    );
  }
  const leader = board.candidates.find((candidate) => candidate.rank === 1) ?? board.candidates[0];
  const chase = board.candidates.filter((candidate) => candidate !== leader);
  const maxScore = Math.max(0, ...board.candidates.map((candidate) => candidate.score));
  const leaderScore = leader?.score ?? 0;
  const scoreScale = Math.max(1, Math.ceil(maxScore));
  return (
    <div className="grid gap-4 xl:grid-cols-[340px_minmax(0,1fr)] xl:items-stretch">
      {leader ? <LeaderSpotlight candidate={leader} maxScore={scoreScale} /> : null}
      {chase.length > 0 ? (
        <section aria-label="Chasing candidates" className="min-w-0 rounded-3xl border border-line bg-surface px-4 py-3">
          <div className="grid grid-cols-[1.25rem_30px_minmax(0,1fr)_6.5rem] items-center gap-3 border-b border-line-strong px-1 pb-2 pt-2 md:grid-cols-[1.25rem_2rem_minmax(8rem,1fr)_minmax(8rem,0.65fr)_7rem]">
            <span />
            <span />
            <span className="text-meta font-bold text-ink-3">Player</span>
            <span className="hidden text-meta font-bold text-ink-3 md:block">Top driver</span>
            <span className="text-right text-meta font-bold text-ink-3">Projection</span>
          </div>
          {chase.map((candidate) => {
            return (
              <div key={candidate.player} className="grid grid-cols-[1.25rem_30px_minmax(0,1fr)_6.5rem] items-center gap-x-3 gap-y-2 border-b border-line px-1 py-3 last:border-b-0 md:grid-cols-[1.25rem_2rem_minmax(8rem,1fr)_minmax(8rem,0.65fr)_7rem]">
                <span className="text-meta tabular-nums text-ink-3">{candidate.rank}</span>
                <PlayerAvatar playerId={candidate.player_id} name={candidate.player} team={candidate.team} size={32} />
                <span className="min-w-0 leading-snug text-ui text-ink" title={`${candidate.player} · ${candidate.team}`}>
                  {candidate.player}
                  <span className="ml-2 inline-flex items-center gap-1 text-meta font-normal text-ink-2">
                    {teamColor(candidate.team) ? <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: teamColor(candidate.team) ?? undefined }} aria-hidden="true" /> : null}
                    {candidate.team}
                  </span>
                </span>
                <div className="hidden md:block">
                  {candidate.drivers[0] ? <DriverStat driver={candidate.drivers[0]} /> : null}
                </div>
                <div className="col-start-4 row-start-1 md:col-start-5"><ScoreBar score={candidate.score} maxScore={scoreScale} gap={leaderScore - candidate.score} /></div>
              </div>
            );
          })}
        </section>
      ) : null}
      <EvidenceProfile board={board} />
      {board.caveat ? <p className="mt-3 px-1 text-meta leading-5 text-ink-2 xl:col-span-2">{board.caveat}</p> : null}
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
            <DataState tone="error" label={error} detail="No substitute data is shown." />
            <Button size="sm" variant="secondary" className="mt-3" onClick={() => setAttempt(current => current + 1)}>Try again</Button>
          </div>
        </div>
      )}

      {!loading && !error && boards.length === 0 && (
        <div className="px-4 pt-4">
          <div className="rounded-card border border-line bg-surface px-5 py-8 text-center shadow-hairline">
            <DataState tone="absent" label="No award boards returned" detail="The backend completed the request but provided no award races for this season. Try again after the next warehouse refresh." />
          </div>
        </div>
      )}

      {!loading && !error && boards.length > 0 && (
        <>
          <div className="mt-3 min-h-0 flex-1 overflow-y-auto px-4 pb-8" role="region" aria-label="Award projection candidates" tabIndex={0}>
            {active && (
              <div key={active.award}>
                <Board board={active} />
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
