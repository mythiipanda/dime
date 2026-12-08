import { objectValue } from "./python-tools.js";
import type { AnswerSubmission } from "./submit-tool.js";
import { askClauses } from "./verify-answer.js";
import { normalizeEntityText } from "./semantic-evidence.js";

export type CapSheetFacts = {
    team: string;
    season: string;
    payroll: number;
    rosterPayroll: number | null;
    deadMoney: number | null;
    cap: number | null;
    tax: number | null;
    apron1: number | null;
    apron2: number | null;
    roomUnderApron1: number | null;
    roomUnderApron2: number | null;
    ref: string;
};

function finiteNumber(value: unknown): number | null {
    return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function capFrameOrdered(cap: number | null, tax: number | null, apron1: number | null, apron2: number | null): boolean {
    for (const value of [cap, tax, apron1, apron2])
        if (value !== null && value <= 0)
            return false;
    if (cap !== null && tax !== null && cap >= tax)
        return false;
    if (tax !== null && apron1 !== null && tax > apron1)
        return false;
    if (apron1 !== null && apron2 !== null && apron1 >= apron2)
        return false;
    if (cap !== null && apron1 !== null && cap >= apron1)
        return false;
    return true;
}

function partialPayrollSignals(row: Record<string, unknown>): boolean {
    if (row.amount_unknown === true)
        return true;
    if (row.population_complete === false || row.supports_team_total === false)
        return true;
    const rowsPresent = finiteNumber(row.roster_rows_present);
    const rowsExpected = finiteNumber(row.roster_rows_expected);
    if (rowsPresent !== null && rowsExpected !== null && rowsExpected > 0 && rowsPresent < rowsExpected)
        return true;
    const semantics = row.payroll_semantics;
    if (typeof semantics === "string" && semantics !== "exact")
        return true;
    for (const key of ["room_under_apron1", "room_under_apron2"]) {
        if (!(key in row))
            continue;
        if (row[key] === null)
            return true;
        if (row[key] === undefined && finiteNumber(row[`${key}_upper_bound`]) !== null)
            return true;
    }
    return false;
}

function readCapSheetFacts(toolName: string, args: unknown, domain: unknown, ref: string): CapSheetFacts | undefined {
    if (toolName !== "get_cap_ledger")
        return undefined;
    const argObj = objectValue(args);
    if (!argObj || typeof argObj.team !== "string" || !argObj.team.trim())
        return undefined;
    const data = objectValue(domain);
    if (!data || data.ok !== true || resultIsTruncated(data))
        return undefined;
    const rows = Array.isArray(data.rows) ? data.rows : [];
    if (rows.length !== 1)
        return undefined;
    const row = objectValue(rows[0]);
    if (!row)
        return undefined;
    const payroll = finiteNumber(row.payroll);
    if (payroll === null || payroll <= 0)
        return undefined;
    if (partialPayrollSignals(row))
        return undefined;
    const meta = objectValue(data.meta) ?? {};
    const season = typeof meta.season === "string" && meta.season.trim() ? directSeasonLabel(meta.season) ?? "" : "";
    if (!season)
        return undefined;
    const rowTeam = typeof row.team === "string" && row.team.trim() ? row.team : "";
    if (normalizeCompositionEntityText(rowTeam, true) !== normalizeCompositionEntityText(argObj.team, true))
        return undefined;
    if (typeof argObj.season === "string" && argObj.season.trim() && argObj.season.trim() !== season)
        return undefined;
    const cap = finiteNumber(meta.cap);
    const tax = finiteNumber(meta.tax);
    const apron1 = finiteNumber(meta.apron1);
    const apron2 = finiteNumber(meta.apron2);
    if (!capFrameOrdered(cap, tax, apron1, apron2))
        return undefined;
    const roomUnderApron1Row = finiteNumber(row.room_under_apron1);
    const roomUnderApron2Row = finiteNumber(row.room_under_apron2);
    if (apron1 !== null && roomUnderApron1Row !== null && roomUnderApron1Row !== apron1 - payroll)
        return undefined;
    if (apron2 !== null && roomUnderApron2Row !== null && roomUnderApron2Row !== apron2 - payroll)
        return undefined;
    return {
        team: String(row.team ?? argObj.team).toUpperCase(),
        season,
        payroll,
        rosterPayroll: finiteNumber(row.roster_payroll),
        deadMoney: finiteNumber(row.dead_money),
        cap,
        tax,
        apron1,
        apron2,
        roomUnderApron1: roomUnderApron1Row ?? (apron1 === null ? null : apron1 - payroll),
        roomUnderApron2: roomUnderApron2Row ?? (apron2 === null ? null : apron2 - payroll),
        ref,
    };
}

export type CapSheetFastPath = {
    observe: (toolName: string, args: unknown, domain: unknown, failed: boolean, ref: string | undefined) => void;
    facts: () => CapSheetFacts | undefined;
};

const METADATA_ONLY_TOOLS = new Set(["warehouse_schema", "get_warehouse_freshness"]);

export function createCapSheetFastPath(): CapSheetFastPath {
    let disqualified = false;
    let candidate: CapSheetFacts | undefined;
    let sawRetrieval = false;
    return {
        observe(toolName, args, domain, failed, ref) {
            if (disqualified)
                return;
            if (METADATA_ONLY_TOOLS.has(toolName))
                return;
            if (failed) {
                disqualified = true;
                return;
            }
            const read = readCapSheetFacts(toolName, args, domain, ref ?? "");
            if (!read) {
                disqualified = true;
                return;
            }
            if (sawRetrieval) {
                if (!candidate || candidate.team !== read.team || candidate.season !== read.season) {
                    disqualified = true;
                    return;
                }
                const frameKeys = ["cap", "tax", "apron1", "apron2", "payroll"] as const;
                for (const key of frameKeys) {
                    if (candidate[key] !== read[key]) {
                        disqualified = true;
                        return;
                    }
                }
            }
            sawRetrieval = true;
            candidate = read;
        },
        facts() {
            return disqualified || !sawRetrieval ? undefined : candidate;
        },
    };
}

function formatMoneyExact(value: number): string {
    return `$${Math.round(value).toLocaleString("en-US")}`;
}

function composeCapSheetArtifacts(facts: CapSheetFacts): Record<string, unknown>[] {
    const rows: Record<string, unknown>[] = [{ measure: "Payroll", value: facts.payroll }];
    if (facts.rosterPayroll !== null)
        rows.push({ measure: "Roster payroll", value: facts.rosterPayroll });
    if (facts.deadMoney !== null)
        rows.push({ measure: "Dead money", value: facts.deadMoney });
    if (facts.cap !== null)
        rows.push({ measure: "Salary cap", value: facts.cap });
    if (facts.tax !== null)
        rows.push({ measure: "Luxury tax line", value: facts.tax });
    if (facts.apron1 !== null)
        rows.push({ measure: "First apron", value: facts.apron1 });
    if (facts.apron2 !== null)
        rows.push({ measure: "Second apron", value: facts.apron2 });
    if (facts.roomUnderApron1 !== null)
        rows.push({ measure: "Room below first apron", value: facts.roomUnderApron1 });
    if (facts.roomUnderApron2 !== null)
        rows.push({ measure: "Room below second apron", value: facts.roomUnderApron2 });
    return [{
        kind: "table",
        title: `${facts.team} ${facts.season} payroll vs the apron lines`,
        columns: [
            { key: "measure", label: "Measure" },
            { key: "value", label: "Value", numeric: true },
        ],
        rows,
        footnote: "deterministic-composition provenance: salary-ledger basis; apron room derived as line minus payroll.",
        ...(facts.ref ? { sources: [{ ref: facts.ref }] } : {}),
    }];
}

function composeCapSheetBlocks(facts: CapSheetFacts): { text: string; anchors?: { ref: string; row: number; columns: string[] }[] }[] {
    const anchors = facts.ref ? [{ ref: facts.ref, row: 0, columns: ["team", "payroll"] }] : undefined;
    const sentences = [`The ${facts.team} payroll for ${facts.season} is exactly ${formatMoneyExact(facts.payroll)} on the salary-ledger basis.`];
    if (facts.apron1 !== null && facts.roomUnderApron1 !== null) {
        sentences.push(facts.roomUnderApron1 >= 0
            ? `The first apron for ${facts.season} is ${formatMoneyExact(facts.apron1)}, leaving ${facts.team} ${formatMoneyExact(facts.roomUnderApron1)} of room below the first apron.`
            : `The first apron for ${facts.season} is ${formatMoneyExact(facts.apron1)}, so ${facts.team} sits ${formatMoneyExact(-facts.roomUnderApron1)} over the first apron.`);
    }
    if (facts.apron2 !== null && facts.roomUnderApron2 !== null) {
        sentences.push(facts.roomUnderApron2 >= 0
            ? `Against the second apron of ${formatMoneyExact(facts.apron2)}, the room is ${formatMoneyExact(facts.roomUnderApron2)}.`
            : `Against the second apron of ${formatMoneyExact(facts.apron2)}, they are ${formatMoneyExact(-facts.roomUnderApron2)} over.`);
    }
    return [{ text: sentences.join(" "), ...(anchors ? { anchors } : {}) }];
}

export function composeCapSheetSubmission(facts: CapSheetFacts): AnswerSubmission {
    return {
        blocks: composeCapSheetBlocks(facts),
        artifacts: composeCapSheetArtifacts(facts),
        host_notes: [deterministicCompositionNote("cap_sheet", facts.ref)],
    };
}

type StatMetricKey =
    | "points_per_game" | "rebounds_per_game" | "assists_per_game" | "steals_per_game" | "blocks_per_game" | "minutes_per_game"
    | "total_points" | "total_rebounds" | "total_assists" | "total_steals" | "total_blocks" | "total_minutes"
    | "games_played" | "field_goal_percentage" | "three_point_percentage" | "free_throw_percentage" | "effective_field_goal_percentage"
    | "true_shooting" | "usage_rate" | "offensive_rating" | "defensive_rating" | "net_rating"
    | "wins" | "losses" | "win_percentage" | "pace" | "pie";

type StatMetricSpec = {
    key: StatMetricKey;
    label: string;
    terms: string[];
};

const SIMPLE_STAT_METRICS: StatMetricSpec[] = [
    { key: "points_per_game", label: "points per game", terms: ["points per game", "ppg", "scoring average"] },
    { key: "rebounds_per_game", label: "rebounds per game", terms: ["rebounds per game", "rpg", "rebounding average"] },
    { key: "assists_per_game", label: "assists per game", terms: ["assists per game", "apg", "playmaking average"] },
    { key: "steals_per_game", label: "steals per game", terms: ["steals per game", "spg"] },
    { key: "blocks_per_game", label: "blocks per game", terms: ["blocks per game", "bpg"] },
    { key: "minutes_per_game", label: "minutes per game", terms: ["minutes per game", "mpg"] },
    { key: "total_points", label: "total points", terms: ["total points", "points total", "points"] },
    { key: "total_rebounds", label: "total rebounds", terms: ["total rebounds", "rebounds total", "rebounds"] },
    { key: "total_assists", label: "total assists", terms: ["total assists", "assists total", "assists"] },
    { key: "total_steals", label: "total steals", terms: ["total steals", "steals total", "steals"] },
    { key: "total_blocks", label: "total blocks", terms: ["total blocks", "blocks total", "blocks"] },
    { key: "total_minutes", label: "total minutes", terms: ["total minutes", "minutes total", "minutes"] },
    { key: "games_played", label: "games played", terms: ["games played", "games"] },
    { key: "field_goal_percentage", label: "field goal percentage", terms: ["field goal percentage", "field goal pct", "fg%", "fg pct"] },
    { key: "three_point_percentage", label: "three-point percentage", terms: ["three point percentage", "three-point percentage", "three point pct", "three-point pct", "3p%", "3pt%", "3p pct"] },
    { key: "free_throw_percentage", label: "free throw percentage", terms: ["free throw percentage", "free throw pct", "ft%", "ft pct"] },
    { key: "effective_field_goal_percentage", label: "effective field goal percentage", terms: ["effective field goal percentage", "efg%", "efg"] },
    { key: "true_shooting", label: "true shooting percentage", terms: ["true shooting percentage", "true shooting", "ts%", "ts pct"] },
    { key: "usage_rate", label: "usage rate", terms: ["usage rate", "usg%", "usage"] },
    { key: "offensive_rating", label: "offensive rating", terms: ["offensive rating", "ortg", "offensive rtg"] },
    { key: "defensive_rating", label: "defensive rating", terms: ["defensive rating", "drtg", "defensive rtg"] },
    { key: "net_rating", label: "net rating", terms: ["net rating", "net rtg", "netrtg"] },
    { key: "wins", label: "wins", terms: ["wins", "win total", "win"] },
    { key: "losses", label: "losses", terms: ["losses", "loss total", "loss", "lose"] },
    { key: "win_percentage", label: "win percentage", terms: ["win percentage", "win pct", "win%", "winning percentage"] },
    { key: "pace", label: "pace", terms: ["pace"] },
    { key: "pie", label: "PIE", terms: ["pie"] },
];

const STAT_METRIC_BY_KEY = new Map(SIMPLE_STAT_METRICS.map(spec => [spec.key, spec]));

function escapedTerm(term: string): string {
    return term.replace(/[.*+?^${}()|[\]\\%]/g, "\\$&");
}

function statTermRegex(term: string): RegExp {
    return new RegExp(`(?<![\\w%+/-])${escapedTerm(term)}(?![\\w%+/-])`, "gi");
}

type MetricMatch = { key: StatMetricKey; start: number; end: number };

function statMetricMatches(text: string): StatMetricKey[] {
    const candidates: MetricMatch[] = [];
    for (const spec of SIMPLE_STAT_METRICS) {
        for (const term of spec.terms) {
            for (const match of text.matchAll(statTermRegex(term))) {
                const start = match.index ?? 0;
                candidates.push({ key: spec.key, start, end: start + match[0].length });
            }
        }
    }
    const chosen: MetricMatch[] = [];
    for (const candidate of [...candidates].sort((a, b) => (b.end - b.start) - (a.end - a.start) || a.start - b.start)) {
        if (!chosen.some(existing => candidate.start < existing.end && existing.start < candidate.end))
            chosen.push(candidate);
    }
    const keys: StatMetricKey[] = [];
    for (const match of chosen.sort((a, b) => a.start - b.start))
        if (!keys.includes(match.key))
            keys.push(match.key);
    return keys;
}

type SolvedQuestionClass =
    | { kind: "cap_sheet" }
    | { kind: "stat_lookup"; metric: StatMetricSpec };

const CAP_COMPOSITION_RE = /\b(?:payroll|cap sheet|cap room|cap space|apron|luxury tax|tax line)\b/i;

function capConjunctionsStayInClass(clause: string): boolean {
    if (/\b(?:who|when|why|where)\b/i.test(clause))
        return false;
    const capConjunct = /\b(?:payroll|cap|apron|luxury tax|tax line|room|space)\b/i;
    return clause.split(/\b(?:and|or|plus|also|as well as)\b/i).every(part => capConjunct.test(part));
}

function classifySolvedQuestion(question: string | undefined): SolvedQuestionClass | undefined {
    if (!question)
        return undefined;
    const clauses = askClauses(question);
    if (clauses.length !== 1)
        return undefined;
    const clause = clauses[0];
    if (!clause)
        return undefined;
    const metrics = statMetricMatches(clause)
        .map(key => STAT_METRIC_BY_KEY.get(key))
        .filter((spec): spec is StatMetricSpec => spec !== undefined);
    const cap = CAP_COMPOSITION_RE.test(clause);
    if (cap && metrics.length === 0 && capConjunctionsStayInClass(clause))
        return { kind: "cap_sheet" };
    const simpleLookup = !/\b(?:rank|ranks|ranked|ranking|leader|leaders|top|bottom|best|worst|most|fewest|highest|lowest)\b/i.test(clause)
        && !/\b(?:at least|more than|fewer than|less than|greater than|over|under|above|below)\s+\d/i.test(clause)
        && !/\b(?:against|home|road|away|clutch|playoffs?|without|when|before|after|since|quarter|halftime|overtime)\b/i.test(clause)
        && !/\bgame\s+\d+\b/i.test(clause);
    const lookupLead = clause.replace(/^\s*(?:(?:in|during|for)\s+)?\d{4}-\d{2}\s*,\s*/i, "");
    const directLookup = !/^\s*(?:did|does|do|was|were|is|are|has|have)\b/i.test(lookupLead) && !/[&/]/.test(clause) && !lookupLead.includes(",");
    const metric = metrics[0];
    if (!cap && metrics.length === 1 && metric && simpleLookup && directLookup && !/\b(?:and|or|versus|vs\.?|compare|compared|comparison|between|plus|also|along with|as well as)\b/i.test(clause))
        return { kind: "stat_lookup", metric };
    return undefined;
}

function questionSeasonLabels(question: string): string[] {
    const labels: string[] = [];
    for (const match of question.matchAll(/\b((?:19|20)\d{2})-(\d{2})\b/g)) {
        const start = Number(match[1]);
        if ((start + 1) % 100 !== Number(match[2]))
            continue;
        const label = `${match[1]}-${match[2]}`;
        if (!labels.includes(label))
            labels.push(label);
    }
    return labels;
}

function normalizedTokens(text: string): string[] {
    return text.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().split(/[^a-z0-9]+/).filter(token => token.length > 0);
}

const NBA_TEAM_CODES = ["atl", "bos", "bkn", "cha", "chi", "cle", "dal", "den", "det", "gsw", "hou", "ind", "lac", "lal", "mem", "mia", "mil", "min", "nop", "nyk", "okc", "orl", "phi", "phx", "por", "sac", "sas", "tor", "uta", "was"];

const TEAM_CITY_ALIASES = new Map<string, string>([
    ["atlanta", "atl"], ["boston", "bos"], ["brooklyn", "bkn"], ["charlotte", "cha"], ["chicago", "chi"],
    ["cleveland", "cle"], ["dallas", "dal"], ["denver", "den"], ["detroit", "det"], ["goldenstate", "gsw"],
    ["houston", "hou"], ["indiana", "ind"], ["memphis", "mem"], ["miami", "mia"], ["milwaukee", "mil"],
    ["minnesota", "min"], ["neworleans", "nop"], ["oklahomacity", "okc"], ["orlando", "orl"], ["philadelphia", "phi"],
    ["phoenix", "phx"], ["portland", "por"], ["sacramento", "sac"], ["sanantonio", "sas"], ["toronto", "tor"],
    ["utah", "uta"], ["washington", "was"],
]);

function normalizeCompositionEntityText(value: unknown, teamReference = false): string {
    const canonical = normalizeEntityText(value);
    if (!teamReference && !NBA_TEAM_CODES.includes(canonical))
        return canonical;
    const compressed = String(value ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    return TEAM_CITY_ALIASES.get(compressed) ?? canonical;
}

function questionMentionsCompositionEntity(question: string, entity: string, teamReference = false): boolean {
    const target = normalizeCompositionEntityText(entity, teamReference);
    if (!target)
        return false;
    const entityQuestion = target === "was" ? question.replace(/\bWAS\b/g, "wizards").replace(/\bwas\b/gi, " ") : question;
    const tokens = normalizedTokens(entityQuestion);
    for (const size of [1, 2, 3, 4]) {
        for (let index = 0; index + size <= tokens.length; index += 1) {
            if (normalizeCompositionEntityText(tokens.slice(index, index + size).join(" "), teamReference) === target)
                return true;
        }
    }
    return false;
}

function directSeasonLabel(value: unknown): string | undefined {
    if (typeof value !== "string")
        return undefined;
    const match = /^(\d{4})-(\d{2})$/.exec(value.trim());
    if (!match || (Number(match[1]) + 1) % 100 !== Number(match[2]))
        return undefined;
    return `${match[1]}-${match[2]}`;
}

function endYearSeason(value: unknown): string | undefined {
    if (typeof value !== "number" || !Number.isInteger(value) || value < 1900 || value > 2200)
        return undefined;
    return `${value - 1}-${String(value % 100).padStart(2, "0")}`;
}

function readEvidenceSeason(row: Record<string, unknown>, data: Record<string, unknown>): { season: string; column?: string } | undefined {
    const semantics = objectValue(data.season_semantics);
    if ((Array.isArray(semantics?.contradictions) && semantics.contradictions.length > 0)
        || (Array.isArray(semantics?.ambiguities) && semantics.ambiguities.length > 0))
        return undefined;
    const labels: string[] = [];
    let seasonColumn: string | undefined;
    for (const key of ["_season", "season_label", "seasonlabel", "cap_season", "capseason"]) {
        const actualKey = Object.keys(row).find(candidate => candidate.toLowerCase() === key);
        const label = actualKey ? directSeasonLabel(row[actualKey]) : undefined;
        if (label) {
            labels.push(label);
            seasonColumn = actualKey;
        }
    }
    const seasonKey = Object.keys(row).find(candidate => candidate.toLowerCase() === "season");
    const endYear = seasonKey ? endYearSeason(row[seasonKey]) : undefined;
    if (endYear) {
        labels.push(endYear);
        seasonColumn ??= seasonKey;
    }
    const meta = objectValue(data.meta);
    for (const value of [meta?.season, meta?.cap_season, data.season]) {
        const label = directSeasonLabel(value);
        if (label)
            labels.push(label);
    }
    const uniformSeason = objectValue(objectValue(meta?.scope)?.uniform_season);
    const uniformLabel = directSeasonLabel(uniformSeason?.season_label);
    if (uniformLabel)
        labels.push(uniformLabel);
    const unique = [...new Set(labels)];
    const season = unique[0];
    return unique.length === 1 && season ? { season, ...(seasonColumn ? { column: seasonColumn } : {}) } : undefined;
}

const PLAYER_ENTITY_KEYS = new Set(["player", "player_name", "playername"]);
const TEAM_ENTITY_KEYS = new Set(["team", "team_name", "teamname", "team_abbreviation", "teamabbr", "team_tricode", "teamtricode"]);

function readEntity(row: Record<string, unknown>): { class: "player_stat" | "team_stat"; entity: string; column: string } | undefined {
    const entries = Object.entries(row).map(([key, value]) => ({ key, lower: key.toLowerCase(), value }));
    const player = entries.find(entry => PLAYER_ENTITY_KEYS.has(entry.lower) && typeof entry.value === "string" && entry.value.trim().length >= 2);
    if (player)
        return { class: "player_stat", entity: String(player.value).trim(), column: player.key };
    const team = entries.find(entry => TEAM_ENTITY_KEYS.has(entry.lower) && typeof entry.value === "string" && entry.value.trim().length >= 2);
    if (team)
        return { class: "team_stat", entity: String(team.value).trim(), column: team.key };
    return undefined;
}

function canonicalStatColumn(key: string): string | undefined {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]+/g, "");
    const aliases: Record<string, string> = {
        ppg: "points_per_game", pointspergame: "points_per_game",
        rpg: "rebounds_per_game", reboundspergame: "rebounds_per_game",
        apg: "assists_per_game", assistspergame: "assists_per_game",
        spg: "steals_per_game", stealspergame: "steals_per_game",
        bpg: "blocks_per_game", blockspergame: "blocks_per_game",
        mpg: "minutes_per_game", minutespergame: "minutes_per_game",
        pts: "points", points: "points", reb: "rebounds", rebounds: "rebounds", ast: "assists", assists: "assists",
        stl: "steals", steals: "steals", blk: "blocks", blocks: "blocks", tov: "turnovers", turnovers: "turnovers", min: "minutes", minutes: "minutes",
        totalpoints: "total_points", pointstotal: "total_points", ptstotal: "total_points",
        totalrebounds: "total_rebounds", reboundstotal: "total_rebounds", rebtotal: "total_rebounds",
        totalassists: "total_assists", assiststotal: "total_assists", asttotal: "total_assists",
        totalsteals: "total_steals", stealstotal: "total_steals", stltotal: "total_steals",
        totalblocks: "total_blocks", blockstotal: "total_blocks", blktotal: "total_blocks",
        totalminutes: "total_minutes", minutestotal: "total_minutes", mintotal: "total_minutes",
        gp: "games_played", gamesplayed: "games_played", games: "games_played",
        fgpct: "field_goal_percentage", fieldgoalpercentage: "field_goal_percentage",
        fg3pct: "three_point_percentage", threepointpercentage: "three_point_percentage", threeptpct: "three_point_percentage",
        ftpct: "free_throw_percentage", freethrowpercentage: "free_throw_percentage",
        efgpct: "effective_field_goal_percentage", effectivefieldgoalpercentage: "effective_field_goal_percentage",
        tspct: "true_shooting", trueshooting: "true_shooting", trueshootingpercentage: "true_shooting",
        usgpct: "usage_rate", usg: "usage_rate", usagerate: "usage_rate",
        offrating: "offensive_rating", offensiverating: "offensive_rating", ortg: "offensive_rating",
        defrating: "defensive_rating", defensiverating: "defensive_rating", drtg: "defensive_rating",
        netrating: "net_rating", netrtg: "net_rating",
        w: "wins", wins: "wins", l: "losses", losses: "losses",
        wpct: "win_percentage", winpct: "win_percentage", winpercentage: "win_percentage", winningpercentage: "win_percentage",
        pace: "pace", pie: "pie",
    };
    return aliases[normalized];
}

