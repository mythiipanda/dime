import { Type } from "typebox";
import { Value } from "typebox/value";
import { objectValue, sourceResult, type SourceRecord } from "./python-tools.js";
import { field, resolveProvenance } from "./player-card.js";
import { constructionSeasonEcho, tradeConstructionFromArgs, numOrNull, stringList, textOrNull } from "./construction.js";

const tradeVerdictSchema = Type.Object({
    kind: Type.Literal("trade_verdict"),
    title: field,
    ref: field
}, { additionalProperties: false });

const EVALUATION_TOOLS = new Set(["get_trade_check", "get_trade_legality"]);

const VERDICT_TEAM_NUMERIC_KEYS = [
    "payroll_after", "outgoing_matching", "matching_margin",
    "cap_room_after", "tax_room_after", "apron1_room", "apron2_room"
] as const;

function resolveTpeCreation(value: unknown) {
    const tpe = objectValue(value);
    if (!tpe) return undefined;
    const amount = numOrNull(tpe.amount);
    if (amount === null) return undefined;
    return {
        amount,
        ...(textOrNull(tpe.condition) ? { condition: tpe.condition } : {})
    };
}


function resolvePicks(value: unknown): { year: number; round: number; swap?: boolean; protection?: string }[] {
    if (!Array.isArray(value)) return [];
    const picks: { year: number; round: number; swap?: boolean; protection?: string }[] = [];
    for (const entry of value) {
        const pick = objectValue(entry);
        const year = numOrNull(pick?.year);
        if (!pick || year === null) continue;
        const round = numOrNull(pick.round) ?? 1;
        const protection = textOrNull(pick.protection);
        picks.push({
            year, round,
            ...(pick.swap === true ? { swap: true } : {}),
            ...(protection ? { protection } : {})
        });
        if (picks.length >= 8) break;
    }
    return picks;
}

function resolvePlayerSalaryRows(value: unknown): Record<string, unknown>[] {
    if (!Array.isArray(value)) return [];
    const rows: Record<string, unknown>[] = [];
    for (const entry of value) {
        const row = objectValue(entry);
        const player = textOrNull(row?.player);
        const salary = numOrNull(row?.salary);
        if (!row || !player || salary === null) continue;
        const baseSalary = numOrNull(row.base_salary);
        const tradeKickerAmount = numOrNull(row.trade_kicker_amount);
        rows.push({
            player, salary,
            ...(baseSalary !== null ? { baseSalary } : {}),
            ...(tradeKickerAmount !== null ? { tradeKickerAmount } : {})
        });
    }
    return rows;
}

type VerdictTeam = Record<string, unknown> & { team: string };
type CapLines = { cap: number; tax: number; apron1: number; apron2: number; source?: string; projected?: boolean; season?: string };
type ResolvedTeam = {
    payrollAfter: number | null;
    outgoingMatching: number | null;
    matchingMargin: number | null;
    matchingFailed: boolean | null;
    aggregates: boolean;
    capRoomAfter: number | null;
    taxRoomAfter: number | null;
    apron1Room: number | null;
    apron2Room: number | null;
    hardCapLines: Record<string, unknown>[];
    partialNumeric: Record<string, number | null>;
};

function resolveCapLines(data: Record<string, unknown>): CapLines | undefined {
    const meta = objectValue(data.meta);
    const raw = objectValue(meta?.cap_lines);
    if (!raw) return undefined;
    const cap = numOrNull(raw.cap);
    const tax = numOrNull(raw.tax);
    const apron1 = numOrNull(raw.apron1);
    const apron2 = numOrNull(raw.apron2);
    if (cap === null || tax === null || apron1 === null || apron2 === null) return undefined;
    const source = textOrNull(meta?.cap_lines_source);
    const season = textOrNull(meta?.season);
    return {
        cap, tax, apron1, apron2,
        ...(source ? { source } : {}),
        ...(typeof meta?.cap_lines_projected === "boolean" ? { projected: meta.cap_lines_projected } : {}),
        ...(season ? { season } : {})
    };
}

function verdictResolutionError(reason: string): Error {
    return new Error(`trade_verdict source is missing the resolved verdict block (${reason}) — the evaluator resolves salary matching, hard-cap lines and apron rooms; rerun the evaluation instead of substituting.`);
}

