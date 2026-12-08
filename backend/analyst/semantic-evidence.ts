import { objectValue, sourceResult, type SourceRecord } from "./python-tools.js";

type EvidenceValue = {
    key: string;
    metric: string;
    value: number;
    unit?: string;
};

export type EvidenceRow = {
    ref: string;
    tool: string;
    rowIndex: number;
    row: Record<string, unknown>;
    entity?: string;
    entityDisplay?: string;
    season?: string;
    values: EvidenceValue[];
};

export type CapFigure = {
    kind: "payroll" | "cap" | "tax" | "apron1" | "apron2" | "room_apron1" | "room_apron2";
    value: number;
    ref: string;
    tool: string;
    season?: string;
    team?: string;
    derived: boolean;
    path: string;
    key?: string;
    canonicalLine?: boolean;
};

type CountFigure = {
    value: number;
    key: string;
    ref: string;
    tool: string;
    season?: string;
    strong: boolean;
};

export type SemanticEvidenceIndex = {
    rows: EvidenceRow[];
    capFigures: CapFigure[];
    countFigures: CountFigure[];
};

const MAX_ROWS_PER_SOURCE = 500;
const MAX_TOTAL_ROWS = 2000;

function finiteNumber(value: unknown): number | undefined {
    if (typeof value === "number" && Number.isFinite(value))
        return value;
    return undefined;
}

const TEAM_ENTITY_ALIASES = new Map<string, string>([
    ["atlantahawks", "atl"], ["hawks", "atl"], ["bostonceltics", "bos"], ["celtics", "bos"],
    ["brooklynnets", "bkn"], ["nets", "bkn"], ["charlottehornets", "cha"], ["hornets", "cha"],
    ["chicagobulls", "chi"], ["bulls", "chi"], ["clevelandcavaliers", "cle"], ["cavaliers", "cle"], ["cavs", "cle"],
    ["dallasmavericks", "dal"], ["mavericks", "dal"], ["mavs", "dal"], ["denvernuggets", "den"], ["nuggets", "den"],
    ["detroitpistons", "det"], ["pistons", "det"], ["goldenstatewarriors", "gsw"], ["warriors", "gsw"],
    ["houstonrockets", "hou"], ["rockets", "hou"], ["indianapacers", "ind"], ["pacers", "ind"],
    ["losangelesclippers", "lac"], ["laclippers", "lac"], ["clippers", "lac"], ["losangeleslakers", "lal"], ["lalakers", "lal"], ["lakers", "lal"],
    ["memphisgrizzlies", "mem"], ["grizzlies", "mem"], ["miamiheat", "mia"], ["heat", "mia"],
    ["milwaukeebucks", "mil"], ["bucks", "mil"], ["minnesotatimberwolves", "min"], ["timberwolves", "min"], ["wolves", "min"],
    ["neworleanspelicans", "nop"], ["pelicans", "nop"], ["newyorkknicks", "nyk"], ["knicks", "nyk"],
    ["oklahomacitythunder", "okc"], ["thunder", "okc"], ["orlandomagic", "orl"], ["magic", "orl"],
    ["philadelphia76ers", "phi"], ["philadelphiasixers", "phi"], ["sixers", "phi"], ["76ers", "phi"],
    ["phoenixsuns", "phx"], ["suns", "phx"], ["portlandtrailblazers", "por"], ["trailblazers", "por"], ["blazers", "por"],
    ["sacramentokings", "sac"], ["kings", "sac"], ["sanantoniospurs", "sas"], ["spurs", "sas"],
    ["torontoraptors", "tor"], ["raptors", "tor"], ["utahjazz", "uta"], ["jazz", "uta"],
    ["washingtonwizards", "was"], ["wizards", "was"]
]);

function normalizedText(value: unknown): string {
    const normalized = String(value ?? "")
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "");
    return TEAM_ENTITY_ALIASES.get(normalized) ?? normalized;
}