function canonicalUnit(value: unknown): string | undefined {
    if (typeof value !== "string" || !value.trim())
        return undefined;
    const normalized = value.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    if (["ratio", "fraction", "decimal_fraction"].includes(normalized))
        return "fraction_0_1";
    return normalized;
}

function columnUnit(data: Record<string, unknown>, column: string): string | undefined {
    const declared = objectValue(data.declared_column_semantics);
    for (const [key, raw] of Object.entries(declared ?? {})) {
        if (key.toLowerCase() !== column.toLowerCase())
            continue;
        const unit = canonicalUnit(objectValue(raw)?.unit);
        if (unit)
            return unit;
    }
    const units = objectValue(data.units);
    for (const [key, value] of Object.entries(units ?? {})) {
        if (key.toLowerCase() === column.toLowerCase()) {
            const unit = canonicalUnit(value);
            if (unit)
                return unit;
        }
    }
    const meta = objectValue(data.meta);
    for (const [key, value] of Object.entries(meta ?? {})) {
        if (key.toLowerCase() === `${column.toLowerCase()}_unit`) {
            const unit = canonicalUnit(value);
            if (unit)
                return unit;
        }
    }
    return undefined;
}

function metricFamily(metric: string): string {
    if (metric.endsWith("_per_game"))
        return metric.slice(0, -"_per_game".length);
    if (metric.startsWith("total_"))
        return metric.slice("total_".length);
    return metric;
}

