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

function hardCapAprons(value: unknown): string[] {
    const text = textOrNull(value);
    if (!text) return [];
    return text.split("+").map(apron => apron.trim()).filter(apron => apron === "first apron" || apron === "second apron");
}

function declaredHardCapCauses(row: Record<string, unknown>): Map<string, string[]> {
    const raw = objectValue(row.hard_cap_causes);
    const out = new Map<string, string[]>();
    if (!raw) return out;
    for (const [apron, value] of Object.entries(raw)) {
        const causes = stringList(value).filter(cause => cause.length > 0);
        if (causes.length) out.set(apron, causes);
    }
    return out;
}

function inferredHardCapCauses(row: Record<string, unknown>, apron: string, team: VerdictTeam): string[] {
    const causes: string[] = [];
    if (apron === "first apron" && row.expanded_required === true) causes.push("expanded salary matching");
    if (apron === "second apron" && (row.aggregates === true || team.aggregates === true)) causes.push("aggregation");
    const cashOut = numOrNull(row.cash_out);
    if (apron === "second apron" && cashOut !== null && cashOut > 0) causes.push("sending cash");
    return causes;
}

function finishVerdictTeam(team: VerdictTeam, row: Record<string, unknown>, capLines: CapLines | undefined): VerdictTeam {
    const outgoingMatching = numOrNull(row.outgoing_matching) ?? numOrNull(row.outgoing) ?? numOrNull(row.out);
    if (outgoingMatching !== null) team.outgoingMatching = outgoingMatching;
    const incoming = numOrNull(team.incoming);
    const allowedIncoming = numOrNull(team.allowedIncoming);
    if (incoming !== null && allowedIncoming !== null) team.matchingMargin = allowedIncoming - incoming;
    const payrollAfter = numOrNull(team.payrollAfter);
    if (!capLines || payrollAfter === null) return team;
    team.capRoomAfter = numOrNull(row.cap_room_after) ?? capLines.cap - payrollAfter;
    team.taxRoomAfter = numOrNull(row.tax_room_after) ?? capLines.tax - payrollAfter;
    team.apron1Room = numOrNull(row.room_apron1) ?? capLines.apron1 - payrollAfter;
    team.apron2Room = numOrNull(row.room_apron2) ?? capLines.apron2 - payrollAfter;
    const violations = new Set(stringList(row.hard_cap_violations));
    const declaredCauses = declaredHardCapCauses(row);
    const lines: Record<string, unknown>[] = [];
    for (const apron of hardCapAprons(row.hard_cap ?? team.hardCap)) {
        const amount = apron === "first apron" ? capLines.apron1 : capLines.apron2;
        const room = amount - payrollAfter;
        const causes = declaredCauses.get(apron) ?? inferredHardCapCauses(row, apron, team);
        lines.push({
            apron, amount, room,
            violated: violations.size > 0 ? violations.has(apron) : room < 0,
            ...(causes.length ? { causes } : {})
        });
    }
    if (lines.length) team.hardCapLines = lines;
    return team;
}

function decisiveMargin(teams: VerdictTeam[], legal: boolean): Record<string, unknown> | undefined {
    const candidates: Record<string, unknown>[] = [];
    for (const team of teams) {
        const incoming = numOrNull(team.incoming);
        const allowedIncoming = numOrNull(team.allowedIncoming);
        if (incoming !== null && allowedIncoming !== null) {
            const margin = allowedIncoming - incoming;
            if (margin >= 0 || team.matchingFailed === true) {
                candidates.push({
                    team: team.team,
                    rule: "salary matching",
                    incoming,
                    allowedIncoming,
                    margin
                });
            }
        }
        const lines = Array.isArray(team.hardCapLines) ? team.hardCapLines : [];
        for (const rawLine of lines) {
            const line = objectValue(rawLine);
            const amount = numOrNull(line?.amount);
            const room = numOrNull(line?.room);
            const payrollAfter = numOrNull(team.payrollAfter);
            const apron = textOrNull(line?.apron);
            if (!line || amount === null || room === null || payrollAfter === null || !apron) continue;
            const causes = stringList(line.causes);
            if (!causes.length && line.violated !== true && team.hardCap !== apron) continue;
            candidates.push({
                team: team.team,
                rule: `${apron} hard cap`,
                payrollAfter,
                line: amount,
                margin: room,
                ...(causes.length ? { causes } : {})
            });
        }
    }
    if (!candidates.length) return undefined;
    const negative = candidates.filter(candidate => (numOrNull(candidate.margin) ?? 0) < 0);
    if (!negative.length && !legal) return undefined;
    const pool = negative.length ? negative : candidates;
    const ranked = pool.map(candidate => ({
        candidate,
        distance: Math.abs(numOrNull(candidate.margin) ?? Infinity)
    }));
    return ranked.reduce((best, entry) =>
        entry.distance < best.distance ? entry : best
    ).candidate;
}