function canonicalMetric(key: string): string {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]+/g, "");
    const aliases: Record<string, string> = {
        pts: "points", ppg: "points", points: "points", pointspergame: "points",
        reb: "rebounds", rpg: "rebounds", rebounds: "rebounds", reboundspergame: "rebounds",
        ast: "assists", apg: "assists", assists: "assists", assistspergame: "assists",
        stl: "steals", spg: "steals", steals: "steals",
        blk: "blocks", bpg: "blocks", blocks: "blocks",
        gp: "games", g: "games", games: "games", gamesplayed: "games",
        min: "minutes", mpg: "minutes", minutes: "minutes",
        tspct: "true_shooting", ts: "true_shooting", trueshooting: "true_shooting",
        fgpct: "field_goal_pct", fg: "field_goal_pct",
        fg3pct: "three_point_pct", threeptpct: "three_point_pct", tpm: "three_point_pct",
        ftpct: "free_throw_pct",
        netrating: "net_rating", netrtg: "net_rating",
        offrating: "offensive_rating", ortg: "offensive_rating",
        defrating: "defensive_rating", drtg: "defensive_rating",
        payroll: "payroll", salary: "salary", caphit: "salary",
        w: "wins", wins: "wins", l: "losses", losses: "losses"
    };
    return aliases[normalized] ?? normalized;
}

function canonicalSeason(value: unknown): string | undefined {
    if (typeof value !== "string")
        return undefined;
    const match = /^(\d{4})-(\d{2})$/.exec(value.trim());
    if (!match || Number(match[2]) !== (Number(match[1]) + 1) % 100)
        return undefined;
    return `${match[1]}-${match[2]}`;
}

function endYearSeason(value: unknown): string | undefined {
    const num = finiteNumber(value);
    if (num === undefined || !Number.isInteger(num) || num < 1900 || num > 2200)
        return undefined;
    return `${num - 1}-${String(num % 100).padStart(2, "0")}`;
}

function seasonFromRow(row: Record<string, unknown>, data: Record<string, unknown>): string | undefined {
    for (const key of ["_season", "season_label", "cap_season", "capseason"]) {
        const direct = canonicalSeason(row[key]);
        if (direct)
            return direct;
    }
    const semantic = objectValue(data.season_semantics);
    const resolved = Array.isArray(semantic?.resolved_labels) ? semantic.resolved_labels : [];
    for (const [key, value] of Object.entries(row)) {
        for (const raw of resolved) {
            const item = objectValue(raw);
            if (!item || String(item.column ?? "").toLowerCase() !== key.toLowerCase() || String(item.observed) !== String(value))
                continue;
            const label = canonicalSeason(item.season_label);
            if (label)
                return label;
        }
    }
    const meta = objectValue(data.meta);
    const metaSeason = canonicalSeason(meta?.season) ?? canonicalSeason(meta?.cap_season) ?? canonicalSeason(data.season);
    if (metaSeason)
        return metaSeason;
    return endYearSeason(row.season) ?? endYearSeason(row.SEASON);
}

function entityFromRow(row: Record<string, unknown>): { key: string; display: string } | undefined {
    const preferred = [
        /^(player|playername|player_name|name)$/i,
        /^(team|teamname|team_name|teamabbr|team_abbreviation|teamtricode|team_tricode)$/i,
        /player|athlete/i,
        /team/i,
        /^(group_name|lineup|unit|entity|name)$/i
    ];
    for (const pattern of preferred) {
        for (const [key, value] of Object.entries(row)) {
            if (typeof value !== "string" || !value.trim() || !pattern.test(key))
                continue;
            const normalized = normalizedText(value);
            if (normalized.length >= 2)
                return { key: normalized, display: value.trim() };
        }
    }
    return undefined;
}

function canonicalUnit(value: string): string {
    const normalized = value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
    if (["usd", "dollar", "dollars", "usd_dollar"].includes(normalized))
        return "usd_dollars";
    if (["million_usd", "millions_usd", "usd_million", "million_dollars", "millions_of_dollars"].includes(normalized))
        return "usd_millions";
    if (["ratio", "fraction", "decimal_fraction"].includes(normalized))
        return "fraction_0_1";
    return normalized;
}

