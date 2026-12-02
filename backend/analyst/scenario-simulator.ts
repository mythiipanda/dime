import type { DirectData } from "./direct-data.js";

type Move = Record<string, unknown>;
type Unit = {
    index: number;
    kind: string;
    label: string;
    group: string | null;
    moveIndices: number[];
    moves: Move[];
};
type ValidationEntry = {
    move: Move;
    sourceIndex: number | null;
    boundary: boolean;
};

const mechanismAliases: Record<string, string> = {
    mle: "ntmle",
    midlevel: "ntmle",
    mid_level: "ntmle",
    non_taxpayer_mle: "ntmle",
    taxpayer_mle: "tmle",
    room: "room_exception",
    bi_annual: "bae",
    biannual: "bae",
};
const transactionBoundaryKind = "transaction_boundary";
const transactionBoundaryError = `unknown move kind '${transactionBoundaryKind}'`;

function moveKind(move: Move): string {
    return String(move.kind ?? "").trim();
}

function movePlayer(move: Move): string {
    return String(move.player ?? move.label ?? "").trim();
}

function unitKind(unitMoves: Move[]): string {
    const kinds = new Set(unitMoves.map(moveKind));
    if ([...kinds].every(kind => kind === "trade_in" || kind === "trade_out")) return "trade";
    if (kinds.has("extend")) return "extension";
    if (kinds.has("signing")) return "signing";
    if (kinds.has("waive")) return "waive";
    return [...kinds][0] || "move";
}

function unitLabel(kind: string, unitMoves: Move[]): string {
    if (kind === "trade") {
        const outgoing = unitMoves.filter(move => moveKind(move) === "trade_out").map(movePlayer).filter(Boolean);
        const incoming = unitMoves.filter(move => moveKind(move) === "trade_in").map(movePlayer).filter(Boolean);
        return `trade ${outgoing.join(", ") || "players"} for ${incoming.join(", ") || "players"}`;
    }
    if (kind === "signing") return `sign ${movePlayer(unitMoves[0]) || "free agent"}`;
    if (kind === "extension") return `extend ${movePlayer(unitMoves[0]) || "player"}`;
    if (kind === "waive") return `waive ${movePlayer(unitMoves[0]) || "player"}`;
    return `${kind} ${movePlayer(unitMoves[0]) || "move"}`;
}

function unitize(moves: Move[]): Unit[] {
    const units: Unit[] = [];
    moves.forEach((move, moveIndex) => {
        const group = typeof move.group === "string" && move.group ? move.group : null;
        const previous = units[units.length - 1];
        if (group && previous?.group === group) {
            previous.moveIndices.push(moveIndex);
            previous.moves.push(move);
            previous.kind = unitKind(previous.moves);
            previous.label = unitLabel(previous.kind, previous.moves);
            return;
        }
        const initial = [move];
        const kind = unitKind(initial);
        units.push({
            index: units.length,
            kind,
            label: unitLabel(kind, initial),
            group,
            moveIndices: [moveIndex],
            moves: [move],
        });
    });
    return units;
}

function canonicalException(value: unknown): string {
    const normalized = String(value ?? "").trim().toLowerCase().replace(/[-\s]/g, "_");
    return mechanismAliases[normalized] ?? normalized;
}

function validationMove(move: Move): Move {
    const next = { ...move };
    delete next.group;
    if (moveKind(move) !== "signing") return next;
    const exception = canonicalException(next.exception);
    delete next.exception;
    if (!next.mechanism && exception)
        next.mechanism = exception;
    return next;
}

function tradeKind(kind: string): boolean {
    return kind === "trade_in" || kind === "trade_out";
}

function validationEntries(units: Unit[], throughIndex: number): ValidationEntry[] {
    const entries: ValidationEntry[] = [];
    let previousKind = "";
    for (const unit of units.slice(0, throughIndex + 1)) {
        const validatable = unit.moves
            .map((move, offset) => ({ move, sourceIndex: unit.moveIndices[offset] ?? 0 }))
            .filter(entry => moveKind(entry.move) !== "extend");
        if (!validatable.length) continue;
        if (tradeKind(previousKind) && tradeKind(moveKind(validatable[0].move)))
            entries.push({ move: { kind: transactionBoundaryKind }, sourceIndex: null, boundary: true });
        for (const entry of validatable)
            entries.push({ move: validationMove(entry.move), sourceIndex: entry.sourceIndex, boundary: false });
        previousKind = moveKind(validatable[validatable.length - 1].move);
    }
    return entries;
}

