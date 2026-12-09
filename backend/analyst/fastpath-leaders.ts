import { objectValue } from "./python-tools.js";
import type { AnswerSubmission } from "./submit-tool.js";
import { askClauses } from "./verify-answer.js";
import { TEAM_ENTITIES } from "./verify-vocabulary.js";
import {
    decimalString,
    deterministicCompositionNote,
    finiteNumber,
    percentageMetric,
    questionSeasonLabels,
    statMetricMatches,
    STAT_METRIC_BY_KEY,
    uniqueColumns,
} from "./fastpath-shared.js";
import type { StatMetricKey, StatMetricSpec } from "./fastpath-shared.js";

export type LeaderScope = { kind: "team"; team: string } | { kind: "league" };

export type LeaderRequest = {
    metric: StatMetricSpec;
    statCategory: string;
    scope: LeaderScope;
    season?: string;
};

const LEADER_STAT_CATEGORY = new Map<StatMetricKey, string>([
    ["points_per_game", "PPG"], ["total_points", "PTS"],
    ["rebounds_per_game", "RPG"], ["total_rebounds", "REB"],
    ["assists_per_game", "APG"], ["total_assists", "AST"],
    ["steals_per_game", "SPG"], ["total_steals", "STL"],
    ["blocks_per_game", "BPG"], ["total_blocks", "BLK"],
    ["minutes_per_game", "MPG"], ["total_minutes", "MIN"],
    ["field_goal_percentage", "FG_PCT"], ["three_point_percentage", "FG3_PCT"],
    ["free_throw_percentage", "FT_PCT"], ["true_shooting", "TS_PCT"],
]);