function declaredUnits(data: Record<string, unknown>): Map<string, string> {
    const units = new Map<string, string>();
    const declared = objectValue(data.declared_column_semantics);
    for (const [key, raw] of Object.entries(declared ?? {})) {
        const item = objectValue(raw);
        if (typeof item?.unit === "string")
            units.set(key.toLowerCase(), canonicalUnit(item.unit));
    }
    const flat = objectValue(data.units);
    for (const [key, value] of Object.entries(flat ?? {}))
        if (typeof value === "string")
            units.set(key.toLowerCase(), canonicalUnit(value));
    const meta = objectValue(data.meta);
    for (const [key, value] of Object.entries(meta ?? {})) {
        if (!key.endsWith("_unit") || typeof value !== "string")
            continue;
        units.set(key.slice(0, -5).toLowerCase(), canonicalUnit(value));
    }
    return units;
}

function inferredUnit(key: string, value: number): string | undefined {
    const normalized = key.toLowerCase();
    if (/salary|payroll|cap|apron|tax|room|money|contract/.test(normalized))
        return Math.abs(value) > 100000 ? "usd_dollars" : undefined;
    if (/pct|percent|percentage/.test(normalized))
        return Math.abs(value) <= 1.5 ? "fraction_0_1" : "pct_0_100";
    return undefined;
}

function rowsArray(value: unknown): unknown[] | undefined {
    if (!Array.isArray(value))
        return undefined;
    const objects = value.filter(item => item !== null && typeof item === "object" && !Array.isArray(item));
    return objects.length > 0 && objects.length >= value.length / 2 ? value : undefined;
}

function collectRowArrays(node: unknown, out: unknown[][], depth = 0): void {
    if (depth > 5 || node === null || node === undefined)
        return;
    if (Array.isArray(node)) {
        if (rowsArray(node))
            out.push(node);
        else
            for (const item of node.slice(0, 100))
                collectRowArrays(item, out, depth + 1);
        return;
    }
    if (typeof node !== "object")
        return;
    for (const value of Object.values(node as Record<string, unknown>))
        if (typeof value === "object" && value !== null)
            collectRowArrays(value, out, depth + 1);
}

function capKindForKey(key: string): CapFigure["kind"] | undefined {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]+/g, "");
    if (["apron1", "firstapron", "projectedapron1"].includes(normalized))
        return "apron1";
    if (["apron2", "secondapron", "projectedapron2"].includes(normalized))
        return "apron2";
    if (["tax", "luxurytax", "luxurytaxline", "projectedtax", "taxline"].includes(normalized))
        return "tax";
    if (["cap", "salarycap", "capline", "projectedcap"].includes(normalized))
        return "cap";
    if (["payroll", "committedsalary", "committedpayroll", "teamsalary", "totalsalary"].includes(normalized))
        return "payroll";
    if (["roomunderapron1", "roombelowapron1", "apron1room", "roomapron1"].includes(normalized))
        return "room_apron1";
    if (["roomunderapron2", "roombelowapron2", "apron2room", "roomapron2"].includes(normalized))
        return "room_apron2";
    return undefined;
}

function firstRecordValue(record: Record<string, unknown>, names: readonly string[]): unknown {
    for (const name of names)
        for (const [key, value] of Object.entries(record))
            if (key.toLowerCase() === name.toLowerCase())
                return value;
    return undefined;
}

function capFrameSeason(record: Record<string, unknown>): string | undefined {
    const capSeason = canonicalSeason(firstRecordValue(record, ["cap_season", "capseason"]));
    if (capSeason)
        return capSeason;
    const labelSeason = canonicalSeason(firstRecordValue(record, ["season_label", "seasonlabel"]));
    if (labelSeason)
        return labelSeason;
    const endYear = firstRecordValue(record, ["season"]);
    const semanticEndYear = canonicalSeason(endYear) ?? endYearSeason(endYear);
    if (semanticEndYear)
        return semanticEndYear;
    return canonicalSeason(firstRecordValue(record, ["_season"]));
}

function canonicalCapLineKey(key: string, path: string): boolean {
    const normalized = key.toLowerCase().replace(/[^a-z0-9]+/g, "");
    if (["salarycap", "luxurytax", "luxurytaxline", "taxline", "capline", "apron1", "firstapron", "apron2", "secondapron", "projectedcap", "projectedtax", "projectedapron1", "projectedapron2"].includes(normalized))
        return true;
    return /(?:^|\.)meta(?:\.cap_lines)?\.(?:cap|tax|apron1|apron2)$/.test(path.toLowerCase());
}