function validateHardCapLines(value: unknown, team: string): Record<string, unknown>[] {
    if (!Array.isArray(value)) throw verdictResolutionError(`hard_cap_lines for ${team} is not a list`);
    const lines: Record<string, unknown>[] = [];
    for (const entry of value) {
        const line = objectValue(entry);
        const apron = textOrNull(line?.apron);
        const amount = numOrNull(line?.amount);
        const room = numOrNull(line?.room);
        const roomUpperBound = numOrNull(line?.room_upper_bound);
        if (!line || !apron || amount === null || (room === null && roomUpperBound === null)
            || (line.violated !== null && typeof line.violated !== "boolean"))
            throw verdictResolutionError(`hard_cap_lines entry for ${team} is malformed`);
        const causes = stringList(line.causes);
        lines.push({
            apron, amount, room, violated: line.violated,
            ...(roomUpperBound !== null ? { room_upper_bound: roomUpperBound } : {}),
            ...(causes.length ? { causes } : {})
        });
    }
    return lines;
}

function resolveVerdictTeams(data: Record<string, unknown>): { teams: Map<string, ResolvedTeam>; decisiveMargin: unknown } {
    const verdict = objectValue(data.verdict);
    if (!verdict) throw verdictResolutionError("verdict key absent");
    if (!Array.isArray(verdict.teams)) throw verdictResolutionError("verdict.teams is not a list");
    const teams = new Map<string, ResolvedTeam>();
    for (const rawEntry of verdict.teams) {
        const entry = objectValue(rawEntry);
        const abbr = textOrNull(entry?.team);
        if (!entry || !abbr) throw verdictResolutionError("a verdict team row lacks its team abbreviation");
        const numeric: Partial<Record<(typeof VERDICT_TEAM_NUMERIC_KEYS)[number], number | null>> = {};
        for (const key of VERDICT_TEAM_NUMERIC_KEYS) {
            if (!(key in entry)) throw verdictResolutionError(`verdict team ${abbr} lacks ${key}`);
            const value = entry[key];
            if (value !== null && typeof value !== "number") throw verdictResolutionError(`verdict team ${abbr} ${key} is neither number nor null`);
            numeric[key] = typeof value === "number" ? value : null;
        }
        if (entry.matching_failed !== null && typeof entry.matching_failed !== "boolean") throw verdictResolutionError(`verdict team ${abbr} lacks matching_failed`);
        if (typeof entry.aggregates !== "boolean") throw verdictResolutionError(`verdict team ${abbr} lacks aggregates`);
        if (!("hard_cap_lines" in entry)) throw verdictResolutionError(`verdict team ${abbr} lacks hard_cap_lines`);
        const partialNumeric: Record<string, number | null> = {};
        for (const key of ["payroll_after_known", "payroll_after_upper_bound", "cap_room_after_upper_bound", "tax_room_after_upper_bound", "apron1_room_upper_bound", "apron2_room_upper_bound"]) {
            if (!(key in entry)) continue;
            const value = entry[key];
            if (value !== null && typeof value !== "number") throw verdictResolutionError(`verdict team ${abbr} ${key} is neither number nor null`);
            partialNumeric[key] = typeof value === "number" ? value : null;
        }
        teams.set(abbr, {
            payrollAfter: numeric.payroll_after ?? null,
            outgoingMatching: numeric.outgoing_matching ?? null,
            matchingMargin: numeric.matching_margin ?? null,
            matchingFailed: entry.matching_failed,
            aggregates: entry.aggregates,
            capRoomAfter: numeric.cap_room_after ?? null,
            taxRoomAfter: numeric.tax_room_after ?? null,
            apron1Room: numeric.apron1_room ?? null,
            apron2Room: numeric.apron2_room ?? null,
            hardCapLines: validateHardCapLines(entry.hard_cap_lines, abbr),
            partialNumeric
        });
    }
    if (!("decisive_margin" in verdict)) throw verdictResolutionError("verdict lacks decisive_margin");
    return { teams, decisiveMargin: verdict.decisive_margin };
}

