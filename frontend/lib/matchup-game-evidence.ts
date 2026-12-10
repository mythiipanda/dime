import { rerunSql } from "./api";

type MatchupEvidenceInput = {
  id: string;
  date: string;
  away: { abbr: string };
  home: { abbr: string };
  awayScore?: number | null;
  homeScore?: number | null;
};

export type TeamGameLine = {
  team: string;
  pts: number;
  fgm: number;
  fga: number;
  fgPct: number | null;
  fg3m: number;
  fg3a: number;
  fg3Pct: number | null;
  ftm: number;
  fta: number;
  ftPct: number | null;
  oreb: number;
  reb: number;
  ast: number;
  tov: number;
};

export type QuarterLine = {
  period: number;
  awayPoints: number;
  homePoints: number;
  awayTotal: number;
  homeTotal: number;
};

export type PlayerGameLine = {
  team: string;
  name: string;
  pts: number;
  reb: number;
  ast: number;
  plusMinus: number | null;
};

type ScoringRun = {
  team: string;
  points: number;
  startPeriod: number;
  endPeriod: number;
  startClock: string;
  endClock: string;
};

type LeadSnapshot = {
  team: string;
  points: number;
  period: number;
  clock: string;
};

export type MatchupGameEvidence = {
  gameId: string;
  teamLines: TeamGameLine[];
  quarters: QuarterLine[];
  players: PlayerGameLine[];
  scoringRun: ScoringRun | null;
  largestLead: LeadSnapshot | null;
  errors: string[];
  scoreConflict: boolean;
};

function sqlString(value: string) {
  return `'${value.replaceAll("'", "''")}'`;
}

function numberValue(row: Record<string, unknown>, keys: string[]): number | null {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() && Number.isFinite(Number(value))) return Number(value);
  }
  return null;
}

function textValue(row: Record<string, unknown>, keys: string[]): string {
  for (const key of keys) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) return value;
  }
  return "";
}

function statNumber(row: Record<string, unknown>, key: string): number {
  return numberValue(row, [key, key.toLowerCase()]) ?? 0;
}

function shootingPct(value: number | null): number | null {
  if (value == null) return null;
  return value <= 1 ? value * 100 : value;
}

async function queryRows(sql: string): Promise<{ rows: Record<string, unknown>[]; error: string | null }> {
  try {
    const result = await rerunSql(sql);
    return { rows: result.rows ?? [], error: null };
  } catch (reason) {
    return { rows: [], error: reason instanceof Error ? reason.message : "warehouse query failed" };
  }
}