function scanCapFigures(node: unknown, scan: {
    ref: string;
    tool: string;
    season?: string;
    team?: string;
    units?: Map<string, string>;
    out: CapFigure[];
}, path: string, depth = 0): void {
    if (depth > 6 || node === null || node === undefined)
        return;
    if (Array.isArray(node)) {
        node.slice(0, 200).forEach((item, index) => scanCapFigures(item, scan, `${path}[${index}]`, depth + 1));
        return;
    }
    if (typeof node !== "object")
        return;
    const record = node as Record<string, unknown>;
    const frameSeason = capFrameSeason(record) ?? scan.season;
    const effectiveScan = frameSeason && frameSeason !== scan.season ? { ...scan, season: frameSeason } : scan;
    const contextual = /cap|apron|tax|meta|lines|ledger|summary/i.test(path);
    const recordCapKeys = Object.keys(record).filter(key => capKindForKey(key) !== undefined);
    const teamValue = firstRecordValue(record, ["team"]);
    const team = typeof teamValue === "string" ? teamValue.toUpperCase() : effectiveScan.team;
    for (const [key, raw] of Object.entries(record)) {
        const kind = capKindForKey(key);
        const value = finiteNumber(raw);
        if (!kind || value === undefined)
            continue;
        if ((kind === "cap" || kind === "payroll") && !contextual && recordCapKeys.length < 2 && key.toLowerCase() !== "payroll")
            continue;
        const unit = effectiveScan.units?.get(key.toLowerCase()) ?? inferredUnit(key, value);
        const canonicalValue = (unit ?? "").includes("usd_millions") ? value * 1_000_000 : value;
        const figurePath = path ? `${path}.${key}` : key;
        effectiveScan.out.push({
            kind,
            value: canonicalValue,
            ref: effectiveScan.ref,
            tool: effectiveScan.tool,
            season: effectiveScan.season,
            team,
            derived: false,
            path: figurePath,
            key,
            canonicalLine: canonicalCapLineKey(key, figurePath)
        });
    }
    for (const [key, value] of Object.entries(record))
        if (typeof value === "object" && value !== null)
            scanCapFigures(value, effectiveScan, path ? `${path}.${key}` : key, depth + 1);
}

function countKeyStrong(key: string): boolean {
    const normalized = key.toLowerCase();
    if (normalized === "row_count" || normalized === "rowcount" || normalized === "n")
        return false;
    return /(^|_)(count|pool_size|qualifying_rows|qualifiers|matches|entries|total_players|total_teams|total_lineups|player_count|team_count|lineup_count|num_players|num_teams|num_lineups)(_|$)/.test(normalized);
}

function scanCountFigures(node: unknown, scan: { ref: string; tool: string; season?: string; out: CountFigure[] }, path: string, depth = 0): void {
    if (depth > 5 || node === null || node === undefined)
        return;
    if (Array.isArray(node)) {
        node.slice(0, 80).forEach((item, index) => scanCountFigures(item, scan, `${path}[${index}]`, depth + 1));
        return;
    }
    if (typeof node !== "object")
        return;
    for (const [key, raw] of Object.entries(node as Record<string, unknown>)) {
        const value = finiteNumber(raw);
        if (value !== undefined && Number.isInteger(value) && value >= 0 && value <= 100000 && countKeyStrong(key)) {
            scan.out.push({ value, key, ref: scan.ref, tool: scan.tool, season: scan.season, strong: true });
        }
        if (typeof raw === "object" && raw !== null)
            scanCountFigures(raw, scan, path ? `${path}.${key}` : key, depth + 1);
    }
}