function applyResolution(team: VerdictTeam, resolution: ResolvedTeam): void {
    if (resolution.payrollAfter !== null) team.payrollAfter = resolution.payrollAfter;
    if (resolution.outgoingMatching !== null) team.outgoingMatching = resolution.outgoingMatching;
    if (resolution.matchingMargin !== null) team.matchingMargin = resolution.matchingMargin;
    if (resolution.matchingFailed !== false) team.matchingFailed = resolution.matchingFailed;
    if (resolution.matchingMargin === null && resolution.matchingFailed === null) team.matchingMargin = null;
    if ("payroll_after_known" in resolution.partialNumeric) {
        team.payrollAfterKnown = resolution.partialNumeric.payroll_after_known;
        if (resolution.payrollAfter === null) team.payrollAfter = null;
    }
    if ("payroll_after_upper_bound" in resolution.partialNumeric) team.payrollAfterUpperBound = resolution.partialNumeric.payroll_after_upper_bound;
    if ("cap_room_after_upper_bound" in resolution.partialNumeric) {
        team.capRoomAfterUpperBound = resolution.partialNumeric.cap_room_after_upper_bound;
        if (resolution.capRoomAfter === null) team.capRoomAfter = null;
    }
    if ("tax_room_after_upper_bound" in resolution.partialNumeric) {
        team.taxRoomAfterUpperBound = resolution.partialNumeric.tax_room_after_upper_bound;
        if (resolution.taxRoomAfter === null) team.taxRoomAfter = null;
    }
    if ("apron1_room_upper_bound" in resolution.partialNumeric) {
        team.apron1RoomUpperBound = resolution.partialNumeric.apron1_room_upper_bound;
        if (resolution.apron1Room === null) team.apron1Room = null;
    }
    if ("apron2_room_upper_bound" in resolution.partialNumeric) {
        team.apron2RoomUpperBound = resolution.partialNumeric.apron2_room_upper_bound;
        if (resolution.apron2Room === null) team.apron2Room = null;
    }
    if (resolution.aggregates) team.aggregates = true;
    if (resolution.capRoomAfter !== null) team.capRoomAfter = resolution.capRoomAfter;
    if (resolution.taxRoomAfter !== null) team.taxRoomAfter = resolution.taxRoomAfter;
    if (resolution.apron1Room !== null) team.apron1Room = resolution.apron1Room;
    if (resolution.apron2Room !== null) team.apron2Room = resolution.apron2Room;
    if (resolution.hardCapLines.length) team.hardCapLines = resolution.hardCapLines;
}

function resolutionFor(team: VerdictTeam, resolved: Map<string, ResolvedTeam>): ResolvedTeam {
    const resolution = resolved.get(team.team);
    if (!resolution) throw verdictResolutionError(`no verdict team row for ${team.team}`);
    return resolution;
}

function teamFromTradeCheck(side: Record<string, unknown>, other: Record<string, unknown>): VerdictTeam {
    const team: VerdictTeam = {
        team: String(side.team ?? ""),
        playersOut: stringList(side.players),
        playersIn: stringList(other.players)
    };
    const playersOutDetail = resolvePlayerSalaryRows(side.outgoing_player_rows);
    if (playersOutDetail.length) team.playersOutDetail = playersOutDetail;
    const playersInDetail = resolvePlayerSalaryRows(side.incoming_player_rows ?? other.outgoing_player_rows);
    if (playersInDetail.length) team.playersInDetail = playersInDetail;
    const outgoing = numOrNull(side.outgoing) ?? numOrNull(side.out);
    const incoming = numOrNull(other.outgoing) ?? numOrNull(other.out);
    if (outgoing !== null) team.outgoing = outgoing;
    if (incoming !== null) team.incoming = incoming;
    const payroll = numOrNull(side.payroll);
    if (payroll !== null) team.payrollBefore = payroll;
    const allowedIn = numOrNull(side.allowed_incoming) ?? numOrNull(side.allowed_in);
    if (allowedIn !== null) team.allowedIncoming = allowedIn;
    const matchRule = textOrNull(side.match_rule);
    if (matchRule) team.matchRule = matchRule;
    const hardCap = textOrNull(side.hard_cap);
    if (hardCap) team.hardCap = hardCap;
    if (side.over_apron1 === true) team.overApron1 = true;
    if (side.over_apron2 === true) team.overApron2 = true;
    const tpe = resolveTpeCreation(side.tpe_creation);
    if (tpe) team.tpeCreation = tpe;
    return team;
}