function evidenceSql(game: MatchupEvidenceInput) {
  const id = sqlString(game.id);
  const date = sqlString(game.date);
  const teams = [game.away.abbr, game.home.abbr].map(sqlString).join(",");
  return `WITH input_game AS (SELECT DISTINCT game_id FROM silver_hist_gamelogs WHERE game_id = ${id} OR (game_date = ${date} AND team_abbreviation IN (${teams}))), resolved AS (SELECT COALESCE(max(CASE WHEN game_id = ${id} THEN game_id END), max(game_id), ${id}) AS game_id FROM input_game), team_rows AS (SELECT game_id AS GAME_ID, team_abbreviation AS TEAM, pts AS PTS, fgm AS FGM, fga AS FGA, fg_pct AS FG_PCT, fg3m AS FG3M, fg3a AS FG3A, fg3_pct AS FG3_PCT, ftm AS FTM, fta AS FTA, ft_pct AS FT_PCT, oreb AS OREB, reb AS REB, ast AS AST, tov AS TOV FROM silver_hist_gamelogs WHERE game_id = (SELECT game_id FROM resolved) AND team_abbreviation IN (${teams})), valid AS (SELECT period, order_index, clock, team_tricode, TRY_CAST(score_home AS INTEGER) AS home_score, TRY_CAST(score_away AS INTEGER) AS away_score FROM silver_hist_pbp WHERE game_id = (SELECT game_id FROM resolved) AND score_home <> '' AND score_away <> ''), period_ends AS (SELECT period, arg_max(home_score, order_index) AS home_total, arg_max(away_score, order_index) AS away_total FROM valid WHERE home_score IS NOT NULL AND away_score IS NOT NULL GROUP BY period), quarter_lines AS (SELECT period, away_total - COALESCE(lag(away_total) OVER (ORDER BY period), 0) AS away_points, home_total - COALESCE(lag(home_total) OVER (ORDER BY period), 0) AS home_points, away_total, home_total FROM period_ends), events AS (SELECT *, home_score + away_score AS total_score, home_score + away_score - COALESCE(lag(home_score + away_score) OVER (ORDER BY order_index), 0) AS event_points FROM valid WHERE home_score IS NOT NULL AND away_score IS NOT NULL), scoring_events AS (SELECT * FROM events WHERE event_points > 0), changes AS (SELECT *, CASE WHEN lag(team_tricode) OVER (ORDER BY order_index) = team_tricode THEN 0 ELSE 1 END AS new_run FROM scoring_events), grouped AS (SELECT *, sum(new_run) OVER (ORDER BY order_index) AS run_id FROM changes), runs AS (SELECT run_id, max(team_tricode) AS team, sum(event_points) AS points, min(period) AS start_period, max(period) AS end_period, arg_min(clock, order_index) AS start_clock, arg_max(clock, order_index) AS end_clock, min(order_index) AS start_order FROM grouped GROUP BY run_id), lead_summary AS (SELECT max(home_score - away_score) AS HOME_LEAD, min(home_score - away_score) AS AWAY_MARGIN, arg_max(period, home_score - away_score) AS HOME_LEAD_PERIOD, arg_max(clock, home_score - away_score) AS HOME_LEAD_CLOCK, arg_min(period, home_score - away_score) AS AWAY_LEAD_PERIOD, arg_min(clock, home_score - away_score) AS AWAY_LEAD_CLOCK FROM valid WHERE home_score IS NOT NULL AND away_score IS NOT NULL), ranked_players AS (SELECT teamTricode AS TEAM, firstName AS FIRST_NAME, familyName AS FAMILY_NAME, points AS PTS, reboundsTotal AS REB, assists AS AST, plusMinusPoints AS PLUS_MINUS, row_number() OVER (PARTITION BY teamTricode ORDER BY points DESC, reboundsTotal DESC, assists DESC) AS team_rank FROM silver_boxscores WHERE GAME_ID = (SELECT game_id FROM resolved)) SELECT (SELECT list(struct_pack(GAME_ID:=GAME_ID, TEAM:=TEAM, PTS:=PTS, FGM:=FGM, FGA:=FGA, FG_PCT:=FG_PCT, FG3M:=FG3M, FG3A:=FG3A, FG3_PCT:=FG3_PCT, FTM:=FTM, FTA:=FTA, FT_PCT:=FT_PCT, OREB:=OREB, REB:=REB, AST:=AST, TOV:=TOV) ORDER BY CASE WHEN TEAM = ${sqlString(game.away.abbr)} THEN 0 ELSE 1 END) FROM team_rows) AS TEAM_LINES, (SELECT list(struct_pack(PERIOD:=period, AWAY_POINTS:=away_points, HOME_POINTS:=home_points, AWAY_TOTAL:=away_total, HOME_TOTAL:=home_total) ORDER BY period) FROM quarter_lines) AS QUARTERS, (SELECT list(struct_pack(TEAM:=team, POINTS:=points, START_PERIOD:=start_period, END_PERIOD:=end_period, START_CLOCK:=start_clock, END_CLOCK:=end_clock) ORDER BY points DESC, start_order) FROM (SELECT * FROM runs ORDER BY points DESC, start_order LIMIT 1)) AS RUNS, (SELECT struct_pack(HOME_LEAD:=HOME_LEAD, AWAY_MARGIN:=AWAY_MARGIN, HOME_LEAD_PERIOD:=HOME_LEAD_PERIOD, HOME_LEAD_CLOCK:=HOME_LEAD_CLOCK, AWAY_LEAD_PERIOD:=AWAY_LEAD_PERIOD, AWAY_LEAD_CLOCK:=AWAY_LEAD_CLOCK) FROM lead_summary) AS LEAD, (SELECT list(struct_pack(TEAM:=TEAM, FIRST_NAME:=FIRST_NAME, FAMILY_NAME:=FAMILY_NAME, PTS:=PTS, REB:=REB, AST:=AST, PLUS_MINUS:=PLUS_MINUS) ORDER BY TEAM, team_rank) FROM ranked_players WHERE team_rank <= 2) AS PLAYERS FROM resolved`;
}

