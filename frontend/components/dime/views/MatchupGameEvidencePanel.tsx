"use client";

import { useEffect, useMemo, useState, type ReactNode } from "react";
import { DataState } from "@/components/ds/DataState";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { surfaceTeamColor } from "@/lib/team-colors";
import { loadMatchupGameEvidence, type MatchupGameEvidence, type PlayerGameLine, type QuarterLine, type TeamGameLine } from "@/lib/matchup-game-evidence";
import { formatSignedNumber } from "@/lib/numeric-semantics";

type SeasonTeamInput = {
  abbr: string;
  net_rating?: number | null;
  ts_pct?: number | null;
  fg3_pct?: number | null;
};

type GameInput = {
  id: string;
  date: string;
  away: SeasonTeamInput;
  home: SeasonTeamInput;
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
      <h5 id="quarter-flow-heading" className="text-meta font-bold text-ink-2">Quarter flow</h5>
      <div className="mt-2 overflow-x-auto" role="region" aria-label="Quarter scoring table" tabIndex={0}>
        <table className="w-auto min-w-[420px] border-collapse">
          <thead>
            <tr className="border-b border-line text-left text-ui text-ink-2">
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
                  return <td key={q.period} className={`px-1.5 py-2 text-right text-body tabular-nums sm:px-3 ${value > other ? "font-bold text-ink" : "text-ink-2"}`}>{value}</td>;
                })}
                <td className="py-2 pl-1.5 pr-1 text-right text-body font-bold tabular-nums text-ink sm:pl-3">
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
      <h5 id="final-team-stats-heading" className="text-meta font-bold text-ink-2">Team statistics</h5>
      <div className="mt-2 overflow-x-auto" role="region" aria-label="Final team statistics" tabIndex={0}>
        <table className="w-auto min-w-[430px] table-fixed border-collapse">
          <colgroup>
            <col className="w-[160px]" />
            <col className="w-[135px]" />
            <col className="w-[135px]" />
          </colgroup>
          <thead>
            <tr className="border-b border-line text-left text-ui text-ink-2">
              <th scope="col" className="py-1.5 pl-1 pr-1.5 font-medium sm:pr-3">Metric</th>
              <th scope="col" className="whitespace-nowrap px-1.5 py-1.5 text-right font-medium sm:px-3"><TeamName team={away} /></th>
              <th scope="col" className="whitespace-nowrap py-1.5 pl-1.5 pr-1 text-right font-medium sm:pl-3"><TeamName team={home} /></th>
            </tr>
          </thead>
          <tbody>
            {teamMetricRows(awayLine, homeLine).map(([label, awayValue, homeValue]) => (
              <tr key={label} className="border-b border-line last:border-b-0">
                <th scope="row" className="py-2 pl-1 pr-1.5 text-left text-ui font-medium text-ink-2 sm:pr-3">{label}</th>
                <td className="px-1.5 py-2 text-right text-body font-medium tabular-nums text-ink sm:px-3">{awayValue}</td>
                <td className="py-2 pl-1.5 pr-1 text-right text-body font-medium tabular-nums text-ink sm:pl-3">{homeValue}</td>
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
      <h5 id="box-score-leaders-heading" className="text-meta font-bold text-ink-2">Box-score leaders</h5>
      <div className="mt-2 grid gap-y-3">
        {[away, home].map(team => {
          const rows = players.filter(player => player.team === team).slice(0, 2);
          return (
            <div key={team} className="min-w-0">
              <h5 className="text-ui font-bold text-ink"><TeamName team={team} /></h5>
              {rows.length ? (
                <ul className="mt-1.5 space-y-1.5">
                  {rows.map(player => (
                    <li key={`${player.team}-${player.name}`} className="min-w-0 text-ui leading-snug">
                      <span className="text-body font-semibold text-ink">{player.name}</span>
                      <span className="block tabular-nums text-ink-2">{player.pts} pts · {player.reb} reb · {player.ast} ast{plusMinus(player.plusMinus)}</span>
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

type ComparisonRead = "held" | "flipped" | "new" | "erased" | "even";

type ExpectationComparison = {
  label: string;
  season: string;
  final: string;
  read: ComparisonRead;
  readLabel: string;
};

function finiteNumber(value: number | null | undefined): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function direction(value: number) {
  if (Math.abs(value) < 0.05) return 0;
  return value > 0 ? 1 : -1;
}

function edgeText(diff: number, away: string, home: string, suffix = "") {
  const side = direction(diff);
  if (!side) return "Even";
  const team = side > 0 ? away : home;
  return `${team} +${Math.abs(diff).toFixed(1)}${suffix}`;
}

function comparisonRead(seasonDiff: number, finalDiff: number): Pick<ExpectationComparison, "read" | "readLabel"> {
  const seasonSide = direction(seasonDiff);
  const finalSide = direction(finalDiff);
  if (!seasonSide && !finalSide) return { read: "even", readLabel: "Even" };
  if (!seasonSide) return { read: "new", readLabel: "New edge" };
  if (!finalSide) return { read: "erased", readLabel: "Erased" };
  return seasonSide === finalSide ? { read: "held", readLabel: "Held" } : { read: "flipped", readLabel: "Flipped" };
}

function outcomeComparison(game: GameInput): ExpectationComparison | null {
  if (!finiteNumber(game.away.net_rating) || !finiteNumber(game.home.net_rating) || !finiteNumber(game.away_score) || !finiteNumber(game.home_score)) return null;
  const seasonDiff = game.away.net_rating - game.home.net_rating;
  const finalDiff = game.away_score - game.home_score;
  const finalSide = direction(finalDiff);
  const winner = finalSide > 0 ? game.away.abbr : finalSide < 0 ? game.home.abbr : null;
  return {
    label: "Game result",
    season: edgeText(seasonDiff, game.away.abbr, game.home.abbr),
    final: winner ? `${winner} by ${Math.abs(finalDiff).toFixed(0)}` : "Even",
    ...comparisonRead(seasonDiff, finalDiff),
  };
}

function shootingComparison(label: string, seasonAway: number | null | undefined, seasonHome: number | null | undefined, finalAway: number | null, finalHome: number | null, away: string, home: string): ExpectationComparison | null {
  if (!finiteNumber(seasonAway) || !finiteNumber(seasonHome) || !finiteNumber(finalAway) || !finiteNumber(finalHome)) return null;
  const seasonDiff = seasonAway - seasonHome;
  const finalDiff = finalAway - finalHome;
  return {
    label,
    season: edgeText(seasonDiff, away, home),
    final: edgeText(finalDiff, away, home),
    ...comparisonRead(seasonDiff, finalDiff),
  };
}

function finalTrueShooting(line: TeamGameLine) {
  const denominator = 2 * (line.fga + 0.44 * line.fta);
  return denominator > 0 ? 100 * line.pts / denominator : null;
}

function finalThreePct(line: TeamGameLine) {
  if (line.fg3Pct != null) return line.fg3Pct;
  return line.fg3a > 0 ? 100 * line.fg3m / line.fg3a : null;
}

function expectationComparisons(game: GameInput, evidence: MatchupGameEvidence | null): ExpectationComparison[] {
  const rows: ExpectationComparison[] = [];
  const outcome = outcomeComparison(game);
  if (outcome) rows.push(outcome);
  const awayLine = evidence?.teamLines.find(line => line.team === game.away.abbr);
  const homeLine = evidence?.teamLines.find(line => line.team === game.home.abbr);
  if (!awayLine || !homeLine) return rows;
  const trueShooting = shootingComparison("True shooting", game.away.ts_pct, game.home.ts_pct, finalTrueShooting(awayLine), finalTrueShooting(homeLine), game.away.abbr, game.home.abbr);
  if (trueShooting) rows.push(trueShooting);
  const threes = shootingComparison("Three-point shooting", game.away.fg3_pct, game.home.fg3_pct, finalThreePct(awayLine), finalThreePct(homeLine), game.away.abbr, game.home.abbr);
  if (threes) rows.push(threes);
  return rows;
}

function expectationSummary(rows: ExpectationComparison[], game: GameInput) {
  const tested = rows.filter(row => row.read === "held" || row.read === "flipped");
  const held = tested.filter(row => row.read === "held").length;
  const finalDiff = finiteNumber(game.away_score) && finiteNumber(game.home_score) ? game.away_score - game.home_score : 0;
  const winner = finalDiff > 0 ? game.away.abbr : finalDiff < 0 ? game.home.abbr : null;
  const outcome = winner ? `${winner} won by ${Math.abs(finalDiff).toFixed(0)}. ` : "";
  if (rows.length === 1 && rows[0].label === "Game result" && (rows[0].read === "held" || rows[0].read === "flipped")) {
    return `${outcome}The season edge in net rating (${rows[0].season} per 100 possessions) ${rows[0].read}.`;
  }
  if (!tested.length) return `${outcome}The season profile was even where it could be tested. The final created the separation.`;
  if (held === tested.length) {
    return `${outcome}${tested.length === 1 ? "The tested season edge held." : `All ${held} tested season edges held.`}`;
  }
  if (held === 0) {
    return `${outcome}${tested.length === 1 ? "The tested season edge flipped." : `All ${tested.length} tested season edges flipped.`}`;
  }
  return `${outcome}${held} of ${tested.length} tested season edges held.`;
}

function expectationFootnote(rows: ExpectationComparison[]): string {
  const notes: string[] = [];
  if (rows.some(row => row.label === "Game result")) notes.push("net rating is per 100 possessions");
  if (rows.some(row => row.label !== "Game result")) notes.push("shooting edges are percentage points");
  if (!notes.length) return "";
  const joined = notes.join(" and ");
  return joined.charAt(0).toUpperCase() + joined.slice(1) + ".";
}

function ExpectationComparisonTable({ rows, away, home }: { rows: ExpectationComparison[]; away: string; home: string }) {
  return (
    <div className="mt-3">
      <div className="overflow-x-auto" role="region" aria-label="Final evidence against season expectation" tabIndex={0}>
        <table className="w-auto min-w-[470px] table-fixed border-collapse">
          <caption className="sr-only">Final evidence against season expectation for {away} and {home}</caption>
          <colgroup>
            <col className="w-[150px]" />
            <col className="w-[112px]" />
            <col className="w-[120px]" />
            <col className="w-[88px]" />
          </colgroup>
          <thead>
            <tr className="border-b border-line text-left text-ui text-ink-2">
              <th scope="col" className="py-2 pr-2 font-medium sm:pr-4">Evidence</th>
              <th scope="col" className="px-2 py-2 text-right font-medium">Season edge</th>
              <th scope="col" className="px-2 py-2 text-right font-medium">Final edge</th>
              <th scope="col" className="py-2 pl-2 text-right font-medium">Read</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(row => (
              <tr key={row.label} className="border-b border-line last:border-b-0">
                <th scope="row" className="py-2.5 pr-2 text-left text-body font-medium leading-snug text-ink-2 sm:pr-4">{row.label}</th>
                <td className="whitespace-nowrap px-2 py-2.5 text-right text-body font-medium tabular-nums leading-snug text-ink-2">{row.season}</td>
                <td className="whitespace-nowrap px-2 py-2.5 text-right text-body font-head font-bold tabular-nums leading-snug text-ink">{row.final}</td>
                <td className="whitespace-nowrap py-2.5 pl-2 text-right text-body font-bold tabular-nums leading-snug text-ink-2">{row.readLabel}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-1.5 text-meta text-ink-3">{expectationFootnote(rows)}</p>
    </div>
  );
}

export function MatchupGameEvidencePanel({ game, seasonEvidence }: { game: GameInput; seasonEvidence?: ReactNode }) {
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
  const comparisons = loading ? [] : expectationComparisons(game, evidence);
  const inlineSeasonEvidence = evidenceState === "absent" && facts.length === 0 && !!seasonEvidence;

  return (
    <section aria-label="Final result against season expectation">
      {loading ? <p className="text-ui text-ink-3" role="status">Loading final-game evidence…</p> : null}
      {!loading && (comparisons.length > 0 || facts.length > 0 || evidenceState === "absent") ? (
        <div className={facts.length ? "xl:grid xl:grid-cols-[minmax(0,1fr)_minmax(240px,300px)] xl:gap-x-6" : "min-w-0"}>
          <div className="min-w-0">
            {comparisons.length ? (
              <>
                <p className="max-w-[640px] text-body font-semibold leading-snug tracking-tight text-ink">{expectationSummary(comparisons, game)}</p>
                {comparisons.length > 1 ? (
                  <ExpectationComparisonTable rows={comparisons} away={game.away.abbr} home={game.home.abbr} />
                ) : null}
              </>
            ) : null}
            {!loading && evidenceState === "absent" ? (
              <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1">
                <p className="max-w-[560px] text-meta leading-snug text-ink-3">
                  {comparisons.length
                    ? "Detailed final-game statistics are unavailable, so the comparison uses the verified final score only."
                    : "Detailed final-game statistics are unavailable, so the season profile cannot be tested."}
                </p>
                {inlineSeasonEvidence ? (
                  <QuietDetails label="Season ratings before tip-off" className="mt-0 min-w-0 open:w-full">
                    {seasonEvidence}
                  </QuietDetails>
                ) : null}
              </div>
            ) : null}
          </div>
          {facts.length ? (
            <dl className="mt-4 grid gap-x-6 gap-y-3 border-t border-line pt-3 sm:grid-cols-3 xl:mt-1 xl:grid-cols-1 xl:border-l xl:border-t-0 xl:pl-6 xl:pt-0">
              {facts.map(fact => (
                <div key={fact.label} className="min-w-0">
                  <dt className="text-meta text-ink-3">{fact.label}</dt>
                  <dd className="mt-0.5 font-head text-body font-bold leading-tight text-ink">{fact.value}</dd>
                  <dd className="mt-0.5 text-meta tabular-nums text-ink-3">{fact.detail}</dd>
                </div>
              ))}
            </dl>
          ) : null}
        </div>
      ) : null}
      {!loading && seasonEvidence && !inlineSeasonEvidence ? (
        <QuietDetails label="Season ratings before tip-off" className="mt-2">
          {seasonEvidence}
        </QuietDetails>
      ) : null}
      {!loading && !hasEvidence && evidence?.scoreConflict ? (
        <DataState
          tone="error"
          className="mt-1"
          label="Detailed statistics do not match the verified score."
          detail={comparisons.length ? "The comparison uses the verified final score only." : undefined}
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
        <div className="mt-5 border-t border-line pt-4">
          <h4 className="text-ui font-bold leading-tight text-ink">Final-game detail</h4>
          <div className={`mt-4 grid gap-x-8 gap-y-5 ${hasPlayerEvidence && hasTableEvidence ? "xl:grid-cols-[minmax(0,1.35fr)_minmax(250px,0.65fr)]" : ""}`}>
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
        </div>
      ) : null}
    </section>
  );
}