function unitSupportsMetric(asked: StatMetricKey, columnMetric: string, unit: string | undefined): boolean {
    if (asked === columnMetric) {
        if (asked.endsWith("_per_game"))
            return unit === asked;
        if (asked.startsWith("total_"))
            return unit === asked;
        return true;
    }
    if (metricFamily(asked) !== metricFamily(columnMetric))
        return false;
    if (asked.endsWith("_per_game"))
        return unit === `${metricFamily(asked)}_per_game`;
    if (asked.startsWith("total_"))
        return unit === `total_${metricFamily(asked)}`;
    return false;
}

function percentageUnit(unit: string | undefined): boolean {
    return unit === "fraction_0_1" || unit === "pct_0_100";
}

function percentageMetric(metric: StatMetricKey): boolean {
    return metric === "field_goal_percentage" || metric === "three_point_percentage" || metric === "free_throw_percentage"
        || metric === "effective_field_goal_percentage" || metric === "true_shooting" || metric === "usage_rate" || metric === "win_percentage";
}

function resultIsTruncated(data: Record<string, unknown>): boolean {
    const meta = objectValue(data.meta) ?? {};
    for (const source of [data, meta]) {
        for (const key of ["truncated", "rows_truncated", "result_truncated", "row_cap_truncated", "capped", "bytes_capped"])
            if (source[key] === true)
                return true;
    }
    return meta.completeness !== undefined && meta.completeness !== "complete";
}

