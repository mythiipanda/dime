import test from "node:test";
import assert from "node:assert/strict";
import { resolveMetrics, resolveFields, resolveSourceRow, resolveProvenance } from "../dist/player-card.js";

function rng(seed) {
    let s = seed >>> 0;
    return () => {
        s = (s * 1664525 + 1013904223) >>> 0;
        return s / 0xffffffff;
    };
}

function pick(rand, arr) {
    return arr[Math.floor(rand() * arr.length)];
}

function makeRecord(ref, result, isError = false, args = {}) {
    return {
        ref,
        tool: "sql_exec",
        args,
        response: {
            content: [{ type: "text", text: JSON.stringify(result) }],
            structuredContent: result,
            isError,
        },
    };
}

test("prop: finite numbers and null pass resolveMetrics with exact values; everything else throws", () => {
    for (let seed = 1; seed <= 80; seed++) {
        const rand = rng(seed);
        const cols = ["a", "b", "c"];
        const row = {};
        for (const c of cols) {
            const r = rand();
            row[c] = r < 0.4 ? Math.round(rand() * 2000) / 100 : r < 0.6 ? null : r < 0.7 ? NaN : r < 0.8 ? Infinity : r < 0.9 ? "12.5" : undefined;
        }
        if (rand() < 0.3)
            delete row[cols[Math.floor(rand() * 3)]];
        const selectors = cols.map(c => ({ column: c, label: c.toUpperCase() }));
        const bad = cols.some(c => {
            if (!Object.hasOwn(row, c))
                return true;
            const v = row[c];
            return v !== null && (typeof v !== "number" || !Number.isFinite(v));
        });
        if (bad) {
            assert.throws(() => resolveMetrics(row, {}, selectors, "player_card"), /player_card/, `seed ${seed} should throw`);
        } else {
            const out = resolveMetrics(row, {}, selectors, "player_card");
            assert.equal(out.length, 3);
            out.forEach((m, i) => {
                assert.equal(m.value, row[cols[i]], `seed ${seed} value preserved exactly`);
                assert.equal(m.label, cols[i].toUpperCase());
            });
        }
    }
});

test("prop: declared_column_semantics unit beats flat units map; absent units attach nothing", () => {
    for (let seed = 101; seed <= 140; seed++) {
        const rand = rng(seed);
        const semantic = pick(rand, ["per36", "percent", "usd"]);
        const flat = pick(rand, ["per100", "ratio", "points"]);
        const data = {
            declared_column_semantics: { x: { unit: semantic } },
            units: { x: flat, y: flat },
        };
        const row = { x: 1.5, y: 2.5 };
        const out = resolveMetrics(row, data, [{ column: "x", label: "X" }, { column: "y", label: "Y" }], "player_card");
        assert.equal(out[0].unit, semantic, `seed ${seed} semantics win`);
        assert.equal(out[1].unit, flat, `seed ${seed} flat fallback`);
        const bare = resolveMetrics(row, {}, [{ column: "x", label: "X" }], "player_card");
        assert.equal(bare[0].unit, undefined);
    }
});

test("prop: resolveFields passes strings and null verbatim, rejects everything else", () => {
    for (let seed = 201; seed <= 260; seed++) {
        const rand = rng(seed);
        const row = {};
        const cols = ["f1", "f2"];
        for (const c of cols) {
            const r = rand();
            row[c] = r < 0.4 ? "text" + Math.floor(rand() * 100) : r < 0.6 ? null : r < 0.75 ? 42 : r < 0.9 ? ["x"] : undefined;
        }
        if (rand() < 0.3)
            delete row.f1;
        const selectors = cols.map(c => ({ column: c, label: c }));
        const bad = cols.some(c => !Object.hasOwn(row, c) || (row[c] !== null && typeof row[c] !== "string"));
        if (bad) {
            assert.throws(() => resolveFields(row, selectors, "player_card section"), undefined, `seed ${seed}`);
        } else {
            const out = resolveFields(row, selectors, "player_card section");
            out.forEach((f, i) => assert.equal(f.value, row[cols[i]]));
        }
    }
});