function teamFromTradeCheck(side: Record<string, unknown>, other: Record<string, unknown>, capLines: CapLines | undefined): VerdictTeam {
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
    if (payroll !== null) {
        team.payrollBefore = payroll;
        const payrollAfter = numOrNull(side.payroll_after);
        if (payrollAfter !== null) team.payrollAfter = payrollAfter;
        else if (outgoing !== null && incoming !== null) team.payrollAfter = payroll - outgoing + incoming;
    }
    const allowedIn = numOrNull(side.allowed_incoming) ?? numOrNull(side.allowed_in);
    if (allowedIn !== null) {
        team.allowedIncoming = allowedIn;
        if (incoming !== null && incoming > allowedIn) team.matchingFailed = true;
    }
    const matchRule = textOrNull(side.match_rule);
    if (matchRule) team.matchRule = matchRule;
    const hardCap = textOrNull(side.hard_cap);
    if (hardCap) team.hardCap = hardCap;
    if (side.over_apron1 === true) team.overApron1 = true;
    if (side.over_apron2 === true) team.overApron2 = true;
    if ((team.playersOut as string[]).length > 1) team.aggregates = true;
    const tpe = resolveTpeCreation(side.tpe_creation);
    if (tpe) team.tpeCreation = tpe;
    return finishVerdictTeam(team, side, capLines);
}

function teamFromTradeLegality(row: Record<string, unknown>, capLines: CapLines | undefined): VerdictTeam {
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
    const payrollAfter = numOrNull(row.payroll_after);
    if (payrollAfter !== null) team.payrollAfter = payrollAfter;
    const allowedIn = numOrNull(row.allowed_incoming);
    if (allowedIn !== null) team.allowedIncoming = allowedIn;
    const matchRule = textOrNull(row.match_rule);
    if (matchRule) team.matchRule = matchRule;
    const hardCap = textOrNull(row.hard_cap);
    if (hardCap) team.hardCap = hardCap;
    if (row.matching_ok === false) team.matchingFailed = true;
    if (row.aggregates === true) team.aggregates = true;
    const tpe = resolveTpeCreation(row.tpe_creation);
    if (tpe) team.tpeCreation = tpe;
    const picksOut = resolvePicks(row.picks_out);
    if (picksOut.length) team.picksOut = picksOut;
    const picksIn = resolvePicks(row.picks_in);
    if (picksIn.length) team.picksIn = picksIn;
    return finishVerdictTeam(team, row, capLines);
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
    let legal: boolean | undefined;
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
            legal = rowsDict.legal === true ? true : rowsDict.legal === false ? false : undefined;
            issues = stringList(rowsDict.issues);
            checksRaw = rowsDict.checks;
        } else if (Array.isArray(data.rows)) {
            const entries = data.rows.map(row => objectValue(row)).filter((entry): entry is Record<string, unknown> => entry !== null);
            sideA = entries.find(entry => entry.side === "team_a") ?? null;
            sideB = entries.find(entry => entry.side === "team_b") ?? null;
            if (!sideA && !sideB && entries.length >= 2) {
                sideA = entries[0];
                sideB = entries[1];
            }
            legal = data.legal === true ? true : data.legal === false ? false : undefined;
            if (legal === undefined && sideA)
                legal = sideA.legal === true ? true : sideA.legal === false ? false : undefined;
            issues = stringList(data.issues);
            if (!issues.length && sideA) issues = stringList(sideA.issues);
            checksRaw = data.checks;
        }
        if (!sideA || !sideB || legal === undefined)
            throw new Error("trade_verdict source is missing the verdict structure — rerun the evaluation instead of substituting.");
        teams = [teamFromTradeCheck(sideA, sideB, capLines), teamFromTradeCheck(sideB, sideA, capLines)];
    } else {
        legal = data.legal === true ? true : data.legal === false ? false : undefined;
        const rowsList = Array.isArray(data.rows) ? data.rows : [];
        if (legal === undefined || rowsList.length === 0)
            throw new Error("trade_verdict source is missing the verdict structure — rerun the evaluation instead of substituting.");
        issues = stringList(data.issues);
        teams = rowsList.map(row => {
            const entry = objectValue(row);
            if (!entry) throw new Error("trade_verdict source has a malformed team row.");
            return teamFromTradeLegality(entry, capLines);
        });
        checksRaw = data.checks;
    }

    if (teams.some(team => !team.team))
        throw new Error("trade_verdict source has a team row without a team abbreviation.");

    const construction = tradeConstructionFromArgs(record.args, constructionSeasonEcho(data));
    const margin = decisiveMargin(teams, legal === true);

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