function teamFromTradeLegality(row: Record<string, unknown>): VerdictTeam {
    const team: VerdictTeam = {
        team: String(row.team ?? ""),
        playersOut: stringList(row.players_out),
        playersIn: stringList(row.players_in)
    };
    const playersOutDetail = resolvePlayerSalaryRows(row.outgoing_player_rows);
    if (playersOutDetail.length) team.playersOutDetail = playersOutDetail;
    const playersInDetail = resolvePlayerSalaryRows(row.incoming_player_rows);
    if (playersInDetail.length) team.playersInDetail = playersInDetail;
    const outgoing = numOrNull(row.outgoing);
    if (outgoing !== null) team.outgoing = outgoing;
    const incoming = numOrNull(row.incoming);
    if (incoming !== null) team.incoming = incoming;
    const payrollBefore = numOrNull(row.payroll_before);
    if (payrollBefore !== null) team.payrollBefore = payrollBefore;
    const allowedIn = numOrNull(row.allowed_incoming);
    if (allowedIn !== null) team.allowedIncoming = allowedIn;
    const matchRule = textOrNull(row.match_rule);
    if (matchRule) team.matchRule = matchRule;
    const hardCap = textOrNull(row.hard_cap);
    if (hardCap) team.hardCap = hardCap;
    const tpe = resolveTpeCreation(row.tpe_creation);
    if (tpe) team.tpeCreation = tpe;
    const picksOut = resolvePicks(row.picks_out);
    if (picksOut.length) team.picksOut = picksOut;
    const picksIn = resolvePicks(row.picks_in);
    if (picksIn.length) team.picksIn = picksIn;
    return team;
}

function resolveChecks(value: unknown): { rule: string; note?: string }[] {
    if (!Array.isArray(value)) return [];
    const checks: { rule: string; note?: string }[] = [];
    for (const entry of value) {
        const check = objectValue(entry);
        if (!check) continue;
        const rule = textOrNull(check.rule);
        if (!rule) continue;
        const note = textOrNull(check.note);
        checks.push({ rule, ...(note ? { note } : {}) });
        if (checks.length >= 8) break;
    }
    return checks;
}

function resolveDecisiveMargin(value: unknown): Record<string, unknown> | undefined {
    if (value === null || value === undefined) return undefined;
    const margin = objectValue(value);
    if (!margin) throw verdictResolutionError("decisive_margin is neither null nor an object");
    const team = textOrNull(margin.team);
    const rule = textOrNull(margin.rule);
    const marginValue = numOrNull(margin.margin);
    if (!team || !rule || marginValue === null)
        throw verdictResolutionError("decisive_margin is malformed");
    const out: Record<string, unknown> = { team, rule, margin: marginValue };
    const incoming = numOrNull(margin.incoming);
    if (incoming !== null) out.incoming = incoming;
    const allowedIncoming = numOrNull(margin.allowed_incoming);
    if (allowedIncoming !== null) out.allowedIncoming = allowedIncoming;
    const payrollAfter = numOrNull(margin.payroll_after);
    if (payrollAfter !== null) out.payrollAfter = payrollAfter;
    const line = numOrNull(margin.line);
    if (line !== null) out.line = line;
    const causes = stringList(margin.causes);
    if (causes.length) out.causes = causes;
    return out;
}