test("prop: resolveSourceRow out-of-range rows always throw, in-range rows return the exact row object", () => {
    for (let seed = 301; seed <= 340; seed++) {
        const rand = rng(seed);
        const nRows = 1 + Math.floor(rand() * 6);
        const rows = Array.from({ length: nRows }, (_, i) => ({ idx: i, val: Math.round(rand() * 100) }));
        const rec = makeRecord("r1", { rows });
        const getSource = ref => ref === "r1" ? rec : undefined;
        const rowIndex = Math.floor(rand() * (nRows + 3));
        if (rowIndex < nRows) {
            const out = resolveSourceRow("r1", rowIndex, getSource, "player_card");
            assert.equal(out.row.idx, rowIndex);
        } else {
            assert.throws(() => resolveSourceRow("r1", rowIndex, getSource, "player_card"), /player_card/, `seed ${seed} oob`);
        }
        assert.throws(() => resolveSourceRow("missing", 0, getSource, "player_card"), /Unknown player_card source ref/);
    }
});

function randomMeta(rand, depth = 0) {
    if (depth > 2)
        return null;
    const r = rand();
    if (r < 0.2)
        return null;
    const meta = {};
    const keys = ["source", "warehouse_id", "cached", "lineage_kind", "fetched_at", "dataset", "season", "as_of", "live_sources", "live_fallback", "sql", "meta"];
    const n = Math.floor(rand() * 5);
    for (let i = 0; i < n; i++) {
        const k = pick(rand, keys);
        const v = rand();
        if (v < 0.25)
            meta[k] = pick(rand, ["warehouse", "nba_api", "bbref+espn", "live", "warehouse:nba_api", "2025-11-30", "mixed"]);
        else if (v < 0.5)
            meta[k] = rand() < 0.5;
        else if (v < 0.7)
            meta[k] = Math.round(rand() * 1000);
        else if (v < 0.85)
            meta[k] = [pick(rand, ["nba_api", "https://x", "espn"])];
        else
            meta[k] = randomMeta(rand, depth + 1);
    }
    return meta;
}

test("prop: resolveProvenance never throws on arbitrary meta and always yields a valid origin", () => {
    for (let seed = 401; seed <= 500; seed++) {
        const rand = rng(seed);
        const meta = randomMeta(rand);
        const rec = makeRecord("r", { rows: [], meta });
        let out;
        try {
            out = resolveProvenance(rec, { meta });
        } catch (e) {
            assert.fail(`seed ${seed} threw on meta ${JSON.stringify(meta)}: ${e.message}`);
        }
        assert.ok(["live", "warehouse", "undeclared"].includes(out.origin), `seed ${seed} valid origin`);
        assert.ok(Array.isArray(out.live_sources));
        if (out.origin !== "live")
            assert.equal(out.live_sources.length, 0, `seed ${seed} live_sources empty unless live`);
        const dupes = out.live_sources.length - new Set(out.live_sources).size;
        assert.equal(dupes, 0, `seed ${seed} no duplicate live_sources`);
    }
});

test("prop: lineage live always wins over warehouse markers", () => {
    for (let seed = 501; seed <= 540; seed++) {
        const rand = rng(seed);
        const meta = {
            lineage_kind: "live",
            warehouse_id: "wh123",
            cached: true,
            dataset: "warehouse",
            source: "warehouse",
            fetched_at: "2025-11-30",
        };
        const rec = makeRecord("r", { rows: [], meta });
        const out = resolveProvenance(rec, { meta });
        assert.equal(out.origin, "live", `seed ${seed}`);
    }
});

test("prop: provenance resolution is deterministic", () => {
    for (let seed = 601; seed <= 640; seed++) {
        const rand = rng(seed);
        const meta = randomMeta(rand);
        const rec = makeRecord("r", { rows: [], meta });
        const a = resolveProvenance(rec, { meta });
        const b = resolveProvenance(rec, { meta });
        assert.deepEqual(a, b, `seed ${seed}`);
    }
});

test("certified uniform season fills provenance only when meta.season is absent", () => {
    const uniform = {
        season_label: "2025-26",
        basis: "enforced_sql_filter",
        table: "silver_hist_player_seasons",
        column: "season",
        encoding: "end_year_numeric",
        operator: "eq"
    };
    const meta = { scope: { uniform_season: uniform } };
    const rec = makeRecord("r", { rows: [], meta });
    assert.equal(resolveProvenance(rec, { meta }).season, "2025-26");
    assert.equal(resolveProvenance(rec, { meta: { ...meta, season: "2024-25" } }).season, "2024-25");
    const malformed = { ...uniform, basis: "model_intent" };
    assert.equal(resolveProvenance(rec, { meta: { scope: { uniform_season: malformed } } }).season, undefined);
    const unknownEncoding = { ...uniform, encoding: "unknown" };
    assert.equal(resolveProvenance(rec, { meta: { scope: { uniform_season: unknownEncoding } } }).season, undefined);
});
