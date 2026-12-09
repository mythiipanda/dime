import { objectValue, sourceResult, type SourceRecord } from "./python-tools.js";
import type { AnswerSubmission } from "./submit-tool.js";
import { numbersClose, numbersCloseScaled } from "./verify-numeric.js";
import { STATS_VOCABULARY, STAT_TERM_BOUNDARY, TEAM_ENTITIES } from "./verify-vocabulary.js";
import { extractSqlSeasonLabels, seasonsNear } from "./season-grammar.js";

const META_CONTEXT_RE = /\b(?:budget|timed out|timeout|retr(?:y|ies|ied)|backoff|rate[ -]?limit|latency|429|exhaustion)\b/i;
const LIMITATION_SUFFICIENCY_RE = /\bsmall\s+sample|\blimited\s+(?:sample|minutes|games|playing\s+time)|few\s+games|small\s+cohort|sample\s+size/i;
const LIMITATION_PROXY_RE = /\bproxy\b|\bas\s+a\s+substitute\b|\bfallback\s+(?:metric|measure|proxy)\b/i;
const DISCLAIMER_RE = /\b(?:does|do|did)\s+not\s+(?:mean|imply|indicate|show)\b|\bnot\s+(?:a|an)\s+(?:data\s+)?availability\s+(?:issue|problem)\b/i;
const NEGATED_CLAIM_RE = /\b(?:is|are|was|were|remains?)?\s*(?:not|never)\s+(?:unavailable|missing)\b/i;
const ACCESS_FAILURE_CLAIM_RE = /\bquer(?:y|ies)\s+(?:fail|failed|failing|are\s+failing|were\s+failing|cannot|could\s+not)\b|\bquer(?:y|ies)\s+(?:failure|failures|errors?)\b|\bunable\s+to\s+(?:retrieve|fetch|pull|access|obtain|query)\b|\bcould\s+not\s+(?:retrieve|fetch|pull|access|obtain|query)\b|\bwas\s+not\s+able\s+to\s+(?:retrieve|fetch|pull|access|obtain|query)\b|\bcannot\s+(?:retrieve|fetch|pull|access|obtain|query)\b|\bcannot\s+be\s+(?:fetched|retrieved|pulled|accessed|obtained|queried)\b|\bcould\s+not\s+be\s+(?:fetched|retrieved|pulled|accessed|obtained|queried)\b|\b(?:retrieval|fetch|access)\s+(?:failed|failure|errors?)\b/i;
const RECOVERY_CONTEXT_RE = /\b(?:but|however|though|although|yet|nevertheless|instead|then)\b[^.!?]{0,140}\b(?:succeeded|successful|successfully|recovered|retrieved|fetched|returned\s+rows|available|answered)\b/i;

const LEGACY_ACCESS_RES: RegExp[] = [
    /\bunable\s+to\s+(?:retrieve|fetch|pull|access|obtain)\b/i,
    /\bcould\s+not\s+(?:retrieve|fetch|pull|access|obtain)\b/i,
    /\bwas\s+not\s+able\s+to\s+(?:retrieve|fetch|pull|access|obtain)\b/i,
    /\bcannot\s+be\s+(?:fetched|retrieved|pulled|accessed|obtained)\b/i,
    /\bdata\s+cannot\s+be\s+fetched\b/i,
    /\bwarehouse\s+appears\s+to\s+have\s+limited\s+coverage\b/i,
    /\bremain\s+uncovered\b/i,
];

