import { objectValue, type SourceRecord } from "./python-tools.js";
import { buildSemanticEvidenceIndex, type CapFigure } from "./semantic-evidence.js";
import { numbersClose } from "./verify-numeric.js";
import { seasonFromEndYear, seasonMentions, seasonTextRegex } from "./season-grammar.js";

type SubmissionShape = {
    blocks: readonly { text: string }[];
    artifacts?: readonly unknown[];
};

type CapLineKind = "cap" | "tax" | "apron1" | "apron2";

type CapCitation = {
    kind: CapLineKind;
    value: number;
    raw: string;
    season: string;
    context: string;
};

type MoneyMention = {
    value: number;
    raw: string;
    index: number;
    end: number;
};

const CAP_LINE_KINDS = new Set<CapFigure["kind"]>(["cap", "tax", "apron1", "apron2"]);
const MONEY_TEXT_RE = /\$\s*((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(million|millions|mln|m|billion|b|thousand|k)?\b/gi;
const ROLE_PATTERNS: { kind: CapLineKind; re: RegExp }[] = [
    { kind: "apron1", re: /\bfirst[-\s]+apron\b|\bapron\s*(?:1|one)\b/gi },
    { kind: "apron2", re: /\bsecond[-\s]+apron\b|\bapron\s*(?:2|two)\b/gi },
    { kind: "tax", re: /\bluxury[-\s]+tax(?:[-\s]+line)?\b|\btax[-\s]+line\b/gi },
    { kind: "cap", re: /\bsalary[-\s]+cap\b|\bcap[-\s]+line\b|\bcap\b/gi }
];
const CONNECTOR_BAD_RE = /\b(?:by|over|under|below|above|room|headroom|space|distance|margin|payroll|salary|committed|remaining|exceeds?|within)\b/i;
const DERIVED_CAP_USE_RE = /\b(?:max|maximum|exception|mle|bae|raise|tier|rookie\s+scale)\b|\d+(?:\.\d+)?\s*%/i;

function capKindLabel(kind: CapLineKind): string {
    if (kind === "apron1") return "first apron";
    if (kind === "apron2") return "second apron";
    if (kind === "tax") return "tax line";
    return "salary cap";
}

function moneyValue(num: string, magnitude: string | undefined): number | undefined {
    const parsed = Number(num.replace(/,/g, ""));
    if (!Number.isFinite(parsed))
        return undefined;
    const unit = (magnitude ?? "").toLowerCase();
    if (unit.startsWith("b"))
        return parsed * 1_000_000_000;
    if (unit.startsWith("m"))
        return parsed * 1_000_000;
    if (unit.startsWith("k"))
        return parsed * 1_000;
    return parsed;
}

function moneyMentions(text: string): MoneyMention[] {
    const out: MoneyMention[] = [];
    for (const match of text.matchAll(MONEY_TEXT_RE)) {
        const num = match[1];
        if (num === undefined)
            continue;
        const value = moneyValue(num, match[2]);
        if (value === undefined || value < 100_000 || value >= 1_000_000_000)
            continue;
        const index = match.index ?? 0;
        out.push({ value, raw: match[0], index, end: index + match[0].length });
    }
    return out;
}

function oneSeason(text: string): string | undefined {
    const seasons = [...new Set(seasonMentions(text).map(mention => mention.season))];
    return seasons.length === 1 ? seasons[0] : undefined;
}

function connectorText(text: string): string {
    return text
        .replace(seasonTextRegex(), " ")
        .replace(/\bseason\b/gi, " ")
        .replace(/[`*_()[\]{},:=;.!?]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .toLowerCase();
}

function citationConnector(connector: string, moneyBeforeRole: boolean): boolean {
    if (CONNECTOR_BAD_RE.test(connector))
        return false;
    const cleaned = connectorText(connector);
    if (moneyBeforeRole)
        return ["", "the", "is the", "as the", "for the", "in the"].includes(cleaned);
    return /^(?:(?:line|threshold)\s+)?(?:(?:for|in)\s+)?(?:of|is|was|equals?|equal\s+to|sits\s+at|sit\s+at|sat\s+at|stands\s+at|stand\s+at|stood\s+at|set\s+at|was\s+set\s+at|projected\s+at|is\s+projected\s+at|at)?$/.test(cleaned);
}

function contextAround(text: string, index: number, length: number): string {
    const start = Math.max(0, index - 70);
    const end = Math.min(text.length, index + length + 70);
    return text.slice(start, end).replace(/\s+/g, " ").trim();
}

function capKindFromText(value: unknown): CapLineKind | undefined {
    const text = String(value ?? "").toLowerCase();
    if (/\b(?:room|space|distance|margin|over|under|below|above|hit|hold|charge|casualty|number)\b/.test(text))
        return undefined;
    if (/\bfirst[-\s]+apron\b|\bapron\s*(?:1|one)\b/.test(text))
        return "apron1";
    if (/\bsecond[-\s]+apron\b|\bapron\s*(?:2|two)\b/.test(text))
        return "apron2";
    if (/\bluxury[-\s]+tax(?:[-\s]+line)?\b|\btax[-\s]+line\b/.test(text))
        return "tax";
    if (/\bsalary[-\s]+cap\b|\bcap[-\s]+line\b|\bcap\b/.test(text))
        return "cap";
    return undefined;
}

function proseCapCitations(blocks: readonly { text: string }[]): CapCitation[] {
    const citations: CapCitation[] = [];
    for (const block of blocks) {
        const sentences = block.text.split(/\n+|(?<=[.!?])\s+/).map(part => part.trim()).filter(part => part.length > 0);
        for (const sentence of sentences) {
            if (sentence.length > 700)
                continue;
            const season = oneSeason(sentence);
            if (!season)
                continue;
            const money = moneyMentions(sentence);
            if (money.length === 0)
                continue;
            for (const rolePattern of ROLE_PATTERNS) {
                for (const roleMatch of sentence.matchAll(rolePattern.re)) {
                    const roleStart = roleMatch.index ?? 0;
                    const roleEnd = roleStart + roleMatch[0].length;
                    if (rolePattern.kind === "cap" && DERIVED_CAP_USE_RE.test(sentence.slice(Math.max(0, roleStart - 80), roleStart)))
                        continue;
                    const candidates = money.flatMap(hit => {
                        const after = hit.index >= roleEnd;
                        const before = hit.end <= roleStart;
                        if (!after && !before)
                            return [];
                        const distance = after ? hit.index - roleEnd : roleStart - hit.end;
                        if (distance > 100)
                            return [];
                        const connector = after ? sentence.slice(roleEnd, hit.index) : sentence.slice(hit.end, roleStart);
                        if (!citationConnector(connector, before))
                            return [];
                        return [{ hit, distance }];
                    });
                    if (candidates.length === 0)
                        continue;
                    candidates.sort((a, b) => a.distance - b.distance);
                    const best = candidates[0];
                    const tied = candidates[1];
                    if (!best || (tied && best.distance === tied.distance))
                        continue;
                    const hit = best.hit;
                    citations.push({
                        kind: rolePattern.kind,
                        value: hit.value,
                        raw: hit.raw,
                        season,
                        context: contextAround(sentence, roleStart, roleMatch[0].length)
                    });
                }
            }
        }
    }
    return citations;
}

type ArtifactColumn = {
    key: string;
    label: string;
    numeric: boolean;
    position: number;
};

function artifactColumns(artifact: Record<string, unknown>): ArtifactColumn[] {
    if (!Array.isArray(artifact.columns))
        return [];
    return artifact.columns.flatMap((raw, position) => {
        if (typeof raw === "string")
            return [{ key: raw, label: raw, numeric: false, position }];
        const column = objectValue(raw);
        if (!column || typeof column.key !== "string")
            return [];
        return [{
            key: column.key,
            label: typeof column.label === "string" ? column.label : column.key,
            numeric: column.numeric === true,
            position
        }];
    });
}

function tableCell(row: unknown, column: ArtifactColumn): unknown {
    if (Array.isArray(row))
        return row[column.position];
    return objectValue(row)?.[column.key];
}

function recordValue(record: Record<string, unknown>, names: readonly string[]): unknown {
    for (const name of names)
        for (const [key, value] of Object.entries(record))
            if (key.toLowerCase() === name.toLowerCase())
                return value;
    return undefined;
}

function seasonValue(value: unknown): string | undefined {
    if (typeof value === "number" || typeof value === "string")
        return seasonFromEndYear(value) ?? seasonMentions(String(value))[0]?.season;
    return undefined;
}

function artifactCitationSeason(row: unknown, label: unknown, artifact: Record<string, unknown>): string | undefined {
    const collect = () => {
        const seasons: string[] = [];
        return {
            seasons,
            add(season: string | undefined) {
                if (season && !seasons.includes(season))
                    seasons.push(season);
            },
            addText(text: unknown) {
                for (const mention of seasonMentions(String(text ?? "")))
                    this.add(mention.season);
            }
        };
    };
    const rowSeasons = collect();
    const rowObject = objectValue(row);
    if (rowObject)
        rowSeasons.add(seasonValue(recordValue(rowObject, ["cap_season", "capseason", "capSeason", "season_label", "season", "_season"])));
    if (Array.isArray(row))
        for (const cell of row)
            rowSeasons.addText(cell);
    rowSeasons.addText(label);
    if (rowSeasons.seasons.length === 1)
        return rowSeasons.seasons[0];
    if (rowSeasons.seasons.length > 1)
        return undefined;
    const artifactSeasons = collect();
    artifactSeasons.addText(artifact.title);
    artifactSeasons.addText(artifact.subtitle);
    artifactSeasons.addText(artifact.footnote);
    return artifactSeasons.seasons.length === 1 ? artifactSeasons.seasons[0] : undefined;
}

function artifactMoney(raw: unknown, context: string): number | undefined {
    let value: number | undefined;
    let explicitMillions = false;
    if (typeof raw === "number" && Number.isFinite(raw))
        value = raw;
    if (typeof raw === "string") {
        const match = /^\s*\$?\s*([-+]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(million|millions|mln|m)?\s*$/i.exec(raw);
        if (match && match[1] !== undefined) {
            value = Number(match[1].replace(/,/g, ""));
            explicitMillions = typeof match[2] === "string";
        }
    }
    if (value === undefined || !Number.isFinite(value))
        return undefined;
    const declaredMillions = explicitMillions || /\$\s*m\b|\busd\s*m\b|\bmillions?\b|\bin\s+m\b/i.test(context);
    if (declaredMillions) {
        if (Math.abs(value) >= 100_000)
            return undefined;
        return value * 1_000_000;
    }
    return value;
}

function artifactCapCitations(artifacts: readonly unknown[] | undefined): CapCitation[] {
    const citations: CapCitation[] = [];
    for (const rawArtifact of artifacts ?? []) {
        const artifact = objectValue(rawArtifact);
        if (!artifact || artifact.kind !== "table" || !Array.isArray(artifact.rows))
            continue;
        const columns = artifactColumns(artifact);
        if (columns.length < 2)
            continue;
        const measure = columns.find(column => !column.numeric && (artifact.rows as unknown[]).some(row => capKindFromText(tableCell(row, column)) !== undefined))
            ?? columns.find(column => !column.numeric && /measure|line|metric|item|threshold|category/i.test(`${column.key} ${column.label}`))
            ?? columns.find(column => !column.numeric);
        const valueColumn = columns.find(column => column.numeric)
            ?? columns.find(column => (artifact.rows as unknown[]).some(row => {
                const value = artifactMoney(tableCell(row, column), `${column.key} ${column.label} ${String(artifact.title ?? "")}`);
                return value !== undefined && value >= 100_000;
            }));
        if (!measure || !valueColumn)
            continue;
        (artifact.rows as unknown[]).forEach(row => {
            const label = tableCell(row, measure);
            const kind = capKindFromText(label);
            if (!kind)
                return;
            const season = artifactCitationSeason(row, label, artifact);
            if (!season)
                return;
            const rawValue = tableCell(row, valueColumn);
            const scaleContext = `${valueColumn.key} ${valueColumn.label} ${String(artifact.title ?? "")} ${String(label ?? "")}`;
            const value = artifactMoney(rawValue, scaleContext);
            if (value === undefined || value < 100_000)
                return;
            citations.push({
                kind,
                value,
                raw: typeof rawValue === "string" && rawValue.includes("$") ? rawValue : `$${Math.round(value).toLocaleString("en-US")}`,
                season,
                context: `${String(label ?? "")} in ${String(artifact.title ?? "table artifact")}`.replace(/\s+/g, " ").trim()
            });
        });
    }
    return citations;
}

function distinctValues(values: readonly number[]): number[] {
    const out: number[] = [];
    for (const value of values)
        if (!out.some(existing => numbersClose(existing, value)))
            out.push(value);
    return out;
}

function moneyText(value: number): string {
    return `$${Math.round(value).toLocaleString("en-US")}`;
}

function compactContext(value: string): string {
    return value.replace(/\s+/g, " ").trim().slice(0, 110);
}

function dedupeCitations(citations: readonly CapCitation[]): CapCitation[] {
    const seen = new Set<string>();
    return citations.filter(citation => {
        const key = `${citation.kind}|${citation.season}|${Math.round(citation.value)}`;
        if (seen.has(key))
            return false;
        seen.add(key);
        return true;
    });
}

function questionStipulatedCapCitations(question: string | undefined): CapCitation[] {
    if (!question || !/\b(?:using|assume|assuming|given|stipulated|stipulate|suppose|hypothetical)\b/i.test(question))
        return [];
    return proseCapCitations([{ text: question }]);
}

export function auditCapFrameSeasonCitations(input: SubmissionShape, sources: readonly SourceRecord[], question?: string): string[] {
    const figures = buildSemanticEvidenceIndex(sources).capFigures.filter(figure =>
        figure.canonicalLine === true
        && figure.season !== undefined
        && CAP_LINE_KINDS.has(figure.kind)
    );
    if (figures.length === 0)
        return [];
    const stipulated = questionStipulatedCapCitations(question);
    const citations = dedupeCitations([...proseCapCitations(input.blocks), ...artifactCapCitations(input.artifacts)])
        .filter(citation => !stipulated.some(asked => asked.kind === citation.kind && asked.season === citation.season && numbersClose(asked.value, citation.value)));
    const flags: string[] = [];
    for (const citation of citations) {
        if (flags.length >= 4)
            break;
        const sameSeason = figures.filter(figure => figure.kind === citation.kind && figure.season === citation.season);
        if (sameSeason.length === 0)
            continue;
        const expectedValues = distinctValues(sameSeason.map(figure => figure.value));
        if (expectedValues.length !== 1)
            continue;
        const expected = expectedValues[0];
        if (expected === undefined || numbersClose(citation.value, expected))
            continue;
        const wrongSeasons = [...new Set(figures
            .filter(figure => figure.kind === citation.kind && figure.season !== citation.season && numbersClose(figure.value, citation.value))
            .map(figure => figure.season as string))]
            .sort();
        if (wrongSeasons.length > 0) {
            flags.push(
                `cap-frame wrong season: the answer cites the ${capKindLabel(citation.kind)} as ${citation.raw} for ${citation.season}, but the warehouse ${capKindLabel(citation.kind)} for ${citation.season} is ${moneyText(expected)}; ${citation.raw} matches the ${wrongSeasons.join(", ")} line — pin the cap-frame constant to its own season before answering (near "${compactContext(citation.context)}")`
            );
            continue;
        }
        const wrongRoles = [...new Set(figures
            .filter(figure => figure.kind !== citation.kind && figure.season === citation.season && CAP_LINE_KINDS.has(figure.kind) && numbersClose(figure.value, citation.value))
            .map(figure => figure.kind as CapLineKind))]
            .sort();
        const wrongRole = wrongRoles.length === 1 ? wrongRoles[0] : undefined;
        if (wrongRole) {
            flags.push(
                `cap-frame wrong role: the answer labels ${citation.raw} as the ${citation.season} ${capKindLabel(citation.kind)}, but that amount is the warehouse ${capKindLabel(wrongRole)} for ${citation.season}; the warehouse ${capKindLabel(citation.kind)} is ${moneyText(expected)} — do not swap cap-frame roles (near "${compactContext(citation.context)}")`
            );
            continue;
        }
        flags.push(
            `cap-frame wrong constant: the answer cites the ${capKindLabel(citation.kind)} as ${citation.raw} for ${citation.season}, but the warehouse ${capKindLabel(citation.kind)} for ${citation.season} is ${moneyText(expected)} — correct the season-keyed cap-frame constant or remove the claim (near "${compactContext(citation.context)}")`
        );
        if (flags.length >= 4)
            break;
    }
    return flags;
}