type StatLookupFacts = {
    class: "player_stat" | "team_stat";
    entity: string;
    entityColumn: string;
    season: string;
    seasonColumn?: string;
    contextColumns?: string[];
    metric: StatMetricKey;
    metricColumn: string;
    value: number;
    unit?: string;
    tool: string;
    ref: string;
};

function requiredMeasureType(metric: StatMetricKey): string | undefined {
    if (metric === "offensive_rating" || metric === "defensive_rating" || metric === "net_rating" || metric === "pace" || metric === "pie" || metric === "usage_rate"
        || metric === "true_shooting" || metric === "effective_field_goal_percentage")
        return "advanced";
    if (metric === "wins" || metric === "losses" || metric === "win_percentage" || metric === "games_played" || metric === "minutes_per_game" || metric === "total_minutes")
        return undefined;
    return "base";
}

function statRowContextConsistent(row: Record<string, unknown>, metric: StatMetricKey): boolean {
    const seasonType = Object.entries(row).find(([key]) => key.toLowerCase() === "season_type")?.[1];
    if (typeof seasonType === "string" && seasonType.trim().toLowerCase().replace(/[^a-z0-9]+/g, "") !== "regularseason")
        return false;
    const measureType = Object.entries(row).find(([key]) => key.toLowerCase() === "measure_type")?.[1];
    const requiredMeasure = requiredMeasureType(metric);
    if (typeof measureType === "string") {
        const measure = measureType.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
        if (measure === "opponent" || (requiredMeasure && measure !== requiredMeasure))
            return false;
    }
    const perMode = Object.entries(row).find(([key]) => key.toLowerCase() === "per_mode")?.[1];
    if (typeof perMode === "string") {
        const mode = perMode.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
        if (metric.endsWith("_per_game") && mode !== "pergame")
            return false;
        if (metric.startsWith("total_") && mode !== "totals" && mode !== "total")
            return false;
    }
    return true;
}