const CAPITULATION_RES: RegExp[] = [
    /\bdata\s+availability\s+(?:issue|problem|gap|failure)\b/i,
    /\b(?:data|rows|records|coverage)\s+(?:is|are|was|were|remains?|appears?)\s+(?:not\s+available|unavailable|missing)\b/i,
    /\b(?:missing|unavailable)\s+(?:[a-z][a-z0-9_-]*\s+){0,3}(?:data|rows|records|coverage)\b/i,
    /\b[a-z][a-z0-9_-]*(?:\s+[a-z][a-z0-9_-]*){0,3}\s+(?:data|rows|records|coverage)\s+(?:missing|unavailable)\b/i,
    /\bno\s+(?:warehouse\s+)?(?:data|rows|records|coverage)\s+(?:is\s+|are\s+)?(?:available|retrievable)\b/i,
    /\bno\s+[a-z][a-z0-9_-]*(?:\s+[a-z][a-z0-9_-]*){0,3}\s+(?:data|rows|records|coverage)\s+(?:is\s+|are\s+)?(?:available|retrievable)\b/i,
    /\b(?:warehouse|database)\s+(?:does\s+not|doesn't|do\s+not|don't)\s+(?:carry|contain|have|provide)\b/i,
    /\b(?:warehouse|sql|database|data)?\s*quer(?:y|ies)\s+(?:fail|failed|failing|are\s+failing|were\s+failing|cannot|could\s+not)\b/i,
    /\bquer(?:y|ies)\s+(?:failure|failures|errors?)\b/i,
    /\bunable\s+to\s+(?:retrieve|fetch|pull|access|obtain|query)\b/i,
    /\bcould\s+not\s+(?:retrieve|fetch|pull|access|obtain|query)\b/i,
    /\bwas\s+not\s+able\s+to\s+(?:retrieve|fetch|pull|access|obtain|query)\b/i,
    /\bcannot\s+(?:retrieve|fetch|pull|access|obtain|query)\b/i,
    /\bcannot\s+be\s+(?:fetched|retrieved|pulled|accessed|obtained|queried)\b/i,
    /\bcould\s+not\s+be\s+(?:fetched|retrieved|pulled|accessed|obtained|queried)\b/i,
    /\b(?:was|were)\s+not\s+(?:fetched|retrieved|pulled|accessed|obtained|queried)\b/i,
    /\b(?:retrieval|fetch|access)\s+(?:failed|failure|errors?)\b/i,
    /\b(?:sql|binder|query|database)\s+errors?\s+(?:prevented|blocked|precluded)\b/i,
    /\bdata\s+cannot\s+be\s+fetched\b/i,
    /\bwarehouse\s+appears\s+to\s+have\s+limited\s+coverage\b/i,
    /\bremain\s+uncovered\b/i,
];

const BROAD_MISSING_RE = /\b([a-z][a-z0-9_-]*(?:\s+[a-z][a-z0-9_-]*){0,4})\s+(?:is|are|was|were|remains?)\s+(?:missing|unavailable|not\s+available)\b/i;
const DATA_CLAIM_CONTEXT_RE = /\b(?:data|rows|records|coverage|warehouse|database|query|queries|retriev(?:e|al)|fetch|access|table)\b/i;

const EXTRA_FACET_TERMS: Record<string, string[]> = {
    cap_payroll: ["payroll", "apron", "first apron", "second apron", "luxury tax", "tax line", "max salary", "max contract", "contract value", "cap table", "cap sheet", "cap space", "cap room"],
    draft_picks: ["future pick", "future picks", "pick swap", "swap rights", "draft rights", "draft asset", "draft assets"],
    shots: ["shot", "shots", "shot level", "shot chart", "shot diet", "shot quality", "shot zone"],
    gamelogs: ["game log", "game logs", "game level data", "game level stats"],
    tracking: ["tracking", "defensive impact tracking"],
    lineup_units: ["lineup", "lineups", "five man", "five-man", "unit", "units", "rotation"],
    possessions: ["possession", "possessions", "possession level"],
    onoff: ["on off", "on-off", "wowy", "plus minus splits"],
    stints: ["stint", "stints", "rotation segments"],
    playerseasons: ["season level", "player season", "player seasons", "season stats", "season totals", "season averages"],
};
const CAP_PAYROLL_KEYS = new Set(["salary", "cap_state", "cap_hold"]);
const EXCLUDED_STATS_FACETS = new Set(["roster_names"]);
const COLLECTIVE_FACETS = new Set(["draft_picks", "lineup_units", "possessions", "stints"]);
const COLLECTIVE_CLAIM_TOKENS = new Set(["payroll", "apron", "tax", "space", "room", "flexibility"]);

const GENERIC_TOKENS = new Set([
    "about", "above", "across", "after", "again", "against", "answer", "answered", "because", "before", "below", "between",
    "cannot", "could", "data", "does", "exact", "failed", "failure", "failing", "fetch", "figure", "figures", "from", "have",
    "into", "issue", "missing", "obtain", "query", "queries", "record", "records", "result", "results", "retrieve", "retrieved",
    "rows", "season", "show", "table", "than", "that", "their", "them", "then", "there", "this", "tool", "tools", "unavailable",
    "under", "using", "warehouse", "what", "when", "where", "which", "while", "with", "would", "available", "access", "coverage",
    "player", "players", "team", "teams", "question", "part", "parts", "genuinely", "environmen", "environment", "complete", "computed",
]);

