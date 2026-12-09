import { objectValue, sourceResult, type SourceRecord } from "./python-tools.js";
import { TEAM_ENTITIES } from "./verify-vocabulary.js";

type SubmissionLike = {
    blocks: readonly { text?: unknown }[];
};

type ParticipationQualifier = {
    threshold: number;
    unit: "games" | "minutes";
    raw: string;
};

type LeaderClaim = {
    player: string;
    context: string;
    qualifier: ParticipationQualifier;
};

type ScopedEvidenceRow = {
    player: string;
    normalizedPlayer: string;
    team?: string | undefined;
    games?: number | undefined;
    metric: number;
    season?: string | undefined;
};

const PLAYER_NAME = "([A-Z][\\p{L}'’._-]*(?:\\s+[A-Z][\\p{L}'’._-]*){1,3})";
const LEADER_PATTERNS = [
    new RegExp(`${PLAYER_NAME}\\s+(?:currently\\s+)?leads?\\s+the\\s+[\\p{L}\\s]+?\\s+in\\s+[\\p{L}\\s-]{2,50}`, "giu"),
    new RegExp(`${PLAYER_NAME}\\s+is\\s+the\\s+(?:[\\p{L}\\s'’-]{0,40}\\s)?(?:scoring\\s+leader|league\\s+leader|team\\s+leader|top\\s+scorer|highest\\s+scorer|best\\s+scorer|leading\\s+scorer|leader)\\b`, "giu"),
    new RegExp(`(?:scoring\\s+leader|league\\s+leader|team\\s+leader|top\\s+scorer|highest\\s+scorer|best\\s+scorer|leading\\s+scorer|leader)\\s+is\\s+${PLAYER_NAME}\\b`, "giu"),
    new RegExp(`(?:top|highest|best)\\s+(?:scorer|scoring\\s+leader|player)\\s*(?:is\\s+|[:–—-]\\s*)?${PLAYER_NAME}\\b`, "giu"),
    new RegExp(`${PLAYER_NAME}\\s+(?:is\\s+)?(?:averaging|averages|has|owns|holds|posts?|recording|records)\\s+the\\s+(?:[\\p{L}'’-]+\\s+){0,3}(?:most|highest|best|top)\\s+(?:points\\s+per\\s+game|ppg|scoring(?:\\s+average)?)\\b`, "giu"),
];
const EXTREMUM_ASK_RE = /\b(?:leads?|leading|leader|highest|top|best|most)\b/i;
const SCORING_PER_GAME_RE = /\b(?:scoring|scorers?|points\s+per\s+game|ppg)\b/i;
const POSITION_OR_COHORT_SCOPE_RE = /\b(?:guards?|forwards?|centers?|backcourt|frontcourt|wings?|bigs?|rookies?|sophomores?|veterans?|starters?|bench|reserves?|under\s+\d+\s+years?|over\s+\d+\s+years?|aged\s+\d+|total\s+(?:points|scoring)|points?\s+total|modern\s+era|post[-\s]?(?:19|20)\d\d|since\s+(?:19|20)\d\d|in\s+the\s+(?:19|20)\d\ds|(?:19|20)\d\ds\s+era|all[-\s]time|career|era|playoffs?|postseason)\b/i;
const PLAYER_SEASON_TABLE_RE = /\bsilver_player_season\b/i;
const SEASON_LABEL_RE = /\b(19\d\d|20\d\d)\s*-\s*(\d{2})\b/;
const QUALIFIER_UNIT = "games?(?:\\s+played)?|gp|minutes?(?:\\s+played)?|mins?";
const QUALIFIER_PATTERNS = [
    new RegExp(`(?:qualified|qualifying|qualification)\\s+(?:on|with|by)?\\s*(?:at least|a minimum of|minimum of|minimum)?\\s*(\\d+(?:\\.\\d+)?)\\s*\\+?\\s*(?:${QUALIFIER_UNIT})\\b`, "gi"),
    new RegExp(`(?:at least|a minimum of|minimum of|minimum|>=|more than|over)\\s*(\\d+(?:\\.\\d+)?)\\s*\\+?\\s*(?:${QUALIFIER_UNIT})\\b`, "gi"),
    new RegExp(`(?:among\\s+(?:players|those)\\s+with|with|on)\\s+(?:at least\\s+)?(\\d+(?:\\.\\d+)?)\\s*\\+\\s*(?:${QUALIFIER_UNIT})\\b`, "gi"),
    new RegExp(`(\\d+(?:\\.\\d+)?)\\s+or\\s+more\\s+(?:${QUALIFIER_UNIT})\\b`, "gi"),
    new RegExp(`(\\d+(?:\\.\\d+)?)\\s*-\\s*(?:games?|minutes?)\\s+minimum\\b`, "gi"),
];

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizePlayerName(value: string): string {
    return value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
}