function rowModeUnit(row: Record<string, unknown>, asked: StatMetricKey, columnMetric: string): string | undefined {
    if (metricFamily(asked) !== metricFamily(columnMetric))
        return undefined;
    const perMode = Object.entries(row).find(([key]) => key.toLowerCase() === "per_mode")?.[1];
    if (typeof perMode !== "string")
        return undefined;
    const mode = perMode.trim().toLowerCase().replace(/[^a-z0-9]+/g, "");
    if (asked.endsWith("_per_game") && mode === "pergame")
        return asked;
    if (asked.startsWith("total_") && (mode === "totals" || mode === "total"))
        return asked;
    return undefined;
}

function readStatLookupFacts(toolName: string, domain: unknown, ref: string, metric: StatMetricSpec): StatLookupFacts | undefined {
    if (toolName !== "sql_exec")
        return undefined;
    const data = objectValue(domain);
    if (!data || data.ok !== true || resultIsTruncated(data))
        return undefined;
    if (typeof data.row_count === "number" && data.row_count !== 1)
        return undefined;
    const meta = objectValue(data.meta);
    if (typeof meta?.total_rows === "number" && meta.total_rows !== 1)
        return undefined;
    const rows = Array.isArray(data.rows) ? data.rows : [];
    if (rows.length !== 1)
        return undefined;
    const row = objectValue(rows[0]);
    if (!row)
        return undefined;
    const entity = readEntity(row);
    const season = readEvidenceSeason(row, data);
    if (!entity || !season || !statRowContextConsistent(row, metric.key))
        return undefined;
    const matches: { column: string; value: number; unit?: string }[] = [];
    let metricCandidates = 0;
    for (const [column, raw] of Object.entries(row)) {
        if (!Number.isFinite(raw) || column === entity.column || column === season.column)
            continue;
        if (/^(player|team)_id$|season|year|rank$/i.test(column) || /_rank$/i.test(column) || /^_prov/i.test(column))
            continue;
        const columnMetric = canonicalStatColumn(column);
        if (!columnMetric)
            continue;
        const declaredUnit = columnUnit(data, column);
        const unit = declaredUnit ?? rowModeUnit(row, metric.key, columnMetric);
        const sameFamily = metricFamily(metric.key) === metricFamily(columnMetric);
        if (columnMetric === metric.key || (sameFamily && !declaredUnit) || unitSupportsMetric(metric.key, columnMetric, unit))
            metricCandidates += 1;
        if (!unitSupportsMetric(metric.key, columnMetric, unit))
            continue;
        matches.push({ column, value: raw as number, ...(unit ? { unit } : {}) });
    }
    const metricMatch = matches[0];
    if (metricCandidates !== 1 || matches.length !== 1 || !metricMatch || (percentageMetric(metric.key) && !percentageUnit(metricMatch.unit)))
        return undefined;
    const contextColumns = Object.keys(row).filter(column => ["season_type", "measure_type", "per_mode"].includes(column.toLowerCase()));
    return {
        class: entity.class,
        entity: entity.entity,
        entityColumn: entity.column,
        season: season.season,
        ...(season.column ? { seasonColumn: season.column } : {}),
        ...(contextColumns.length > 0 ? { contextColumns } : {}),
        metric: metric.key,
        metricColumn: metricMatch.column,
        value: metricMatch.value,
        ...(metricMatch.unit ? { unit: metricMatch.unit } : {}),
        tool: toolName,
        ref,
    };
}