const LEADER_SHAPE_RE = /^\s*who\s+(?:currently\s+)?(leads|led)\b/i;
const LEADER_DISQUALIFIER_RE = /\b(?:among|rookies?|sophomores?|veterans?|starters?|bench|guards?|forwards?|centers?|since|before|after|at least|minimum|maximum|threshold|more than|fewer than|less than|greater than|under|over|above|below|compare[sd]?|comparison|versus|vs\.?|between|rank(?:ed|ing)?|top\s+(?:\d+|one|two|three|four|five|six|seven|eight|nine|ten)|bottom\s+(?:\d+|one|two|three|four|five)|playoffs?|postseason|home|road|away|clutch|quarter|halftime|overtime|era|career|all[-\s]time)\b/i;
const LEADER_EXACT_TAIL_RE = /\s+and\s+what\s+(?:is|are)\s+(?:their|his|her|its)\s+(?:exact\s+)?[\w\s%'-]+$/i;

function leaderTeamCodes(text: string): string[] {
    const codes: string[] = [];
    for (const [code, variants] of Object.entries(TEAM_ENTITIES)) {
        const explicitCode = new RegExp(`\\b${code}\\b`).test(text);
        const named = variants.slice(1).some(variant => new RegExp(`\\b${variant.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\ /g, "\\s+")}\\b`, "i").test(text));
        if (explicitCode || named)
            codes.push(code);
    }
    return [...new Set(codes)];
}

export function leaderFastPathRequest(question: string | undefined): LeaderRequest | undefined {
    if (!question)
        return undefined;
    const clauses = askClauses(question);
    if (clauses.length !== 1)
        return undefined;
    const clause = clauses[0];
    if (!clause)
        return undefined;
    const shape = LEADER_SHAPE_RE.exec(clause);
    if (!shape || LEADER_DISQUALIFIER_RE.test(clause) || /[,;&/]/.test(clause))
        return undefined;
    const core = clause.replace(LEADER_EXACT_TAIL_RE, "");
    if (/\b(?:and|or|plus|also|as well as)\b/i.test(core))
        return undefined;
    const metrics = statMetricMatches(clause)
        .map(key => STAT_METRIC_BY_KEY.get(key))
        .filter((spec): spec is StatMetricSpec => spec !== undefined);
    if (metrics.length !== 1)
        return undefined;
    const metric = metrics[0];
    const statCategory = metric ? LEADER_STAT_CATEGORY.get(metric.key) : undefined;
    if (!metric || !statCategory)
        return undefined;
    const seasons = questionSeasonLabels(clause);
    if (seasons.length > 1 || (shape[1]?.toLowerCase() === "led" && seasons.length !== 1))
        return undefined;
    const teams = leaderTeamCodes(clause);
    const explicitLeague = /\b(?:league|nba)\b/i.test(clause);
    if (teams.length > 1 || (teams.length === 1 && explicitLeague))
        return undefined;
    const team = teams[0];
    let scope: LeaderScope | undefined;
    if (team)
        scope = { kind: "team", team };
    else if (explicitLeague)
        scope = { kind: "league" };
    if (!scope)
        return undefined;
    return { metric, statCategory, scope, ...(seasons[0] ? { season: seasons[0] } : {}) };
}

const LEADER_SEASON_METRIC_COLUMN = new Map<string, string>([
    ["PPG", "pts"], ["RPG", "reb"], ["APG", "ast"], ["SPG", "stl"], ["BPG", "blk"],
    ["MPG", "min"], ["FG_PCT", "fg_pct"], ["FG3_PCT", "fg3_pct"], ["FT_PCT", "ft_pct"], ["TS_PCT", "ts_pct"],
]);

const LEADER_COUNTING_TABLE = new Map<string, string>([
    ["PTS", "pts"], ["REB", "reb"], ["AST", "ast"], ["STL", "stl"], ["BLK", "blk"], ["MIN", "pts"],
]);

function sqlLiteral(value: string): string {
    return `'${value.replace(/'/g, "''")}'`;
}

export function leaderFastPathSql(request: LeaderRequest, effectiveSeason: string, currentSeason: string): string | undefined {
    if (!/^\d{4}-\d{2}$/.test(effectiveSeason) || !/^\d{4}-\d{2}$/.test(currentSeason))
        return undefined;
    const seasonWhere = `_season = ${sqlLiteral(effectiveSeason)}`;
    const teamWhere = request.scope.kind === "team" ? ` AND TEAM = ${sqlLiteral(request.scope.team)}` : "";
    const category = request.statCategory;
    if (category === "FG3_PCT") {
        return `SELECT PLAYER, TEAM, GP, MIN, FG3_PCT, _season AS SEASON FROM silver_leaders_pts WHERE ${seasonWhere}${teamWhere} AND FG3M >= 82 ORDER BY FG3_PCT DESC, GP DESC, PLAYER LIMIT 2`;
    }
    const countingTable = LEADER_COUNTING_TABLE.get(category);
    if (countingTable) {
        const metricSelect = category === "MIN" ? "MIN" : category;
        return `SELECT PLAYER, TEAM, GP, MIN, ${metricSelect}, _season AS SEASON FROM silver_leaders_${countingTable} WHERE ${seasonWhere}${teamWhere} ORDER BY ${metricSelect} DESC, GP DESC, PLAYER LIMIT 2`;
    }
    const historicalColumn = LEADER_SEASON_METRIC_COLUMN.get(category);
    if (!historicalColumn)
        return undefined;
    const current = effectiveSeason === currentSeason;
    const table = current ? "silver_player_season" : "silver_hist_player_seasons";
    const playerColumn = current ? "PLAYER" : "player_name";
    const teamColumn = current ? "TEAM" : "team_abbreviation";
    const gamesColumn = current ? "GP" : "gp";
    const metricColumn = current ? category : historicalColumn;
    const teamFilter = request.scope.kind === "team" ? ` AND s.${teamColumn} = ${sqlLiteral(request.scope.team)}` : "";
    const floor = category === "TS_PCT" ? " AND l.MIN >= 1000" : ["PPG", "RPG", "APG", "SPG", "BPG"].includes(category) ? " AND l.MIN >= 500" : "";
    return `SELECT s.${playerColumn} AS PLAYER, s.${teamColumn} AS TEAM, s.${gamesColumn} AS GP, l.MIN, s.${metricColumn} AS ${category}, s._season AS SEASON FROM ${table} s JOIN silver_leaders_pts l ON l.PLAYER = s.${playerColumn} AND l.TEAM = s.${teamColumn} AND l._season = s._season WHERE s.${seasonWhere}${teamFilter}${floor} ORDER BY s.${metricColumn} DESC, s.${gamesColumn} DESC, s.${playerColumn} LIMIT 2`;
}

export type LeaderFacts = {
    player: string;
    playerColumn: string;
    team: string;
    teamColumn: string;
    season: string;
    metric: StatMetricKey;
    statCategory: string;
    metricColumn: string;
    value: number;
    valueKind: "per_game" | "total" | "fraction_0_1" | "pct_0_100";
    scope: LeaderScope;
    games: number | null;
    gamesColumn?: string;
    minutes: number | null;
    minutesColumn?: string;
    qualification?: string;
    ref: string;
};

function rowValue(row: Record<string, unknown>, keys: string[]): { key: string; value: unknown } | undefined {
    for (const [key, value] of Object.entries(row))
        if (keys.includes(key.toLowerCase()))
            return { key, value };
    return undefined;
}

function normalizedLeaderCategory(value: unknown): string | undefined {
    if (typeof value !== "string")
        return undefined;
    const normalized = value.trim().toUpperCase().replace(/-/g, "_");
    return normalized || undefined;
}

function leaderValueKind(metric: StatMetricKey): LeaderFacts["valueKind"] {
    if (metric.endsWith("_per_game"))
        return "per_game";
    if (metric.startsWith("total_"))
        return "total";
    if (metric === "true_shooting")
        return "fraction_0_1";
    if (percentageMetric(metric))
        return "fraction_0_1";
    return "per_game";
}

export function readLeaderFacts(toolName: string, args: unknown, domain: unknown, ref: string, request: LeaderRequest): LeaderFacts | undefined {
    if (toolName !== "sql_exec")
        return undefined;
    const argObj = objectValue(args) ?? {};
    const sql = typeof argObj.sql === "string" ? argObj.sql : "";
    const normalizedSql = sql.trim().toLowerCase().replace(/\s+/g, " ");
    const category = request.statCategory;
    if (!normalizedSql.includes(` as ${category.toLowerCase()}`) && !["PTS", "REB", "AST", "STL", "BLK", "MIN", "FG3_PCT"].includes(category))
        return undefined;
    if (!normalizedSql.includes(" order by ") || !normalizedSql.includes(" desc") || !normalizedSql.endsWith("limit 2"))
        return undefined;
    const seasonMatches = [...sql.matchAll(/_season\s*=\s*'(\d{4}-\d{2})'/gi)].map(match => match[1]);
    const season = seasonMatches[seasonMatches.length - 1];
    if (!season || (request.season && request.season !== season))
        return undefined;
    const teamMatch = /\bteam\s*=\s*'([A-Z]{3})'/i.exec(sql);
    if (request.scope.kind === "team" && teamMatch?.[1]?.toUpperCase() !== request.scope.team)
        return undefined;
    if (request.scope.kind === "league" && teamMatch)
        return undefined;
    const seasonBacked = !["PTS", "REB", "AST", "STL", "BLK", "MIN", "FG3_PCT"].includes(category);
    if (seasonBacked && !normalizedSql.includes(" from silver_player_season ") && !normalizedSql.includes(" from silver_hist_player_seasons "))
        return undefined;
    if (!seasonBacked && !normalizedSql.includes(" from silver_leaders_"))
        return undefined;
    const floorCount = (normalizedSql.match(/>=/g) ?? []).length;
    const expectedFloor = ["PPG", "RPG", "APG", "SPG", "BPG"].includes(category) ? 1 : category === "TS_PCT" || category === "FG3_PCT" ? 1 : 0;
    if (floorCount !== expectedFloor)
        return undefined;
    if (["PPG", "RPG", "APG", "SPG", "BPG"].includes(category) && !normalizedSql.includes("l.min >= 500"))
        return undefined;
    if (category === "TS_PCT" && !normalizedSql.includes("l.min >= 1000"))
        return undefined;
    if (category === "FG3_PCT" && !normalizedSql.includes("fg3m >= 82"))
        return undefined;
    const data = objectValue(domain);
    if (!data || data.ok !== true)
        return undefined;
    const meta = objectValue(data.meta) ?? {};
    if (meta.completeness !== undefined && meta.completeness !== "complete")
        return undefined;
    const rows = Array.isArray(data.rows) ? data.rows.map(objectValue).filter((row): row is Record<string, unknown> => row !== undefined) : [];
    const lead = rows[0];
    if (!lead)
        return undefined;
    const player = rowValue(lead, ["player", "player_name", "playername"]);
    const team = rowValue(lead, ["team", "team_abbreviation", "teamabbreviation", "abbrev"]);
    const metricColumn = rowValue(lead, [request.statCategory.toLowerCase()]);
    if (!player || typeof player.value !== "string" || !player.value.trim() || !team || typeof team.value !== "string" || !metricColumn)
        return undefined;
    const value = finiteNumber(metricColumn.value);
    if (value === null)
        return undefined;
    const second = rows[1];
    if (second) {
        const secondValue = finiteNumber(rowValue(second, [request.statCategory.toLowerCase()])?.value);
        if (secondValue === value)
            return undefined;
    }
    const rowTeam = String(team.value).trim().toUpperCase();
    if (request.scope.kind === "team" && rowTeam !== request.scope.team)
        return undefined;
    const gamesEntry = rowValue(lead, ["gp", "games", "games_played"]);
    const minutesEntry = rowValue(lead, ["min", "total_minutes", "minutes"]);
    const games = finiteNumber(gamesEntry?.value);
    const minutes = finiteNumber(minutesEntry?.value);
    const qualification = ["PPG", "RPG", "APG", "SPG", "BPG"].includes(request.statCategory)
        ? "500+ total minutes"
        : request.statCategory === "TS_PCT"
            ? "1,000+ total minutes"
            : request.statCategory === "FG3_PCT"
                ? "82+ made threes"
                : undefined;
    return {
        player: player.value.trim(),
        playerColumn: player.key,
        team: rowTeam,
        teamColumn: team.key,
        season,
        metric: request.metric.key,
        statCategory: request.statCategory,
        metricColumn: metricColumn.key,
        value,
        valueKind: leaderValueKind(request.metric.key),
        scope: request.scope,
        games,
        ...(gamesEntry ? { gamesColumn: gamesEntry.key } : {}),
        minutes,
        ...(minutesEntry ? { minutesColumn: minutesEntry.key } : {}),
        ...(qualification ? { qualification } : {}),
        ref,
    };
}

function formatLeaderValue(facts: LeaderFacts): string {
    if (facts.valueKind === "fraction_0_1")
        return `${decimalString(facts.value, 2)}%`;
    if (facts.valueKind === "pct_0_100")
        return `${decimalString(facts.value)}%`;
    return decimalString(facts.value);
}

function leaderScopeText(facts: LeaderFacts): string {
    if (facts.scope.kind === "league")
        return "the league";
    const variants = TEAM_ENTITIES[facts.scope.team] ?? [];
    const nickname = variants[variants.length - 1] ?? facts.scope.team;
    const display = nickname.split(/\s+/).map(part => part ? part[0]!.toUpperCase() + part.slice(1) : part).join(" ");
    return `the ${display}`;
}

function composeLeaderSentence(facts: LeaderFacts): string {
    const spec = STAT_METRIC_BY_KEY.get(facts.metric)!;
    const value = formatLeaderValue(facts);
    const scope = leaderScopeText(facts);
    let text: string;
    if (facts.valueKind === "total")
        text = `In ${facts.season}, ${facts.player} leads ${scope} with ${value} ${spec.label}.`;
    else if (percentageMetric(facts.metric))
        text = `In ${facts.season}, ${facts.player} leads ${scope} in ${spec.label} at ${value}.`;
    else
        text = `In ${facts.season}, ${facts.player} leads ${scope} at ${value} ${spec.label}.`;
    if (facts.qualification) {
        text += ` Qualification: ${facts.qualification}`;
        if (/minute/i.test(facts.qualification) && facts.minutes !== null)
            text += `; ${decimalString(facts.minutes)} minutes${facts.games !== null ? ` over ${decimalString(facts.games)} games` : ""}`;
        text += ".";
    }
    return text;
}

function leaderSourceColumns(facts: LeaderFacts): string[] {
    return uniqueColumns([facts.playerColumn, facts.teamColumn, facts.metricColumn, facts.gamesColumn, facts.minutesColumn]);
}

function composeLeaderArtifacts(facts: LeaderFacts): Record<string, unknown>[] {
    const spec = STAT_METRIC_BY_KEY.get(facts.metric)!;
    const row: Record<string, unknown> = {
        player: facts.player,
        team: facts.team,
        season: facts.season,
        value: facts.value,
    };
    if (facts.games !== null)
        row.games = facts.games;
    if (facts.qualification)
        row.qualification = facts.qualification;
    const columns: Record<string, unknown>[] = [
        { key: "player", label: "Player" },
        { key: "team", label: "Team" },
        { key: "season", label: "Season" },
        { key: "value", label: spec.label, numeric: true },
    ];
    if (facts.games !== null)
        columns.push({ key: "games", label: "Games", numeric: true });
    if (facts.qualification)
        columns.push({ key: "qualification", label: "Qualification" });
    return [{
        kind: "table",
        title: `${facts.player} ${facts.season} ${spec.label} leader`,
        columns,
        rows: [row],
        footnote: `deterministic-composition provenance: the first row of the verified get_leaders ${facts.statCategory} board; the value is the exact source value on the board's published scale.`,
        sources: [{ ref: facts.ref, rows: [0], columns: leaderSourceColumns(facts) }],
    }];
}

export function composeLeaderSubmission(facts: LeaderFacts): AnswerSubmission {
    return {
        blocks: [{ text: composeLeaderSentence(facts), anchors: [{ ref: facts.ref, row: 0, columns: leaderSourceColumns(facts) }] }],
        artifacts: composeLeaderArtifacts(facts),
        host_notes: [deterministicCompositionNote("player_leader", facts.ref)],
    };
}