function parseTeamLine(row: Record<string, unknown>): TeamGameLine | null {
  const team = textValue(row, ["TEAM", "team"]);
  const pts = numberValue(row, ["PTS", "pts"]);
  if (!team || pts == null) return null;
  return {
    team,
    pts,
    fgm: statNumber(row, "FGM"),
    fga: statNumber(row, "FGA"),
    fgPct: shootingPct(numberValue(row, ["FG_PCT", "fg_pct"])),
    fg3m: statNumber(row, "FG3M"),
    fg3a: statNumber(row, "FG3A"),
    fg3Pct: shootingPct(numberValue(row, ["FG3_PCT", "fg3_pct"])),
    ftm: statNumber(row, "FTM"),
    fta: statNumber(row, "FTA"),
    ftPct: shootingPct(numberValue(row, ["FT_PCT", "ft_pct"])),
    oreb: statNumber(row, "OREB"),
    reb: statNumber(row, "REB"),
    ast: statNumber(row, "AST"),
    tov: statNumber(row, "TOV"),
  };
}

function recordList(value: unknown): Record<string, unknown>[] {
  if (!Array.isArray(value)) return [];
  return value.filter((row): row is Record<string, unknown> => !!row && typeof row === "object" && !Array.isArray(row));
}

function recordObject(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function parseQuarters(rows: Record<string, unknown>[]): QuarterLine[] {
  return rows.flatMap(row => {
    const period = numberValue(row, ["PERIOD", "period"]);
    const awayPoints = numberValue(row, ["AWAY_POINTS", "away_points"]);
    const homePoints = numberValue(row, ["HOME_POINTS", "home_points"]);
    const awayTotal = numberValue(row, ["AWAY_TOTAL", "away_total"]);
    const homeTotal = numberValue(row, ["HOME_TOTAL", "home_total"]);
    if (period == null || awayPoints == null || homePoints == null || awayTotal == null || homeTotal == null) return [];
    return [{ period, awayPoints, homePoints, awayTotal, homeTotal }];
  });
}

function parsePlayers(rows: Record<string, unknown>[]): PlayerGameLine[] {
  return rows.flatMap(row => {
    const team = textValue(row, ["TEAM", "team"]);
    const first = textValue(row, ["FIRST_NAME", "firstName"]);
    const last = textValue(row, ["FAMILY_NAME", "familyName"]);
    const pts = numberValue(row, ["PTS", "points"]);
    if (!team || pts == null || (!first && !last)) return [];
    return [{
      team,
      name: `${first} ${last}`.trim(),
      pts,
      reb: statNumber(row, "REB"),
      ast: statNumber(row, "AST"),
      plusMinus: numberValue(row, ["PLUS_MINUS", "plusMinusPoints"]),
    }];
  });
}

function parseRun(rows: Record<string, unknown>[]): ScoringRun | null {
  const row = rows[0];
  if (!row) return null;
  const team = textValue(row, ["TEAM", "team"]);
  const points = numberValue(row, ["POINTS", "points"]);
  if (!team || points == null) return null;
  return {
    team,
    points,
    startPeriod: statNumber(row, "START_PERIOD"),
    endPeriod: statNumber(row, "END_PERIOD"),
    startClock: textValue(row, ["START_CLOCK", "start_clock"]),
    endClock: textValue(row, ["END_CLOCK", "end_clock"]),
  };
}

function parseLead(rows: Record<string, unknown>[], awayAbbr: string, homeAbbr: string): LeadSnapshot | null {
  const row = rows[0];
  if (!row) return null;
  const homeLead = numberValue(row, ["HOME_LEAD", "home_lead"]);
  const awayMargin = numberValue(row, ["AWAY_MARGIN", "away_margin"]);
  const homePoints = homeLead != null && homeLead > 0 ? homeLead : 0;
  const awayPoints = awayMargin != null && awayMargin < 0 ? -awayMargin : 0;
  if (homePoints >= awayPoints && homePoints > 0) {
    return {
      team: homeAbbr,
      points: homePoints,
      period: statNumber(row, "HOME_LEAD_PERIOD"),
      clock: textValue(row, ["HOME_LEAD_CLOCK", "home_lead_clock"]),
    };
  }
  if (awayPoints > 0) {
    return {
      team: awayAbbr,
      points: awayPoints,
      period: statNumber(row, "AWAY_LEAD_PERIOD"),
      clock: textValue(row, ["AWAY_LEAD_CLOCK", "away_lead_clock"]),
    };
  }
  return null;
}

async function loadMatchupGameEvidenceUncached(game: MatchupEvidenceInput): Promise<MatchupGameEvidence> {
  const result = await queryRows(evidenceSql(game));
  const row = result.rows[0] ?? {};
  const wanted = new Set([game.away.abbr, game.home.abbr]);
  const teamRows = recordList(row.TEAM_LINES);
  const teamLines = teamRows.flatMap(teamRow => {
    const parsed = parseTeamLine(teamRow);
    return parsed && wanted.has(parsed.team) ? [parsed] : [];
  });
  const gameId = textValue(teamRows[0] ?? {}, ["GAME_ID", "game_id"]) || game.id;
  const quarterRows = recordList(row.QUARTERS);
  const runRows = recordList(row.RUNS);
  const leadRow = recordObject(row.LEAD);
  const playerRows = recordList(row.PLAYERS);
  const expectedScores = new Map([
    [game.away.abbr, game.awayScore],
    [game.home.abbr, game.homeScore],
  ]);
  const quarters = parseQuarters(quarterRows);
  const finalQuarter = quarters[quarters.length - 1];
  const scoreConflict = teamLines.some(line => {
    const expected = expectedScores.get(line.team);
    return expected != null && line.pts !== expected;
  }) || !!finalQuarter && (
    game.awayScore != null && finalQuarter.awayTotal !== game.awayScore
    || game.homeScore != null && finalQuarter.homeTotal !== game.homeScore
  );
  const errors = result.error ? [result.error] : [];
  if (scoreConflict) {
    return { gameId, teamLines: [], quarters: [], players: [], scoringRun: null, largestLead: null, errors, scoreConflict: true };
  }
  return {
    gameId,
    teamLines,
    quarters,
    players: parsePlayers(playerRows),
    scoringRun: parseRun(runRows),
    largestLead: parseLead(leadRow ? [leadRow] : [], game.away.abbr, game.home.abbr),
    errors,
    scoreConflict: false,
  };
}

const evidenceCache = new Map<string, Promise<MatchupGameEvidence>>();

export function loadMatchupGameEvidence(game: MatchupEvidenceInput): Promise<MatchupGameEvidence> {
  const key = JSON.stringify([game.id, game.date, game.away.abbr, game.home.abbr, game.awayScore ?? null, game.homeScore ?? null]);
  const cached = evidenceCache.get(key);
  if (cached) return cached;
  const request = loadMatchupGameEvidenceUncached(game);
  evidenceCache.set(key, request);
  request.then(result => {
    if (result.errors.length) evidenceCache.delete(key);
  }, () => evidenceCache.delete(key));
  return request;
}