function canonicalCapturedPlayer(player: string): string {
    const parts = player.trim().split(/\s+/).filter(part => part.length > 0);
    while (parts.length > 2 && !/^\p{Lu}/u.test(parts[parts.length - 1] ?? ""))
        parts.pop();
    return parts.join(" ");
}

function validLeaderPlayerName(player: string): boolean {
    return player.split(/\s+/).every(part => /^\p{Lu}/u.test(part));
}

function compactAnswerText(text: string): string {
    return text.replace(/[*_`#]/g, "").replace(/\s+/g, " ").trim();
}

function splitSentences(text: string): string[] {
    return text.split(/\n+|(?<=[.!?])\s+/).map(part => part.trim()).filter(part => part.length > 0);
}

function qualifierUnit(raw: string): "games" | "minutes" {
    return /\b(?:minutes?|mins?)\b/i.test(raw) ? "minutes" : "games";
}

function extractParticipationQualifiers(text: string): ParticipationQualifier[] {
    const out: ParticipationQualifier[] = [];
    const seen = new Set<string>();
    for (const pattern of QUALIFIER_PATTERNS) {
        pattern.lastIndex = 0;
        for (const match of text.matchAll(pattern)) {
            const threshold = Number(match[1]);
            if (!Number.isFinite(threshold) || threshold <= 0 || threshold > 3000)
                continue;
            const unit = qualifierUnit(match[0]);
            const key = `${unit}:${threshold}`;
            if (seen.has(key))
                continue;
            seen.add(key);
            out.push({ threshold, unit, raw: match[0].trim() });
        }
    }
    return out;
}

function extractLeaderClaims(text: string): Omit<LeaderClaim, "qualifier">[] {
    const cleaned = compactAnswerText(text);
    const sentences = splitSentences(cleaned);
    const claims: Omit<LeaderClaim, "qualifier">[] = [];
    const seen = new Set<string>();
    for (let index = 0; index < sentences.length; index++) {
        const sentence = sentences[index];
        if (!sentence)
            continue;
        if (!SCORING_PER_GAME_RE.test(sentence) && !/\blead(?:s|er|ing)?\b/i.test(sentence))
            continue;
        for (const pattern of LEADER_PATTERNS) {
            pattern.lastIndex = 0;
            for (const match of sentence.matchAll(pattern)) {
                const player = canonicalCapturedPlayer(match[1] ?? "");
                if (!player || !/\s/.test(player) || !validLeaderPlayerName(player))
                    continue;
                const key = normalizePlayerName(player);
                if (!key || seen.has(key))
                    continue;
                seen.add(key);
                const context = `${sentence} ${sentences[index + 1] ?? ""}`.trim();
                claims.push({ player, context });
            }
        }
    }
    return claims;
}

function teamCodesIn(text: string): string[] {
    const codes: string[] = [];
    for (const [code, variants] of Object.entries(TEAM_ENTITIES)) {
        const explicitCode = new RegExp(`\\b${escapeRegExp(code)}\\b`).test(text);
        const named = variants.slice(1).some(variant => new RegExp(`\\b${escapeRegExp(variant).replace(/\\ /g, "\\s+")}\\b`, "i").test(text));
        if (explicitCode || named)
            codes.push(code);
    }
    return [...new Set(codes)];
}

function claimScopeCompatible(context: string, scopeTeam: string | undefined): boolean {
    const contextTeams = teamCodesIn(context);
    if (scopeTeam !== undefined) {
        if (contextTeams.some(code => code !== scopeTeam))
            return false;
        return contextTeams.length > 0 || !/\b(?:nba|league)\b/i.test(context);
    }
    return contextTeams.length === 0;
}

function numericValue(value: unknown): number | undefined {
    if (typeof value === "number" && Number.isFinite(value))
        return value;
    if (typeof value === "string" && value.trim() !== "") {
        const parsed = Number(value.replace(/,/g, ""));
        if (Number.isFinite(parsed))
            return parsed;
    }
    return undefined;
}

function normalizedKey(key: string): string {
    return key.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function pickByKey(row: Record<string, unknown>, predicate: (key: string) => boolean): unknown {
    for (const [key, value] of Object.entries(row))
        if (predicate(normalizedKey(key)))
            return value;
    return undefined;
}

function metricValue(row: Record<string, unknown>): number | undefined {
    const entries = Object.entries(row);
    for (const [key, value] of entries) {
        const normalized = normalizedKey(key);
        if (["ppg", "pointsppg", "pointspergame", "ptspergame", "scoringaverage"].includes(normalized) || normalized.endsWith("ppg")) {
            const parsed = numericValue(value);
            if (parsed !== undefined)
                return parsed;
        }
    }
    return undefined;
}

function collectRowObjects(value: unknown, out: Record<string, unknown>[], depth = 0): void {
    if (depth > 6 || value === null || value === undefined || out.length > 1200)
        return;
    if (Array.isArray(value)) {
        for (const item of value.slice(0, 300)) {
            if (item && typeof item === "object" && !Array.isArray(item))
                out.push(item as Record<string, unknown>);
            else
                collectRowObjects(item, out, depth + 1);
        }
        return;
    }
    if (typeof value === "object")
        for (const item of Object.values(value as Record<string, unknown>))
            if (item && typeof item === "object")
                collectRowObjects(item, out, depth + 1);
}

function sourceSql(record: SourceRecord): string {
    const args = objectValue(record.args);
    return typeof args?.sql === "string" ? args.sql : typeof args?.query === "string" ? args.query : "";
}

function evidenceMentionsPlayerSeason(record: SourceRecord): boolean {
    const sql = sourceSql(record);
    if (PLAYER_SEASON_TABLE_RE.test(sql))
        return true;
    try {
        const output = sourceResult(record);
        const evidence = objectValue(output.structuredContent.evidence);
        const query = objectValue(evidence?.query);
        return PLAYER_SEASON_TABLE_RE.test(JSON.stringify(query ?? {}));
    }
    catch {
        return false;
    }
}

function seasonLabel(value: unknown): string | undefined {
    if (typeof value !== "string")
        return undefined;
    const match = SEASON_LABEL_RE.exec(value.trim());
    if (!match)
        return undefined;
    return `${match[1]}-${match[2]}`;
}

function inferredSqlTeam(sql: string): string | undefined {
    const match = /\b(?:team|team_abbreviation)\s*=\s*['"]([A-Z]{3})['"]/i.exec(sql);
    return match?.[1]?.toUpperCase();
}

function inferredSqlSeason(sql: string): string | undefined {
    const match = /\b(?:_season|season)\s*=\s*['"]((?:19|20)\d\d\s*-\s*\d\d)['"]/i.exec(sql);
    return seasonLabel(match?.[1]);
}

function rowTeamCode(value: unknown): string | undefined {
    if (typeof value !== "string" || value.trim() === "")
        return undefined;
    const trimmed = value.trim();
    if (/^[A-Z]{3}$/.test(trimmed))
        return trimmed;
    const codes = teamCodesIn(trimmed);
    return codes.length === 1 ? codes[0] : undefined;
}

function scopedRowsFromSource(record: SourceRecord): ScopedEvidenceRow[] {
    if (!evidenceMentionsPlayerSeason(record))
        return [];
    const sql = sourceSql(record);
    const inferredTeam = inferredSqlTeam(sql);
    const inferredSeason = inferredSqlSeason(sql);
    let result;
    try {
        result = sourceResult(record);
    }
    catch {
        return [];
    }
    if (result.isError)
        return [];
    const rawRows: Record<string, unknown>[] = [];
    collectRowObjects(result.structuredContent.result, rawRows);
    const rows: ScopedEvidenceRow[] = [];
    for (const raw of rawRows) {
        const playerValue = pickByKey(raw, key => key === "player" || key === "playername" || key === "name");
        if (typeof playerValue !== "string" || playerValue.trim().length < 3)
            continue;
        const metric = metricValue(raw);
        if (metric === undefined)
            continue;
        const teamValue = pickByKey(raw, key => key === "team" || key === "teamabbreviation" || key === "teamabbr" || key === "teamcode");
        const gamesValue = pickByKey(raw, key => key === "gp" || key === "g" || key === "games" || key === "gamesplayed");
        const seasonValue = pickByKey(raw, key => key === "season");
        rows.push({
            player: playerValue.trim(),
            normalizedPlayer: normalizePlayerName(playerValue),
            team: rowTeamCode(teamValue) ?? inferredTeam,
            games: numericValue(gamesValue),
            metric,
            season: seasonLabel(seasonValue) ?? inferredSeason,
        });
    }
    return rows;
}

function chooseSeasonRows(rows: readonly ScopedEvidenceRow[], question: string, answerText: string): ScopedEvidenceRow[] {
    const seasons = [...new Set(rows.map(row => row.season).filter((season): season is string => Boolean(season)))];
    if (seasons.length === 0)
        return [...rows];
    if (seasons.length === 1)
        return rows.filter(row => row.season === seasons[0]);
    const explicit = seasonLabel(question) ?? seasonLabel(answerText);
    if (!explicit)
        return [];
    return rows.filter(row => row.season === explicit);
}

function uniqueRows(rows: readonly ScopedEvidenceRow[]): ScopedEvidenceRow[] {
    const seen = new Set<string>();
    const out: ScopedEvidenceRow[] = [];
    for (const row of rows) {
        const key = `${row.normalizedPlayer}|${row.team ?? ""}|${row.season ?? ""}|${row.metric}|${row.games ?? ""}`;
        if (seen.has(key))
            continue;
        seen.add(key);
        out.push(row);
    }
    return out;
}

function bestLeader(rows: readonly ScopedEvidenceRow[]): ScopedEvidenceRow[] {
    let best = -Infinity;
    for (const row of rows)
        best = Math.max(best, row.metric);
    return rows.filter(row => Math.abs(row.metric - best) <= Math.max(0.01, Math.abs(best) * 0.001));
}

export function auditLeaderframeQualifiers(
    question: string | undefined,
    input: SubmissionLike,
    sources: readonly SourceRecord[]
): string[] {
    if (!question || !EXTREMUM_ASK_RE.test(question) || !SCORING_PER_GAME_RE.test(question))
        return [];
    const questionQualifiers = extractParticipationQualifiers(question);
    const teamCodes = teamCodesIn(question);
    if (teamCodes.length > 1)
        return [];
    const scopeTeam = teamCodes[0];
    const answerText = input.blocks.map(block => typeof block.text === "string" ? block.text : "").join("\n");
    const rawClaims = extractLeaderClaims(answerText);
    if (rawClaims.length === 0)
        return [];
    const claims: LeaderClaim[] = [];
    for (const claim of rawClaims) {
        if (!SCORING_PER_GAME_RE.test(claim.context) || !claimScopeCompatible(claim.context, scopeTeam))
            continue;
        const qualifier = extractParticipationQualifiers(claim.context).find(item => item.unit === "games");
        if (qualifier)
            claims.push({ ...claim, qualifier });
    }
    if (claims.length === 0)
        return [];
    const evidenceRows = uniqueRows(sources.flatMap(record => scopedRowsFromSource(record)));
    if (evidenceRows.length === 0)
        return [];
    const seasonRows = chooseSeasonRows(evidenceRows, question, answerText);
    const scoped = seasonRows.filter(row => scopeTeam === undefined || row.team === scopeTeam);
    if (scoped.length === 0)
        return [];
    const flags: string[] = [];
    const emitted = new Set<string>();
    for (const claim of claims.slice(0, 3)) {
        const normalizedClaim = normalizePlayerName(claim.player);
        const claimedRows = scoped.filter(row => row.normalizedPlayer === normalizedClaim);
        if (claimedRows.length !== 1)
            continue;
        const claimed = claimedRows[0];
        if (!claimed)
            continue;
        const threshold = claim.qualifier.threshold;
        const internallyInconsistent = claimed.games !== undefined && claimed.games + 1e-9 < threshold;
        const belowThresholdRows = scoped.filter(row => row.games !== undefined && row.games + 1e-9 < threshold);
        let loadBearing = false;
        let leaders: ScopedEvidenceRow[] = [];
        const questionHasMatchingQualifier = questionQualifiers.some(qualifier => qualifier.unit === "games" && Math.abs(qualifier.threshold - threshold) < 1e-9);
        const unsupportedScope = POSITION_OR_COHORT_SCOPE_RE.test(question);
        if (!questionHasMatchingQualifier && !unsupportedScope && belowThresholdRows.length > 0 && scoped.length > 1) {
            leaders = bestLeader(scoped);
            const leader = leaders[0];
            loadBearing = leaders.length === 1 && leader !== undefined && leader.normalizedPlayer !== normalizedClaim;
        }
        if (!internallyInconsistent && !loadBearing)
            continue;
        const key = `${normalizedClaim}:${threshold}`;
        if (emitted.has(key))
            continue;
        emitted.add(key);
        const correct = leaders[0];
        const ownRowFailure = `${claim.player}'s own evidence row has ${claimed.games} games played, below the stated ${threshold}-game threshold`;
        const prefix = loadBearing ? "invented load-bearing qualifier" : "internally inconsistent qualifier";
        const leaderPart = loadBearing && correct
            ? `the unqualified silver_player_season scoring leader is ${correct.player} at ${correct.metric} points per game, so the answer-only "${claim.qualifier.raw}" threshold is load-bearing and invented`
            : ownRowFailure;
        const contradiction = loadBearing && internallyInconsistent ? ` ${ownRowFailure}.` : "";
        const repair = loadBearing
            ? "Recompute the unqualified leader from silver_player_season without adding a participation filter, or remove the qualifier and correct the headline leader."
            : "Correct the headline leader or the stated qualification threshold before submitting.";
        flags.push(`${prefix}: ${claim.player} is presented as the scoring leader with "${claim.qualifier.raw}", but ${leaderPart}.${contradiction} ${repair}`);
        if (flags.length >= 2)
            break;
    }
    return flags;
}