const PAYLOAD_SKIP_KEYS = new Set([
    "tool", "ok", "meta", "error", "columns", "row_count", "ref", "sql", "recovery_hint", "next_actions", "summary", "cache_hit",
]);

type EvidenceProfile = {
    label: string;
    teams: Set<string>;
    facets: Set<string>;
    seasons: Set<string>;
    tokens: Set<string>;
};

type ScopeProfile = {
    teams: Set<string>;
    facets: Set<string>;
    seasons: Set<string>;
    domainTokens: Set<string>;
    entityTokens: Set<string>;
};

function splitSentences(text: string): string[] {
    return text.split(/\n+|(?<=[.!?])\s+/).map(part => part.trim()).filter(part => part.length > 0);
}

function escapeRegExp(text: string): string {
    return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeText(text: string): string {
    return text
        .replace(/[’‘]/g, "'")
        .toLowerCase()
        .replace(/[_\-–—]+/g, " ")
        .replace(/[^a-z0-9%$+.\s]/g, " ")
        .replace(/\s+/g, " ")
        .trim();
}

function phraseHit(normalizedText: string, phrase: string): boolean {
    const normalizedPhrase = normalizeText(phrase);
    if (!normalizedPhrase)
        return false;
    return new RegExp(`(?<![a-z0-9])${escapeRegExp(normalizedPhrase)}(?![a-z0-9])`).test(normalizedText);
}

function canonicalFacet(key: string): string {
    return CAP_PAYROLL_KEYS.has(key) ? "cap_payroll" : key;
}

function facetsIn(text: string): Set<string> {
    const normalized = normalizeText(text);
    const out = new Set<string>();
    for (const [key, term] of Object.entries(STATS_VOCABULARY)) {
        if (EXCLUDED_STATS_FACETS.has(key))
            continue;
        for (const form of [...term.ask, ...term.present]) {
            if (phraseHit(normalized, form) || STAT_TERM_BOUNDARY(form).test(text)) {
                out.add(canonicalFacet(key));
                break;
            }
        }
    }
    for (const [facet, terms] of Object.entries(EXTRA_FACET_TERMS))
        if (terms.some(term => phraseHit(normalized, term)))
            out.add(facet);
    return out;
}

function teamsIn(text: string): Set<string> {
    const normalized = normalizeText(text);
    const out = new Set<string>();
    for (const [code, variants] of Object.entries(TEAM_ENTITIES)) {
        const named = variants.slice(1).some(variant => phraseHit(normalized, variant));
        const lowercaseCode = code !== "WAS" && code !== "MIN" && phraseHit(normalized, variants[0] ?? code);
        const bareCode = code !== "MIN" && new RegExp(`\\b${code}\\b`).test(text);
        if (named || lowercaseCode || bareCode)
            out.add(code);
    }
    return out;
}

function seasonsIn(text: string): Set<string> {
    return new Set([...seasonsNear(text), ...extractSqlSeasonLabels(text)]);
}

function stemToken(token: string): string {
    return token.length > 4 && token.endsWith("s") ? token.slice(0, -1) : token;
}

function tokensIn(text: string): Set<string> {
    const out = new Set<string>();
    for (const token of normalizeText(text).split(" ")) {
        const stem = stemToken(token);
        if (stem.length >= 3 && !GENERIC_TOKENS.has(stem) && !/^\d/.test(stem))
            out.add(stem);
    }
    return out;
}

function teamVocabularyTokens(): Set<string> {
    const out = new Set<string>();
    for (const variants of Object.values(TEAM_ENTITIES))
        for (const variant of variants)
            for (const token of normalizeText(variant).split(" "))
                if (token)
                    out.add(stemToken(token));
    return out;
}

const TEAM_TOKENS = teamVocabularyTokens();

function domainTokensIn(text: string): Set<string> {
    const out = new Set<string>();
    for (const token of tokensIn(text))
        if (!TEAM_TOKENS.has(token))
            out.add(token);
    return out;
}

const CAPITALIZED_SKIP_TOKENS = new Set([
    "are", "availability", "apron", "can", "cap", "contract", "data", "do", "does", "efficiency", "for", "how", "if",
    "is", "issue", "nba", "player", "rating", "salary", "season", "second", "first", "sql", "binder", "that", "the", "this", "what", "when", "where", "which", "who",
]);

function capitalizedEntityTokens(text: string): Set<string> {
    const out = new Set<string>();
    for (const match of text.matchAll(/\b[A-Z][A-Za-z'’-]{2,}(?:\s+[A-Z][A-Za-z'’-]{2,})+\b/g))
        for (const part of match[0].split(/\s+/)) {
            const cleaned = part.toLowerCase().replace(/[’']s$/, "");
            for (const piece of cleaned.split(/[^a-z0-9]+/)) {
                const token = stemToken(piece);
                if (token.length >= 3 && !CAPITALIZED_SKIP_TOKENS.has(token) && !GENERIC_TOKENS.has(token) && !TEAM_TOKENS.has(token))
                    out.add(token);
            }
        }
    return out;
}

function unionInto(target: Set<string>, source: ReadonlySet<string>) {
    for (const item of source)
        target.add(item);
}

function intersection(left: ReadonlySet<string>, right: ReadonlySet<string>): string[] {
    return [...left].filter(item => right.has(item));
}

function objectHasRows(value: unknown): boolean | undefined {
    const object = objectValue(value);
    if (!object)
        return undefined;
    const rows = object.rows;
    if (Array.isArray(rows))
        return rows.some(row => meaningfulPayload(row));
    const rowObject = objectValue(rows);
    if (rowObject)
        return meaningfulPayload(rowObject);
    return undefined;
}

function meaningfulPayload(value: unknown, depth = 0): boolean {
    if (depth > 3 || value === null || value === undefined)
        return false;
    if (typeof value === "number")
        return Number.isFinite(value);
    if (typeof value === "string")
        return value.trim().length > 0;
    if (typeof value === "boolean")
        return value;
    if (Array.isArray(value))
        return value.some(item => meaningfulPayload(item, depth + 1));
    const object = objectValue(value);
    if (!object)
        return false;
    for (const [key, item] of Object.entries(object)) {
        if (PAYLOAD_SKIP_KEYS.has(key))
            continue;
        if (meaningfulPayload(item, depth + 1))
            return true;
    }
    return false;
}

function successfulPayload(result: unknown): boolean {
    if (typeof result === "string")
        return result.trim().length > 0;
    const object = objectValue(result);
    if (!object)
        return false;
    const rows = objectHasRows(object);
    if (rows !== undefined)
        return rows;
    if (object.row_count === 0)
        return false;
    const meta = objectValue(object.meta);
    if (meta?.empty_observation === true)
        return false;
    return meaningfulPayload(object);
}

function evidenceText(record: SourceRecord, result: unknown): string {
    try {
        return `${record.tool} ${JSON.stringify(record.args ?? {})} ${JSON.stringify(result)}`;
    }
    catch {
        return record.tool;
    }
}

const STRUCTURED_TEAM_KEYS = new Set(["team", "teamabbr", "teamabbreviation", "teamcode", "teamtricode", "hometeam", "awayteam"]);

function collectStructuredTeams(value: unknown, out: Set<string>, depth = 0) {
    if (depth > 5 || value === null || value === undefined)
        return;
    if (Array.isArray(value)) {
        for (const item of value)
            collectStructuredTeams(item, out, depth + 1);
        return;
    }
    const object = objectValue(value);
    if (!object)
        return;
    for (const [key, item] of Object.entries(object)) {
        const normalizedKey = key.toLowerCase().replace(/[^a-z]/g, "");
        if (STRUCTURED_TEAM_KEYS.has(normalizedKey) && typeof item === "string") {
            const code = item.trim().toUpperCase();
            if (TEAM_ENTITIES[code])
                out.add(code);
        }
        collectStructuredTeams(item, out, depth + 1);
    }
}

function evidenceTeams(record: SourceRecord, result: unknown, text: string): Set<string> {
    const out = teamsIn(text);
    collectStructuredTeams(record.args, out);
    collectStructuredTeams(result, out);
    return out;
}

function successfulEvidenceProfiles(sources: readonly SourceRecord[]): EvidenceProfile[] {
    const profiles: EvidenceProfile[] = [];
    const seenRefs = new Set<string>();
    for (const record of sources) {
        if (seenRefs.has(record.ref))
            continue;
        seenRefs.add(record.ref);
        try {
            const result = sourceResult(record);
            if (result.isError || !successfulPayload(result.structuredContent.result))
                continue;
            const text = evidenceText(record, result.structuredContent.result);
            profiles.push({
                label: `${record.tool} ref ${record.ref}`,
                teams: evidenceTeams(record, result.structuredContent.result, text),
                facets: facetsIn(text),
                seasons: seasonsIn(text),
                tokens: tokensIn(text),
            });
        }
        catch {
        }
    }
    return profiles;
}

function scopeProfile(claimText: string, question: string): ScopeProfile {
    const claimTeams = teamsIn(claimText);
    const questionTeams = teamsIn(question);
    const claimFacets = facetsIn(claimText);
    const questionFacets = facetsIn(question);
    const claimSeasons = seasonsIn(claimText);
    const questionSeasons = seasonsIn(question);
    const systemic = claimTeams.size === 0 && claimFacets.size === 0;
    const teams = new Set<string>();
    unionInto(teams, claimTeams.size > 0 ? claimTeams : questionTeams);
    const facets = new Set<string>();
    unionInto(facets, claimFacets.size > 0 ? claimFacets : questionFacets);
    const seasons = new Set<string>();
    unionInto(seasons, claimSeasons.size > 0 ? claimSeasons : questionSeasons);
    const claimEntities = capitalizedEntityTokens(claimText);
    const questionEntities = capitalizedEntityTokens(question);
    const domainTokens = domainTokensIn(claimText);
    const collectiveClaim = intersection(claimFacets, COLLECTIVE_FACETS).length > 0
        || intersection(domainTokens, COLLECTIVE_CLAIM_TOKENS).length > 0;
    const inheritQuestionEntities = claimEntities.size === 0 && !collectiveClaim;
    const entityTokens = new Set<string>();
    unionInto(entityTokens, claimEntities.size > 0 ? claimEntities : inheritQuestionEntities ? questionEntities : new Set<string>());
    if (systemic)
        unionInto(domainTokens, domainTokensIn(question));
    return { teams, facets, seasons, domainTokens, entityTokens };
}

function scopeIsEmpty(scope: ScopeProfile): boolean {
    return scope.teams.size === 0
        && scope.facets.size === 0
        && scope.seasons.size === 0
        && scope.domainTokens.size === 0
        && scope.entityTokens.size === 0;
}

function legacyAccessClaim(claim: string): boolean {
    return LEGACY_ACCESS_RES.some(pattern => pattern.test(claim));
}

function evidenceBearsOnScope(scope: ScopeProfile, evidence: EvidenceProfile): boolean {
    if (scope.teams.size > 0 && intersection(scope.teams, evidence.teams).length === 0)
        return false;
    if (scope.seasons.size > 0 && intersection(scope.seasons, evidence.seasons).length === 0)
        return false;
    if (scope.entityTokens.size > 0 && intersection(scope.entityTokens, evidence.tokens).length === 0)
        return false;
    if (scope.facets.size > 0) {
        if (intersection(scope.facets, evidence.facets).length > 0)
            return true;
        return intersection(scope.domainTokens, evidence.tokens).length > 0;
    }
    if (scope.teams.size > 0)
        return true;
    return intersection(scope.domainTokens, evidence.tokens).length > 0
        || intersection(scope.entityTokens, evidence.tokens).length > 0;
}

function isCapitulationClaim(text: string, guardText = text): boolean {
    if (DISCLAIMER_RE.test(text) || NEGATED_CLAIM_RE.test(text))
        return false;
    if (ACCESS_FAILURE_CLAIM_RE.test(text) && RECOVERY_CONTEXT_RE.test(guardText))
        return false;
    if (LIMITATION_SUFFICIENCY_RE.test(guardText) || LIMITATION_PROXY_RE.test(guardText) || META_CONTEXT_RE.test(guardText))
        return false;
    if (CAPITULATION_RES.some(pattern => pattern.test(text)))
        return true;
    const broad = BROAD_MISSING_RE.exec(text);
    if (!broad)
        return false;
    return DATA_CLAIM_CONTEXT_RE.test(text) || facetsIn(broad[1] ?? "").size > 0;
}

function capitulationClaims(text: string): string[] {
    const claims: string[] = [];
    const seen = new Set<string>();
    for (const sentence of splitSentences(text)) {
        const fragments = sentence
            .split(/,|;|\b(?:but|however|whereas|yet|while|although|though)\b/i)
            .map(part => part.trim())
            .filter(part => part.length > 0);
        const candidates = fragments.length > 1 ? fragments : [sentence];
        let matched = false;
        for (const fragment of candidates) {
            if (!isCapitulationClaim(fragment, sentence))
                continue;
            matched = true;
            const key = normalizeText(fragment);
            if (seen.has(key))
                continue;
            seen.add(key);
            claims.push(fragment);
        }
        if (!matched && isCapitulationClaim(sentence)) {
            const key = normalizeText(sentence);
            if (!seen.has(key)) {
                seen.add(key);
                claims.push(sentence);
            }
        }
    }
    return claims;
}

const NUMBER_RE = /(?<![\w.])[-+]?(?:\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?|\.\d+)(?!\w|\.\d)/g;
const SEASON_RE = /\b(?:19|20)\d\d\s*[-/–—]\s*\d{2,4}\b/g;

function addEvidenceValue(values: number[], value: unknown) {
    if (typeof value === "number") {
        if (Number.isFinite(value))
            values.push(value);
        return;
    }
    if (typeof value === "string") {
        for (const match of value.replace(SEASON_RE, " ").matchAll(NUMBER_RE)) {
            const num = Number(match[0].replace(/,/g, ""));
            if (Number.isFinite(num))
                values.push(num);
        }
    }
}

function walkEvidence(value: unknown, values: number[]) {
    if (value === null || value === undefined)
        return;
    if (Array.isArray(value)) {
        for (const item of value)
            walkEvidence(item, values);
        return;
    }
    if (typeof value === "object") {
        for (const item of Object.values(value as Record<string, unknown>))
            walkEvidence(item, values);
        return;
    }
    addEvidenceValue(values, value);
}

function legacyAnsweredContentGuard(text: string, sources: readonly SourceRecord[]): boolean {
    const evidenceNumbers: number[] = [];
    for (const record of sources) {
        try {
            const result = sourceResult(record);
            if (!result.isError)
                walkEvidence(result.structuredContent.result, evidenceNumbers);
        }
        catch {
        }
    }
    const proseFigures = (text.replace(SEASON_RE, " ").match(NUMBER_RE) ?? [])
        .map(raw => Number(raw.replace(/,/g, "")))
        .filter(value => Number.isFinite(value));
    const substantive = proseFigures.filter(value => Math.abs(value) >= 10 || !Number.isInteger(value));
    const bound = substantive.filter(value => evidenceNumbers.some(ev => numbersClose(value, ev) || numbersCloseScaled(value, ev)));
    return bound.length >= 3;
}

function contradictionFeedback(claim: string, evidence: EvidenceProfile[]): string {
    const cited = claim.replace(/\s+/g, " ").slice(0, 110);
    const labels = evidence.slice(0, 4).map(item => item.label).join(", ");
    const suffix = evidence.length > 4 ? ` and ${evidence.length - 4} more` : "";
    return `the submission claims data is unavailable ("${cited}"), but the run evidence journal already contains successful bearing retrieval evidence: ${labels}${suffix}. Contradiction: available evidence not used. Re-read those successful results and answer the claimed-missing part from them, or narrow the claim to a genuinely unsupported sub-question; empty zero-row results are findings and do not cancel successful bearing evidence.`;
}

export function auditSurrenderClaims(
    input: Pick<AnswerSubmission, "blocks">,
    sources: readonly SourceRecord[],
    question?: string
): string[] {
    const text = input.blocks.map(block => block.text).join("\n");
    const claims = capitulationClaims(text);
    if (claims.length === 0)
        return [];
    const evidence = successfulEvidenceProfiles(sources);
    if (evidence.length === 0)
        return [];
    if (!question) {
        const contradicted = claims.filter(claim => {
            if (legacyAccessClaim(claim))
                return true;
            const scope = scopeProfile(claim, "");
            return scopeIsEmpty(scope) || evidence.some(profile => evidenceBearsOnScope(scope, profile));
        });
        if (contradicted.length === 0 || legacyAnsweredContentGuard(text, sources))
            return [];
        const cited = contradicted.slice(0, 2).map(claim => claim.replace(/\s+/g, " ").slice(0, 110));
        return [
            `the submission surrenders on data access ("${cited.join('" / "')}") but this run already holds non-empty tool results: ${evidence.slice(0, 4).map(item => item.label).join(", ")}${evidence.length > 4 ? ` and ${evidence.length - 4} more` : ""}. Compose the answer from the evidence in hand — re-read those results before claiming retrieval failed. If a specific sub-question's data is genuinely absent, say so for that sub-question only and record it in omitted; a blanket surrender over evidence is a fabricated limitation.`
        ];
    }
    const contradictions: string[] = [];
    for (const claim of claims) {
        const scope = scopeProfile(claim, question);
        const bearing = evidence.filter(profile => evidenceBearsOnScope(scope, profile));
        if (bearing.length > 0) {
            contradictions.push(contradictionFeedback(claim, bearing));
            break;
        }
    }
    return contradictions;
}