export type DeterministicComposition =
    | { class: "cap_sheet"; capSheet: CapSheetFacts }
    | { class: "player_stat" | "team_stat"; stat: StatLookupFacts };

export type DeterministicCompositionFastPath = {
    observe: (toolName: string, args: unknown, domain: unknown, failed: boolean, ref: string | undefined) => void;
    composition: () => DeterministicComposition | undefined;
    capSheetFacts: () => CapSheetFacts | undefined;
};

function compositionKey(composition: DeterministicComposition): string {
    if (composition.class === "cap_sheet") {
        const facts = composition.capSheet;
        return JSON.stringify([
            composition.class, facts.team, facts.season, facts.payroll, facts.rosterPayroll, facts.deadMoney,
            facts.cap, facts.tax, facts.apron1, facts.apron2, facts.roomUnderApron1, facts.roomUnderApron2,
        ]);
    }
    const stat = composition.stat;
    return JSON.stringify([
        composition.class, normalizeCompositionEntityText(stat.entity, composition.class === "team_stat"), stat.entityColumn, stat.season, stat.seasonColumn,
        stat.contextColumns, stat.metric, stat.metricColumn, stat.value, stat.unit,
    ]);
}

function capQuestionMatches(question: string, facts: CapSheetFacts): boolean {
    const mentions = NBA_TEAM_CODES.filter(code => questionMentionsCompositionEntity(question, code, true));
    if (mentions.length !== 1 || mentions[0] !== normalizeCompositionEntityText(facts.team, true))
        return false;
    const seasons = questionSeasonLabels(question);
    return seasons.length <= 1 && (seasons.length === 0 || seasons[0] === facts.season);
}

