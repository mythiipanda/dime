import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { renderRoutingDetail, renderRuntimeSource, renderWarehouseGuide } from "../routing-catalog-lib.mjs";

const testDir = dirname(fileURLToPath(import.meta.url));
const analystDir = resolve(testDir, "..");
const backendDir = resolve(analystDir, "..");
const catalog = JSON.parse(readFileSync(resolve(analystDir, "routing-catalog.json"), "utf8"));
const runtimeSource = readFileSync(resolve(analystDir, "runtime.ts"), "utf8");
const detailSource = readFileSync(resolve(analystDir, "skills", "tool-routing-detail", "SKILL.md"), "utf8");
const warehouseSource = readFileSync(resolve(analystDir, "skills", "warehouse-guide", "SKILL.md"), "utf8");

function canonicalRoutingBullet() {
    const line = runtimeSource.split("\n").find(item => item.trimStart().startsWith('"- Invocation forms:'));
    assert.ok(line, "canonical routing bullet must exist");
    const literal = line.trim();
    let escaped = false;
    for (let index = 1; index < literal.length; index += 1) {
        const char = literal[index];
        if (escaped) {
            escaped = false;
        } else if (char === "\\") {
            escaped = true;
        } else if (char === '"') {
            return JSON.parse(literal.slice(0, index + 1));
        }
    }
    assert.fail("canonical routing bullet string literal must terminate");
}

function pythonCbaText() {
    const python = process.env.DIME_PI_PYTHON || process.env.PYTHON || "python";
    const code = [
        "import json",
        "from shared.sources.cba_article_vii import cba_cap_lines",
        "from shared.tools.cap_rules import expanded_tpe_band",
        `season=${JSON.stringify(catalog.cbaSeason)}`,
        "lines=cba_cap_lines(season)",
        "band=expanded_tpe_band(season, lines)",
        "money=lambda value: ('$'+format(value/1000000, '.3f')).rstrip('0').rstrip('.')+'M'",
        "print(json.dumps({'season': season, 'cap': money(lines['cap']), 'tax': money(lines['tax']), 'apron1': money(lines['apron1']), 'apron2': money(lines['apron2']), 'cushion': money(band['cushion']), 'lowMax': money(band['low_max']), 'midMax': money(band['mid_max'])}))",
    ].join("; ");
    return JSON.parse(execFileSync(python, ["-c", code], { cwd: backendDir, encoding: "utf8" }));
}

test("routing catalog pilot owns only cap, trade, lineup, and shot-zone slices", () => {
    assert.deepEqual(Object.keys(catalog.runtimeSlices), ["lineupTools", "shotZones", "capTools", "capAndTrade", "lineupHistory"]);
    assert.deepEqual(Object.keys(catalog.detailSlices), ["lineupTools", "shotZones", "capTools", "capAndTrade", "lineupHistory"]);
    assert.deepEqual(Object.keys(catalog.warehouseRows.rows), ["silver_cap_room", "silver_cap_players", "silver_salaries", "silver_contracts", "silver_free_agents", "silver_hist_salaries", "silver_hist_lineups", "silver_lineups", "silver_shots", "silver_zone_splits"]);
});

test("routing catalog generation is byte-stable", () => {
    const result = spawnSync(process.execPath, [resolve(analystDir, "gen-routing-catalog.mjs"), "--check"], {
        cwd: analystDir,
        encoding: "utf8",
        env: process.env,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
});

test("generated runtime slices preserve the pre-pilot canonical bullet byte-for-byte", () => {
    const bullet = canonicalRoutingBullet();
    assert.equal(bullet.length, 6350);
    assert.equal(createHash("sha256").update(bullet).digest("hex"), "3895279fa3a6f11e1a921428c677b7eaebef8b5fc0592b4755392dcb4b59f229");
    assert.match(bullet, /shot zones -> get_shot_zones/);
    assert.match(bullet, /trade legality, does-this-deal-work -> get_trade_check/);
    assert.match(bullet, /lineup history asks 2015-16 onward -> sql_exec over silver_lineups/);
});

test("generated detail slices preserve the pre-pilot routing notes byte-for-byte", () => {
    const paragraph = detailSource.split("\n")[9];
    assert.equal(paragraph.length, 16639);
    assert.equal(createHash("sha256").update(paragraph).digest("hex"), "665b0dd6efc7013249b9e69cf3ee553a52c16f6ac2a67b02871cfea80056d92e");
    assert.ok(!paragraph.includes("routing-catalog:"));
});

test("generated CBA constants match cap_rules exactly", () => {
    const cba = pythonCbaText();
    assert.ok(detailSource.includes(`the ${cba.season} lines are cap ${cba.cap}, tax ${cba.tax}, first apron ${cba.apron1}, second apron ${cba.apron2},`));
    assert.ok(detailSource.includes(`200% plus $250k up to ${cba.lowMax} outgoing, outgoing plus ${cba.cushion} from there to ${cba.midMax},`));
});

test("catalog mutations change every generated surface", () => {
    const mutated = structuredClone(catalog);
    mutated.runtimeSlices.shotZones.text = "mutated shot-zone route";
    assert.equal(renderRuntimeSource(runtimeSource, catalog), runtimeSource);
    assert.notEqual(renderRuntimeSource(runtimeSource, mutated), runtimeSource);
    const constants = {
        cap: 164961000,
        tax: 200428000,
        apron1: 209015000,
        apron2: 221686000,
        tpeCushion: 9096000,
        tpeLowMax: 8846000,
        tpeMidMax: 35384000,
    };
    assert.equal(renderRoutingDetail(detailSource, catalog, constants), detailSource);
    const mutatedConstants = { ...constants, apron2: constants.apron2 + 1000 };
    assert.notEqual(renderRoutingDetail(detailSource, catalog, mutatedConstants), detailSource);
    const mutatedRows = structuredClone(catalog);
    mutatedRows.warehouseRows.rows.silver_zone_splits = "| `silver_zone_splits` | mutated | mutated |";
    assert.equal(renderWarehouseGuide(warehouseSource, catalog), warehouseSource);
    assert.notEqual(renderWarehouseGuide(warehouseSource, mutatedRows), warehouseSource);
});