function numericIndex(value: unknown): number | null {
    const parsed = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
    return Number.isInteger(parsed) && parsed >= 0 ? parsed : null;
}

function sourceIndexFor(value: unknown, entries: ValidationEntry[]): number | null {
    const validationIndex = numericIndex(value);
    if (validationIndex === null) return null;
    const entry = entries[validationIndex];
    return entry && !entry.boundary ? entry.sourceIndex : null;
}

function boundaryIndexes(entries: ValidationEntry[]): Set<number> {
    return new Set(entries.map((entry, index) => entry.boundary ? index : -1).filter(index => index >= 0));
}

function remapErrors(errors: unknown, entries: ValidationEntry[]): unknown {
    if (!Array.isArray(errors)) return errors;
    const boundaries = boundaryIndexes(entries);
    return errors.flatMap(error => {
        if (!error || typeof error !== "object" || Array.isArray(error)) return [error];
        const row = error as Record<string, unknown>;
        const validationIndex = numericIndex(row.move);
        if (validationIndex !== null && boundaries.has(validationIndex) && row.error === transactionBoundaryError) return [];
        const mapped = validationIndex === null ? null : sourceIndexFor(validationIndex, entries);
        return [{ ...row, move: String(mapped ?? row.move) }];
    });
}

function remapIndices(value: unknown, entries: ValidationEntry[]): unknown {
    if (!Array.isArray(value)) return value;
    const remapped = value.map(item => sourceIndexFor(item, entries)).filter((item): item is number => item !== null);
    return [...new Set(remapped)].sort((a, b) => a - b);
}

function remapObjectArray(value: unknown, key: string, entries: ValidationEntry[]): unknown {
    if (!Array.isArray(value)) return value;
    return value.map(row => {
        if (!row || typeof row !== "object" || Array.isArray(row)) return row;
        const object = row as Record<string, unknown>;
        const mapped = sourceIndexFor(object[key], entries);
        return mapped === null ? row : { ...object, [key]: mapped };
    });
}

function remapValidationResult(result: Record<string, unknown>, entries: ValidationEntry[]): Record<string, unknown> {
    const next: Record<string, unknown> = { ...result };
    if ("errors" in next) next.errors = remapErrors(next.errors, entries);
    if ("illegal_move_indices" in next) next.illegal_move_indices = remapIndices(next.illegal_move_indices, entries);
    if ("unvalidated_move_indices" in next) next.unvalidated_move_indices = remapIndices(next.unvalidated_move_indices, entries);
    for (const key of ["hard_cap_triggers", "would_be_hard_cap_triggers", "signing_validations"])
        if (key in next) next[key] = remapObjectArray(next[key], "move_index", entries);
    if (next.matching && typeof next.matching === "object" && !Array.isArray(next.matching)) {
        const matching = next.matching as Record<string, unknown>;
        const mapped = sourceIndexFor(matching.evaluation_move_index, entries);
        if (mapped !== null) next.matching = { ...matching, evaluation_move_index: mapped };
    }
    return next;
}

async function product(data: DirectData, name: "product_cap_projection" | "product_cap_scenario_eval" | "product_trade_legs", args: Record<string, unknown>): Promise<Record<string, unknown>> {
    try {
        return await data.call(name, args as never);
    }
    catch (error) {
        return { ok: false, error: error instanceof Error ? error.message.slice(0, 240) : "domain operation unavailable" };
    }
}

