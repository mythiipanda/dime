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
    if (moveKind(move) !== "signing") {
        const next = { ...move };
        delete next.group;
        return next;
    }
    const next = { ...move };
    delete next.group;
    const exception = canonicalException(next.exception);
    delete next.exception;
    if (!next.mechanism && exception)
        next.mechanism = exception;
    return next;
}

function validationPrefix(moves: Move[]): Move[] {
    return moves.filter(move => moveKind(move) !== "extend").map(validationMove);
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

export async function simulateScenario(data: DirectData, input: Record<string, unknown>): Promise<Record<string, unknown>> {
    const team = String(input.team ?? "").trim().toUpperCase();
    const season = String(input.season ?? "").trim() || "2026-27";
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
        const validationMoves = validationPrefix(prefixes);
        const construction = tradeConstruction(team, unit, input.groups);
        const validationPromise = validationMoves.length
            ? product(data, "product_cap_scenario_eval", { payload: { ...basePayload, moves: validationMoves } })
            : Promise.resolve<Record<string, unknown> | null>(null);
        const projectionPromise = product(data, "product_cap_projection", { payload: { ...basePayload, moves: prefixes, horizon: 3 } });
        const tradePromise = construction.legs
            ? product(data, "product_trade_legs", {
                legs: JSON.stringify(construction.legs),
                season,
                evaluation_date: "",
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
            trade_legality: tradeLegality,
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
            "extension moves begin after the committed contract year, so current-season signing validation excludes them while the multi-year projection carries them forward",
        ],
    };
}
