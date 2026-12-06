"use client";

import { useEffect, useState } from "react";
import { Skeleton } from "@/components/ds/Skeleton";
import { Button } from "@/components/ds/Button";
import { DataState } from "@/components/ds/DataState";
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

function Board({ board }: { board: AwardBoard }) {
  if (!board.ok || board.candidates.length === 0) {
    return (
      <div className="rounded-card bg-surface px-5 py-8 text-center shadow-hairline">
        <DataState tone={board.error && board.state !== "empty" ? "error" : "absent"} label={board.error || "No projection available for this award yet."} detail="No substitute data is shown." />
      </div>
    );
  }
  return (
    <div>
      <div>
        <div className="flex items-center gap-3 border-b border-line px-1 pb-2 pt-1">
          <span className="w-5 shrink-0" />
          <span className="min-w-0 flex-1 text-meta font-bold text-ink-3">Player</span>
          <span className="shrink-0 text-meta font-bold text-ink-3">Score</span>
        </div>
        {board.candidates.map((c) => (
          <div key={c.player} className={`border-b border-line px-1 py-3 last:border-b-0 ${c.rank === 1 ? "bg-field/40" : ""}`}>
            <div className="flex items-center gap-3">
              <span className={`w-5 shrink-0 text-meta tabular-nums ${c.rank === 1 ? "font-bold text-ink" : "text-ink-3"}`}>{c.rank}</span>
              {playerHeadshotUrl(c.player_id) ? (
                <img
                  src={playerHeadshotUrl(c.player_id) ?? undefined}
                  alt=""
                  loading="lazy"
                  width={30}
                  height={22}
                  className="h-[22px] w-[30px] shrink-0 rounded-[4px] object-cover object-top"
                  onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }}
                />
              ) : null}
              <span className={`min-w-0 flex-1 leading-snug text-ui text-ink ${c.rank === 1 ? "font-bold" : ""}`} title={`${c.player} · ${c.team}`}>
                {c.player}
                <span className="ml-2 inline-flex items-center gap-1 text-meta font-normal text-ink-3">
                  {teamColor(c.team) ? <span className="inline-block h-1.5 w-1.5 rounded-full" style={{ backgroundColor: teamColor(c.team) ?? undefined }} aria-hidden="true" /> : null}
                  {c.team}
                </span>
              </span>
              <span className={`shrink-0 text-meta tabular-nums ${c.rank === 1 ? "font-bold text-ink" : "text-ink-2"}`} title="projection score (z-weighted composite)">
                {c.score.toFixed(2)}
                {c.rank > 1 && board.candidates[0] && (
                  <span className="ml-1 text-meta text-red" title="gap to the projection leader">
                    −{(board.candidates[0].score - c.score).toFixed(2)}
                  </span>
                )}
              </span>
            </div>
            <div className="mt-1.5 flex flex-wrap gap-x-4 gap-y-0.5 pl-8">
              {c.drivers.slice(0, 3).map((driver) => {
                const parts = driverParts(driver);
                return (
                  <span key={driver.stat} className="inline-flex items-baseline gap-1 whitespace-nowrap">
                    <span className="text-meta font-bold tabular-nums text-ink-2">{parts.value}</span>
                    <span className="text-meta text-ink-3">{parts.label}</span>
                  </span>
                );
              })}
            </div>
            <div className="mt-1 pl-8 text-meta leading-[1.5] text-ink-3">
              {c.case_for}
            </div>
          </div>
        ))}
      </div>
      <p className="mt-2 px-1 text-meta text-ink-2">
        Warehouse z-score projection over the qualified pool. In-progress seasons scale games and minutes thresholds to the current sample. Score is the weighted composite, not betting odds.
        {board.caveat ? ` ${board.caveat}.` : ""}
      </p>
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
      <div className="flex min-h-11 shrink-0 flex-wrap items-center gap-y-1 px-4 py-1">
        <span className="text-ui font-bold text-ink">
          Awards
          {data?.season && (
            <span className="ml-2 whitespace-nowrap rounded-md border border-line px-2 py-0.5 align-middle text-meta font-normal tracking-wide text-ink-3">
              {data.season}
            </span>
          )}
        </span>
        {onAsk && active && (
          <span className="ml-auto">
            <Button
              size="sm"
              variant="secondary"
              className="whitespace-nowrap"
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
          <div role="region" aria-label="Award race selector" tabIndex={0} className="flex shrink-0 items-center gap-1 overflow-x-auto px-4 pt-3 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
            {boards.map((b) => (
              <button
                key={b.award}
                type="button"
                onClick={() => setTab(b.award)}
                aria-pressed={tab === b.award}
                className={`h-7 shrink-0 select-none rounded-[7px] px-2.5 text-ui font-bold transition-[background-color,color,transform] duration-150 active:scale-[0.96] ${
                  tab === b.award ? "bg-hover text-ink" : "text-ink-3 hover:text-ink-2"
                }`}
              >
                {AWARD_LABELS[b.award] ?? b.award}
              </button>
            ))}
          </div>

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
