"use client";

import { useEffect, useMemo, useState } from "react";
import { DataState } from "@/components/ds/DataState";
import { surfaceTeamColor } from "@/lib/team-colors";
import { loadMatchupGameEvidence, type MatchupGameEvidence, type PlayerGameLine, type QuarterLine, type TeamGameLine } from "@/lib/matchup-game-evidence";
import { formatSignedNumber } from "@/lib/numeric-semantics";

type GameInput = {
  id: string;
  date: string;
  away: { abbr: string };
  home: { abbr: string };
  away_score?: number | null;
  home_score?: number | null;
};

function clockLabel(value: string) {
  const match = value.match(/PT(?:(\d+)M)?(?:(\d+(?:\.\d+)?)S)?/);
  if (!match) return value;
  const minutes = Number(match[1] ?? 0);
  const seconds = Math.floor(Number(match[2] ?? 0));
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

function periodLabel(period: number) {
  return period <= 4 ? `Q${period}` : `OT${period - 4}`;
}

function pct(value: number | null) {
  return value == null ? "-" : `${value.toFixed(1)}%`;
}

function plusMinus(value: number | null) {
  if (value == null) return "";
  return ` · ${formatSignedNumber(value, 0)}`;
}

function TeamName({ team }: { team: string }) {
  const color = surfaceTeamColor(team);
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      {color ? <span aria-hidden className="inline-block size-2 shrink-0 rounded-full" style={{ backgroundColor: color }} /> : null}
      <span className="truncate">{team}</span>
    </span>
  );
}