function tradeConstruction(team: string, unit: Unit, groups: unknown): { legs?: Record<string, unknown>[]; reason?: string } {
    if (unit.kind !== "trade") return {};
    const meta = groups && typeof groups === "object" && unit.group
        ? (groups as Record<string, Record<string, unknown>>)[unit.group]
        : undefined;
    const partner = String(meta?.partner ?? "").trim().toUpperCase();
    if (!/^[A-Z]{3}$/.test(partner))
        return { reason: "full two-team legality needs the partner team's three-letter abbreviation" };
    const outgoing = unit.moves.filter(move => moveKind(move) === "trade_out").map(movePlayer).filter(Boolean);
    const incoming = unit.moves.filter(move => moveKind(move) === "trade_in").map(movePlayer).filter(Boolean);
    if (!outgoing.length || !incoming.length)
        return { reason: "full trade legality needs at least one incoming and one outgoing player" };
    return {
        legs: [
            { from: team, to: partner, players: outgoing },
            { from: partner, to: team, players: incoming },
        ],
    };
}

function tradeLegalityWithScope(result: Record<string, unknown> | null): Record<string, unknown> | null {
    if (!result) return result;
    return { ...result, evaluation_scope: "league_baseline_at_evaluation_date" };
}

export async function simulateScenario(data: DirectData, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const team = String(input.team ?? "").trim().toUpperCase();
    const season = String(input.season ?? "").trim() || "2026-27";
    const evaluationDate = typeof input.evaluation_date === "string" ? input.evaluation_date : "";
    const moves = Array.isArray(input.moves) ? input.moves.filter((move): move is Move => !!move && typeof move === "object" && !Array.isArray(move)) : [];
    const units = unitize(moves);
    if (!team || !season || !units.length)
        return { ok: false, error: "team, season, and at least one move are required" };
    if (units.length > 3)
        return { ok: false, error: "at most three sequential transactions are supported; grouped trade legs count as one transaction" };
    const basePayload = { ...input, team, season };
    const baseline = await product(data, "product_cap_projection", { payload: { ...basePayload, moves: [], horizon: 3 } });
    const steps: Record<string, unknown>[] = [];
    const prefixes: Move[] = [];
    for (const unit of units) {
        prefixes.push(...unit.moves);
        const entries = validationEntries(units, unit.index);
        const construction = tradeConstruction(team, unit, input.groups);
        const validationPromise = entries.length
            ? product(data, "product_cap_scenario_eval", { payload: { ...basePayload, evaluation_date: evaluationDate, moves: entries.map(entry => entry.move) } })
                .then(result => remapValidationResult(result, entries))
            : Promise.resolve<Record<string, unknown> | null>(null);
        const projectionPromise = product(data, "product_cap_projection", { payload: { ...basePayload, moves: prefixes, horizon: 3 } });
        const tradePromise = construction.legs
            ? product(data, "product_trade_legs", {
                legs: JSON.stringify(construction.legs),
                season,
                evaluation_date: evaluationDate,
                tpes: Array.isArray(input.tpes) ? JSON.stringify(input.tpes) : "",
            })
            : Promise.resolve<Record<string, unknown> | null>(construction.reason ? { ok: false, error: construction.reason, reason: "incomplete_trade_input" } : null);
        const [validation, projection, tradeLegality] = await Promise.all([validationPromise, projectionPromise, tradePromise]);
        const notes: string[] = [];
        if (unit.moves.some(move => moveKind(move) === "extend"))
            notes.push("current-season validation excludes extension years because extensions begin after the existing contract; multi-year projection evaluates them");
        steps.push({
            index: unit.index,
            kind: unit.kind,
            label: unit.label,
            group: unit.group,
            move_indices: unit.moveIndices,
            validation,
            projection,
            trade_legality: tradeLegalityWithScope(tradeLegality),
            notes,
        });
    }
    return {
        ok: true,
        team,
        season,
        baseline_projection: baseline,
        steps,
        disclosures: [
            "each step re-evaluates the complete ordered prefix through Dime's existing cap-scenario and multi-year projection tools; no client-side CBA arithmetic is used",
            "trade legs marked as one transaction are additionally evaluated through the existing multi-team trade-legality tool when a partner and both sides are declared",
            "two-team trade legality evaluates each trade against the league baseline at the evaluation date, not the scenario state left by earlier moves; ordered-prefix cap validation and projections do carry prior moves",
            evaluationDate ? `trade and signing timing evaluate as of ${evaluationDate}` : "trade and signing timing default to the league's current evaluation date",
            "extension moves begin after the committed contract year, so current-season signing validation excludes them while the multi-year projection carries them forward",
        ],
    };
}