function statQuestionMatches(question: string, facts: StatLookupFacts): boolean {
    if (!questionMentionsCompositionEntity(question, facts.entity, facts.class === "team_stat"))
        return false;
    const seasons = questionSeasonLabels(question);
    return seasons.length === 1 && seasons[0] === facts.season;
}

export function createDeterministicCompositionFastPath(question: string | undefined): DeterministicCompositionFastPath {
    const solved = classifySolvedQuestion(question);
    let disqualified = false;
    let sawRetrieval = false;
    let candidate: DeterministicComposition | undefined;
    return {
        observe(toolName, args, domain, failed, ref) {
            if (disqualified || !solved)
                return;
            if (METADATA_ONLY_TOOLS.has(toolName))
                return;
            if (failed) {
                disqualified = true;
                return;
            }
            let read: DeterministicComposition | undefined;
            if (solved.kind === "cap_sheet") {
                const facts = readCapSheetFacts(toolName, args, domain, ref ?? "");
                if (facts && question && capQuestionMatches(question, facts))
                    read = { class: "cap_sheet", capSheet: facts };
            }
            else {
                const facts = readStatLookupFacts(toolName, domain, ref ?? "", solved.metric);
                if (facts && facts.ref && question && statQuestionMatches(question, facts))
                    read = { class: facts.class, stat: facts };
            }
            if (!read) {
                disqualified = true;
                return;
            }
            if (sawRetrieval && (!candidate || compositionKey(candidate) !== compositionKey(read))) {
                disqualified = true;
                return;
            }
            sawRetrieval = true;
            candidate ??= read;
        },
        composition() {
            return disqualified || !sawRetrieval ? undefined : candidate;
        },
        capSheetFacts() {
            const composition = this.composition();
            return composition?.class === "cap_sheet" ? composition.capSheet : undefined;
        },
    };
}

function deterministicCompositionNote(kind: string, ref: string): string {
    return `deterministic-composition: ${kind} evidence ${ref || "unlabeled-ref"} was complete and verified, so the host composed the submission without another model turn`;
}