function QuarterFlow({ quarters, away, home }: { quarters: QuarterLine[]; away: string; home: string }) {
  if (!quarters.length) return null;
  return (
    <section aria-labelledby="quarter-flow-heading" className="min-w-0">
      <h4 id="quarter-flow-heading" className="text-meta font-bold text-ink-2">Quarter flow</h4>
      <div className="mt-2 overflow-x-auto" role="region" aria-label="Quarter scoring table" tabIndex={0}>
        <table className="w-full border-collapse text-meta">
          <thead>
            <tr className="border-b border-line text-left text-ink-3">
              <th scope="col" className="py-1.5 pl-1 pr-1.5 font-medium sm:pr-3">Team</th>
              {quarters.map(q => <th key={q.period} scope="col" className="whitespace-nowrap px-1.5 py-1.5 text-right font-medium sm:px-3">{periodLabel(q.period)}</th>)}
              <th scope="col" className="py-1.5 pl-1.5 pr-1 text-right font-medium sm:pl-3">Final</th>
            </tr>
          </thead>
          <tbody>
            {[{ team: away, key: "away" as const }, { team: home, key: "home" as const }].map(side => (
              <tr key={side.team} className="border-b border-line last:border-b-0">
                <th scope="row" className="max-w-24 py-2 pl-1 pr-1.5 text-left font-bold text-ink sm:pr-3"><TeamName team={side.team} /></th>
                {quarters.map(q => {
                  const value = side.key === "away" ? q.awayPoints : q.homePoints;
                  const other = side.key === "away" ? q.homePoints : q.awayPoints;
                  return <td key={q.period} className={`px-1.5 py-2 text-right tabular-nums sm:px-3 ${value > other ? "font-bold text-ink" : "text-ink-2"}`}>{value}</td>;
                })}
                <td className="py-2 pl-1.5 pr-1 text-right font-bold tabular-nums text-ink sm:pl-3">
                  {side.key === "away" ? quarters[quarters.length - 1].awayTotal : quarters[quarters.length - 1].homeTotal}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function teamMetricRows(away: TeamGameLine, home: TeamGameLine) {
  const shooting = (line: TeamGameLine) => `${line.fgm}/${line.fga} · ${pct(line.fgPct)}`;
  const threes = (line: TeamGameLine) => `${line.fg3m}/${line.fg3a} · ${pct(line.fg3Pct)}`;
  const freeThrows = (line: TeamGameLine) => `${line.ftm}/${line.fta} · ${pct(line.ftPct)}`;
  const rebounds = (line: TeamGameLine) => `${line.reb} total · ${line.oreb} offensive`;
  return [
    ["Field goals", shooting(away), shooting(home)],
    ["Three-pointers", threes(away), threes(home)],
    ["Free throws", freeThrows(away), freeThrows(home)],
    ["Rebounds", rebounds(away), rebounds(home)],
    ["Assists", String(away.ast), String(home.ast)],
    ["Turnovers", String(away.tov), String(home.tov)],
  ] as const;
}

function TeamGameStats({ lines, away, home }: { lines: TeamGameLine[]; away: string; home: string }) {
  const awayLine = lines.find(line => line.team === away);
  const homeLine = lines.find(line => line.team === home);
  if (!awayLine || !homeLine) return null;
  return (
    <section aria-labelledby="final-team-stats-heading" className="min-w-0">
      <h4 id="final-team-stats-heading" className="text-meta font-bold text-ink-2">Team statistics</h4>
      <div className="mt-2 overflow-x-auto" role="region" aria-label="Final team statistics" tabIndex={0}>
        <table className="w-full table-fixed border-collapse text-meta">
          <thead>
            <tr className="border-b border-line text-left text-ink-3">
              <th scope="col" className="w-[34%] py-1.5 pl-1 pr-1.5 font-medium sm:pr-3">Metric</th>
              <th scope="col" className="whitespace-nowrap px-1.5 py-1.5 text-right font-medium sm:px-3"><TeamName team={away} /></th>
              <th scope="col" className="whitespace-nowrap py-1.5 pl-1.5 pr-1 text-right font-medium sm:pl-3"><TeamName team={home} /></th>
            </tr>
          </thead>
          <tbody>
            {teamMetricRows(awayLine, homeLine).map(([label, awayValue, homeValue]) => (
              <tr key={label} className="border-b border-line last:border-b-0">
                <th scope="row" className="py-2 pl-1 pr-1.5 text-left font-medium text-ink-2 sm:pr-3">{label}</th>
                <td className="px-1.5 py-2 text-right tabular-nums text-ink sm:px-3">{awayValue}</td>
                <td className="py-2 pl-1.5 pr-1 text-right tabular-nums text-ink sm:pl-3">{homeValue}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function BoxScoreLeaders({ players, away, home }: { players: PlayerGameLine[]; away: string; home: string }) {
  if (!players.length) return null;
  return (
    <section aria-labelledby="box-score-leaders-heading" className="min-w-0">
      <h4 id="box-score-leaders-heading" className="text-meta font-bold text-ink-2">Box-score leaders</h4>
      <div className="mt-2 grid gap-y-3">
        {[away, home].map(team => {
          const rows = players.filter(player => player.team === team).slice(0, 2);
          return (
            <div key={team} className="min-w-0">
              <h5 className="text-meta font-bold text-ink-2"><TeamName team={team} /></h5>
              {rows.length ? (
                <ul className="mt-1.5 space-y-1.5">
                  {rows.map(player => (
                    <li key={`${player.team}-${player.name}`} className="min-w-0 text-meta leading-snug">
                      <span className="font-medium text-ink">{player.name}</span>
                      <span className="block tabular-nums text-ink-3">{player.pts} pts · {player.reb} reb · {player.ast} ast{plusMinus(player.plusMinus)}</span>
                    </li>
                  ))}
                </ul>
              ) : <p className="mt-1.5 text-meta text-ink-3">No player statistics returned.</p>}
            </div>
          );
        })}
      </div>
    </section>
  );
}

type DecidingFact = {
  label: string;
  value: string;
  detail: string;
};

function biggestQuarterEdge(quarters: QuarterLine[], away: string, home: string): DecidingFact | null {
  const decisive = quarters.reduce<QuarterLine | null>((largest, quarter) => {
    if (!largest) return quarter;
    const margin = Math.abs(quarter.awayPoints - quarter.homePoints);
    const largestMargin = Math.abs(largest.awayPoints - largest.homePoints);
    return margin > largestMargin ? quarter : largest;
  }, null);
  if (!decisive) return null;
  const margin = decisive.awayPoints - decisive.homePoints;
  if (margin === 0) return null;
  const team = margin > 0 ? away : home;
  return {
    label: "Largest quarter edge",
    value: `${team} by ${Math.abs(margin)}`,
    detail: `${periodLabel(decisive.period)} · ${away} ${decisive.awayPoints}–${decisive.homePoints} ${home}`,
  };
}

function decidingFacts(evidence: MatchupGameEvidence, away: string, home: string): DecidingFact[] {
  const facts: DecidingFact[] = [];
  const quarterEdge = biggestQuarterEdge(evidence.quarters, away, home);
  if (quarterEdge) facts.push(quarterEdge);
  if (evidence.scoringRun) {
    const run = evidence.scoringRun;
    const span = run.startPeriod === run.endPeriod
      ? `${periodLabel(run.startPeriod)} ${clockLabel(run.startClock)}–${clockLabel(run.endClock)}`
      : `${periodLabel(run.startPeriod)} ${clockLabel(run.startClock)} to ${periodLabel(run.endPeriod)} ${clockLabel(run.endClock)}`;
    facts.push({ label: "Largest run", value: `${run.team} ${run.points}–0`, detail: span });
  }
  if (evidence.largestLead) {
    const lead = evidence.largestLead;
    facts.push({ label: "Largest lead", value: `${lead.team} by ${lead.points}`, detail: `${periodLabel(lead.period)} ${clockLabel(lead.clock)}` });
  }
  return facts;
}

export function MatchupGameEvidencePanel({ game, onEvidenceStateChange }: { game: GameInput; onEvidenceStateChange?: (state: "loading" | "present" | "absent" | "error") => void }) {
  const [evidence, setEvidence] = useState<MatchupGameEvidence | null>(null);
  const [loading, setLoading] = useState(true);
  const evidenceInput = useMemo(() => ({
    id: game.id,
    date: game.date,
    away: { abbr: game.away.abbr },
    home: { abbr: game.home.abbr },
    awayScore: game.away_score ?? null,
    homeScore: game.home_score ?? null,
  }), [game.id, game.date, game.away.abbr, game.home.abbr, game.away_score, game.home_score]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setEvidence(null);
    loadMatchupGameEvidence(evidenceInput).then(result => {
      if (cancelled) return;
      setEvidence(result);
      setLoading(false);
    });
    return () => {
      cancelled = true;
    };
  }, [evidenceInput]);

  const facts = evidence ? decidingFacts(evidence, game.away.abbr, game.home.abbr) : [];
  const hasTableEvidence = !!evidence && (evidence.teamLines.length > 0 || evidence.quarters.length > 0);
  const hasPlayerEvidence = !!evidence && evidence.players.length > 0;
  const hasEvidence = hasTableEvidence || hasPlayerEvidence;
  const evidenceState = loading ? "loading" : hasEvidence ? "present" : evidence?.scoreConflict || evidence?.errors.length ? "error" : "absent";

  useEffect(() => {
    onEvidenceStateChange?.(evidenceState);
  }, [evidenceState, onEvidenceStateChange]);

  if (evidenceState === "absent") return null;

  return (
    <section aria-labelledby="game-evidence-heading" className="mt-4">
      <h3 id="game-evidence-heading" className="font-head text-body font-semibold leading-tight tracking-tight text-ink">What decided it?</h3>
      {facts.length ? (
        <dl className="mt-3 grid gap-x-6 gap-y-3 border-y border-line py-3 sm:grid-cols-2 xl:grid-cols-3">
          {facts.map(fact => (
            <div key={fact.label} className="min-w-0">
              <dt className="text-meta text-ink-3">{fact.label}</dt>
              <dd className="mt-0.5 text-ui font-bold leading-tight text-ink">{fact.value}</dd>
              <dd className="mt-0.5 text-meta tabular-nums text-ink-3">{fact.detail}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {loading ? <p className="mt-3 text-ui text-ink-3" role="status">Loading final-game evidence…</p> : null}
      {!loading && !hasEvidence && evidence?.scoreConflict ? (
        <DataState
          tone="error"
          className="mt-1"
          label="Detailed statistics do not match the verified score."
        />
      ) : null}
      {!loading && !hasEvidence && !evidence?.scoreConflict && evidence?.errors.length ? (
        <DataState
          tone="error"
          className="mt-1"
          label="Final-game evidence could not be loaded."
        />
      ) : null}
      {!loading && hasEvidence && evidence?.errors.length ? (
        <DataState
          tone="error"
          className="mt-1"
          label="Some final-game statistics could not be loaded."
        />
      ) : null}
      {!loading && hasEvidence && evidence ? (
        <div className={`mt-3 grid gap-x-8 gap-y-5 ${hasPlayerEvidence && hasTableEvidence ? "xl:grid-cols-[minmax(0,1.35fr)_minmax(250px,0.65fr)]" : ""}`}>
          {hasTableEvidence ? (
            <div className="min-w-0 space-y-5">
              <QuarterFlow quarters={evidence.quarters} away={game.away.abbr} home={game.home.abbr} />
              <TeamGameStats lines={evidence.teamLines} away={game.away.abbr} home={game.home.abbr} />
            </div>
          ) : null}
          {hasPlayerEvidence ? (
            <div className={`min-w-0 ${hasTableEvidence ? "xl:border-l xl:border-line xl:pl-6" : ""}`}>
              <BoxScoreLeaders players={evidence.players} away={game.away.abbr} home={game.home.abbr} />
            </div>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