function deriveCapRooms(figures: CapFigure[]): CapFigure[] {
    const out: CapFigure[] = [];
    const groups = new Map<string, CapFigure[]>();
    for (const figure of figures) {
        const key = `${figure.ref}\u0000${figure.team ?? ""}\u0000${figure.season ?? ""}`;
        const group = groups.get(key) ?? [];
        group.push(figure);
        groups.set(key, group);
    }
    for (const [key, group] of groups) {
        for (const kind of ["apron1", "apron2"] as const) {
            const roomKind = kind === "apron1" ? "room_apron1" : "room_apron2";
            if (group.some(figure => figure.kind === roomKind))
                continue;
            const lines = group.filter(figure => figure.kind === kind);
            const payrolls = group.filter(figure => figure.kind === "payroll");
            if (lines.length !== 1 || payrolls.length !== 1)
                continue;
            const [ref, team, season] = key.split("\u0000");
            out.push({
                kind: roomKind,
                value: lines[0].value - payrolls[0].value,
                ref,
                tool: lines[0].tool,
                season: season || undefined,
                team: team || undefined,
                derived: true,
                path: `${lines[0].path}-payroll`
            });
        }
    }
    return out;
}

function unwrapResultData(data: Record<string, unknown>): Record<string, unknown> {
    const nested = objectValue(data.result);
    if (!nested)
        return data;
    if (!Array.isArray(data.rows) && (Array.isArray(nested.rows) || objectValue(nested.meta)))
        return nested;
    return data;
}

export function buildSemanticEvidenceIndex(sources: readonly SourceRecord[]): SemanticEvidenceIndex {
    const rows: EvidenceRow[] = [];
    const capFigures: CapFigure[] = [];
    const countFigures: CountFigure[] = [];
    const seenRefs = new Set<string>();
    for (const record of sources) {
        if (seenRefs.has(record.ref) || rows.length >= MAX_TOTAL_ROWS)
            continue;
        seenRefs.add(record.ref);
        try {
            const result = sourceResult(record);
            if (result.isError)
                continue;
            const data = objectValue(result.structuredContent.result) ? unwrapResultData(objectValue(result.structuredContent.result)!) : undefined;
            if (!data)
                continue;
            const units = declaredUnits(data);
            const arrays: unknown[][] = [];
            collectRowArrays(data.rows ?? data, arrays);
            let rowIndexOffset = 0;
            for (const array of arrays) {
                for (const rawRow of array.slice(0, MAX_ROWS_PER_SOURCE)) {
                    const row = objectValue(rawRow);
                    if (!row)
                        continue;
                    const entity = entityFromRow(row);
                    const season = seasonFromRow(row, data);
                    const values: EvidenceValue[] = [];
                    for (const [key, raw] of Object.entries(row)) {
                        const value = finiteNumber(raw);
                        if (value === undefined || /^(_?season|seasonyear|seasonid|year)$/i.test(key))
                            continue;
                        const declared = units.get(key.toLowerCase());
                        const inferred = inferredUnit(key, value);
                        const unit = (declared === "pct" || declared === "percent" || declared === "percentage") && inferred ? inferred : declared ?? inferred;
                        values.push({ key, metric: canonicalMetric(key), value, ...(unit ? { unit } : {}) });
                    }
                    rows.push({
                        ref: record.ref,
                        tool: record.tool,
                        rowIndex: rowIndexOffset,
                        row,
                        ...(entity ? { entity: entity.key, entityDisplay: entity.display } : {}),
                        ...(season ? { season } : {}),
                        values
                    });
                    rowIndexOffset += 1;
                    if (rows.length >= MAX_TOTAL_ROWS)
                        break;
                }
                if (rows.length >= MAX_TOTAL_ROWS)
                    break;
            }
            const meta = objectValue(data.meta);
            const metaSeason = meta ? canonicalSeason(firstRecordValue(meta, ["cap_season", "capseason", "season"])) : undefined;
            const explicitSourceSeason = metaSeason ?? canonicalSeason(data.season);
            const sourceSeason = explicitSourceSeason ?? rows.find(row => row.ref === record.ref)?.season;
            scanCapFigures(data, { ref: record.ref, tool: record.tool, ...(explicitSourceSeason ? { season: explicitSourceSeason } : {}), units, out: capFigures }, "result");
            scanCountFigures(data, { ref: record.ref, tool: record.tool, ...(sourceSeason ? { season: sourceSeason } : {}), out: countFigures }, "result");
        }
        catch {
        }
    }
    return { rows, capFigures: [...capFigures, ...deriveCapRooms(capFigures)], countFigures };
}

export function normalizeEntityText(value: unknown): string {
    return normalizedText(value);
}

export function canonicalMetricName(value: unknown): string {
    return canonicalMetric(String(value ?? ""));
}