export function resolveTradeVerdict(artifact: Record<string, unknown>, getSource: (ref: string) => SourceRecord | undefined): Record<string, unknown> {
    if (!Value.Check(tradeVerdictSchema, artifact))
        throw new Error("Invalid trade_verdict: provide exactly title and ref — the ref of this run's get_trade_check or get_trade_legality result. The host resolves the verdict; never write outcomes, salaries or issues yourself.");
    const record = getSource(artifact.ref as string);
    if (!record)
        throw new Error(`trade_verdict source ref '${artifact.ref}' is not part of this run — emit it only after a trade evaluation tool actually ran.`);
    if (!EVALUATION_TOOLS.has(record.tool))
        throw new Error(`trade_verdict ref must come from get_trade_check or get_trade_legality — '${record.tool}' is not a trade evaluation. The verdict must be the evaluator's, never a paraphrase of other data.`);
    const result = sourceResult(record);
    if (result.isError)
        throw new Error("trade_verdict source evaluation errored — there is no verdict to show.");
    const data = objectValue(result.structuredContent.result);
    if (!data)
        throw new Error("trade_verdict source has no structured result.");

    const capLines = resolveCapLines(data);
    let legal: boolean | null | undefined;
    let issues: string[] = [];
    let teams: VerdictTeam[] = [];
    let checksRaw: unknown;

    if (record.tool === "get_trade_check") {
        const rowsDict = objectValue(data.rows);
        let sideA: Record<string, unknown> | null = null;
        let sideB: Record<string, unknown> | null = null;
        if (rowsDict) {
            sideA = objectValue(rowsDict.team_a) ?? null;
            sideB = objectValue(rowsDict.team_b) ?? null;
            legal = rowsDict.legal === true ? true : rowsDict.legal === false ? false : rowsDict.legal === null ? null : undefined;
            issues = [...stringList(rowsDict.issues), ...stringList(rowsDict.possible_issues)];
            checksRaw = rowsDict.checks;
        } else if (Array.isArray(data.rows)) {
            const entries = data.rows.map(row => objectValue(row)).filter((entry): entry is Record<string, unknown> => entry !== null);
            sideA = entries.find(entry => entry.side === "team_a") ?? null;
            sideB = entries.find(entry => entry.side === "team_b") ?? null;
            if (!sideA && !sideB && entries.length >= 2) {
                sideA = entries[0] ?? null;
                sideB = entries[1] ?? null;
            }
            legal = data.legal === true ? true : data.legal === false ? false : data.legal === null ? null : undefined;
            if (legal === undefined && sideA)
                legal = sideA.legal === true ? true : sideA.legal === false ? false : sideA.legal === null ? null : undefined;
            issues = [...stringList(data.issues), ...stringList(data.possible_issues)];
            if (!issues.length && sideA) issues = [...stringList(sideA.issues), ...stringList(sideA.possible_issues)];
            checksRaw = data.checks;
        }
        if (!sideA || !sideB || legal === undefined)
            throw new Error("trade_verdict source is missing the verdict structure — rerun the evaluation instead of substituting.");
        teams = [teamFromTradeCheck(sideA, sideB), teamFromTradeCheck(sideB, sideA)];
    } else {
        legal = data.legal === true ? true : data.legal === false ? false : data.legal === null ? null : undefined;
        const rowsList = Array.isArray(data.rows) ? data.rows : [];
        if (legal === undefined || rowsList.length === 0)
            throw new Error("trade_verdict source is missing the verdict structure — rerun the evaluation instead of substituting.");
        issues = [...stringList(data.issues), ...stringList(data.possible_issues)];
        teams = rowsList.map(row => {
            const entry = objectValue(row);
            if (!entry) throw new Error("trade_verdict source has a malformed team row.");
            return teamFromTradeLegality(entry);
        });
        checksRaw = data.checks;
    }

    if (teams.some(team => !team.team))
        throw new Error("trade_verdict source has a team row without a team abbreviation.");

    const resolved = resolveVerdictTeams(data);
    for (const team of teams) applyResolution(team, resolutionFor(team, resolved.teams));

    const [teamA, teamB] = teams;
    const constructionArgs = record.tool === "get_trade_check" && teamA && teamB ? {
        ...record.args,
        team_a: teamA.team, team_b: teamB.team,
        players_a: stringList(teamA.playersOut).length ? teamA.playersOut : record.args?.players_a,
        players_b: stringList(teamB.playersOut).length ? teamB.playersOut : record.args?.players_b,
    } : record.args;
    const construction = tradeConstructionFromArgs(constructionArgs, constructionSeasonEcho(data));
    const margin = resolveDecisiveMargin(resolved.decisiveMargin);

    return {
        kind: "trade_verdict",
        title: artifact.title,
        legal,
        ...(issues.length ? { issues } : {}),
        teams,
        ...(capLines ? { capLines } : {}),
        ...(margin ? { decisiveMargin: margin } : {}),
        checks: resolveChecks(checksRaw),
        evaluationTool: record.tool,
        sourceRef: artifact.ref,
        provenance: resolveProvenance(record, data),
        ...(construction ? { construction } : {})
    };
}