function decimalString(value: number, scale = 0): string {
    const normalized = Object.is(value, -0) ? 0 : value;
    const exponentParts = String(normalized).split(/e/i);
    const coefficient = exponentParts[0] ?? "0";
    const exponent = Number(exponentParts[1] ?? "0") + scale;
    const negative = coefficient.startsWith("-");
    const unsigned = negative ? coefficient.slice(1) : coefficient;
    const decimalParts = unsigned.split(".");
    const integerPart = decimalParts[0] ?? "0";
    const fractionPart = decimalParts[1] ?? "";
    const digits = `${integerPart}${fractionPart}`;
    const point = integerPart.length + exponent;
    let text: string;
    if (point <= 0)
        text = `0.${"0".repeat(-point)}${digits}`;
    else if (point >= digits.length)
        text = `${digits}${"0".repeat(point - digits.length)}`;
    else
        text = `${digits.slice(0, point)}.${digits.slice(point)}`;
    text = text.replace(/^0+(?=\d)/, "");
    if (text.includes("."))
        text = text.replace(/0+$/, "").replace(/\.$/, "");
    return `${negative ? "-" : ""}${text}`;
}

function formatStatValue(facts: StatLookupFacts): string {
    if (percentageMetric(facts.metric)) {
        if (facts.unit === "fraction_0_1")
            return `${decimalString(facts.value, 2)}%`;
        return `${decimalString(facts.value)}%`;
    }
    return decimalString(facts.value);
}

function statSubject(facts: StatLookupFacts): string {
    return facts.class === "team_stat" && !/^[A-Z]{3}$/.test(facts.entity) ? `the ${facts.entity}` : facts.entity;
}

function possessiveSubject(subject: string): string {
    return /s$/i.test(subject) ? `${subject}'` : `${subject}'s`;
}

function composeStatSentence(facts: StatLookupFacts): string {
    const spec = STAT_METRIC_BY_KEY.get(facts.metric)!;
    const value = formatStatValue(facts);
    const subject = statSubject(facts);
    if (facts.metric.endsWith("_per_game"))
        return `In ${facts.season}, ${subject} averaged ${value} ${spec.label}.`;
    if (facts.metric.startsWith("total_"))
        return `In ${facts.season}, ${subject} recorded ${value} ${spec.label}.`;
    if (facts.metric === "games_played")
        return `In ${facts.season}, ${subject} played ${value} games.`;
    if (facts.metric === "wins" || facts.metric === "losses")
        return `In ${facts.season}, ${subject} recorded ${value} ${spec.label}.`;
    return `In ${facts.season}, ${possessiveSubject(subject)} ${spec.label} was ${value}.`;
}

function uniqueColumns(columns: (string | undefined)[]): string[] {
    return [...new Set(columns.filter((column): column is string => typeof column === "string" && column.length > 0))];
}

function composeStatArtifacts(facts: StatLookupFacts): Record<string, unknown>[] {
    const spec = STAT_METRIC_BY_KEY.get(facts.metric)!;
    const sourceColumns = uniqueColumns([facts.entityColumn, facts.seasonColumn, ...(facts.contextColumns ?? []), facts.metricColumn]);
    return [{
        kind: "table",
        title: `${facts.entity} ${facts.season} ${spec.label}`,
        columns: [
            { key: "entity", label: facts.class === "player_stat" ? "Player" : "Team" },
            { key: "season", label: "Season" },
            { key: "value", label: spec.label, numeric: true },
        ],
        rows: [{ entity: facts.entity, season: facts.season, value: facts.value }],
        footnote: `deterministic-composition provenance: one verified single-row ${facts.tool} result; the value is the exact source value${facts.unit ? ` with source-declared unit ${facts.unit}` : " with the metric scale explicit in its column name"}.`,
        sources: [{ ref: facts.ref, rows: [0], columns: sourceColumns }],
    }];
}

function composeStatSubmission(facts: StatLookupFacts): AnswerSubmission {
    const anchorColumns = uniqueColumns([facts.entityColumn, facts.seasonColumn, ...(facts.contextColumns ?? []), facts.metricColumn]);
    return {
        blocks: [{ text: composeStatSentence(facts), anchors: [{ ref: facts.ref, row: 0, columns: anchorColumns }] }],
        artifacts: composeStatArtifacts(facts),
        host_notes: [deterministicCompositionNote(facts.class, facts.ref)],
    };
}

export function composeDeterministicSubmission(composition: DeterministicComposition): AnswerSubmission {
    if (composition.class === "cap_sheet")
        return composeCapSheetSubmission(composition.capSheet);
    return composeStatSubmission(composition.stat);
}

function artifactCarriesValue(artifacts: readonly unknown[], value: number): boolean {
    const scan = (node: unknown): boolean => {
        if (typeof node === "number")
            return node === value;
        if (Array.isArray(node))
            return node.some(scan);
        if (node !== null && typeof node === "object")
            return Object.values(node as Record<string, unknown>).some(scan);
        return false;
    };
    return artifacts.some(scan);
}

export function mergeCapSheetFastPathArtifacts(submission: AnswerSubmission, facts: CapSheetFacts): boolean {
    const artifacts = [...(submission.artifacts ?? [])];
    const needed = [facts.payroll, facts.apron1, facts.apron2, facts.roomUnderApron1, facts.roomUnderApron2]
        .filter((value): value is number => value !== null);
    if (needed.every(value => artifactCarriesValue(artifacts, value)))
        return false;
    const composed = composeCapSheetArtifacts(facts);
    submission.artifacts = [...artifacts, ...composed];
    return true;
}
