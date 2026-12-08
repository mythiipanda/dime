import { objectValue } from "./python-tools.js";
import type { AnswerSubmission } from "./submit-tool.js";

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
    if (!data || data.ok !== true)
        return undefined;
    const rows = Array.isArray(data.rows) ? data.rows : [];
    const row = objectValue(rows[0]);
    if (!row)
        return undefined;
    const payroll = finiteNumber(row.payroll);
    if (payroll === null || payroll <= 0)
        return undefined;
    if (partialPayrollSignals(row))
        return undefined;
    const meta = objectValue(data.meta) ?? {};
    const season = typeof meta.season === "string" && meta.season.trim() ? meta.season : "";
    if (!season)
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
        footnote: "Salary-ledger basis; apron room derived as line minus payroll.",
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
        host_notes: ["submission composed by the deterministic cap-sheet fast path from the validated get_cap_ledger payload"],
    };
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
