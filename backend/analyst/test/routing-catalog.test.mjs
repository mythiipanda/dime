import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { renderGeneratedPromptSource, renderRoutingDetailDocument, renderWarehouseGuideDocument, systemPromptEntries } from "../routing-catalog-lib.mjs";

const testDir = dirname(fileURLToPath(import.meta.url));
const analystDir = resolve(testDir, "..");
const backendDir = resolve(analystDir, "..");
const catalog = JSON.parse(readFileSync(resolve(analystDir, "routing-catalog.json"), "utf8"));
const runtimeSource = readFileSync(resolve(analystDir, "runtime.ts"), "utf8");
const generatedSource = readFileSync(resolve(analystDir, "routing-prompt.generated.ts"), "utf8");
const detailSource = readFileSync(resolve(analystDir, "skills", "tool-routing-detail", "SKILL.md"), "utf8");
const warehouseSource = readFileSync(resolve(analystDir, "skills", "warehouse-guide", "SKILL.md"), "utf8");

function sha256(text) {
    return createHash("sha256").update(text).digest("hex");
}

async function importGeneratedPrompt(source) {
    const javascript = ts.transpileModule(source, {
        compilerOptions: {
            module: ts.ModuleKind.ES2022,
            target: ts.ScriptTarget.ES2022,
        },
    }).outputText;
    return import(`data:text/javascript;base64,${Buffer.from(javascript).toString("base64")}`);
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

test("routing catalog v2 owns the complete prompt and routing document surfaces", () => {
    assert.equal(catalog.schema, "dime.routing-catalog/v2");
    assert.deepEqual(Object.keys(catalog.runtimeSlices), ["lineupTools", "shotZones", "capTools", "capAndTrade", "lineupHistory"]);
    assert.deepEqual(Object.keys(catalog.detailSlices), ["lineupTools", "shotZones", "capTools", "capAndTrade", "lineupHistory"]);
    assert.deepEqual(Object.keys(catalog.warehouseRows.rows), ["silver_cap_room", "silver_cap_players", "silver_salaries", "silver_contracts", "silver_free_agents", "silver_hist_salaries", "silver_hist_lineups", "silver_lineups", "silver_shots", "silver_zone_splits"]);
    assert.deepEqual(catalog.warehouseGuide.filter(entry => typeof entry.row === "string").map(entry => entry.row), Object.keys(catalog.warehouseRows.rows));
    assert.deepEqual([...catalog.warehouseRows.cap, ...catalog.warehouseRows.lineup, ...catalog.warehouseRows.shotZones], Object.keys(catalog.warehouseRows.rows));
    assert.equal(catalog.systemPrompt.length, 63);
    assert.equal(catalog.toolRoutingDetail.length, 10);
    assert.equal(catalog.warehouseGuide.length, 155);
    assert.match(runtimeSource, /function systemPrompt\(\): string \{\n    return renderSystemPrompt\(currentSeason\(\)\);\n\}/);
    assert.ok(!runtimeSource.includes("- Invocation forms:"));
});

test("routing catalog generation is byte-stable", () => {
    const result = spawnSync(process.execPath, [resolve(analystDir, "gen-routing-catalog.mjs"), "--check"], {
        cwd: analystDir,
        encoding: "utf8",
        env: process.env,
    });
    assert.equal(result.status, 0, result.stderr || result.stdout);
    assert.equal(renderGeneratedPromptSource(catalog), generatedSource);
});

test("CI regenerates routing outputs and rejects any byte drift", () => {
    const workflow = readFileSync(resolve(analystDir, "..", "..", ".github", "workflows", "build-backend.yml"), "utf8");
    assert.match(workflow, /- name: Reject drift in the generated routing catalog/);
    assert.match(workflow, /node gen-routing-catalog\.mjs/);
    assert.match(workflow, /git diff --quiet -- routing-prompt\.generated\.ts skills\/tool-routing-detail\/SKILL\.md skills\/warehouse-guide\/SKILL\.md/);
});

test("generated system prompt snapshot is stable", async () => {
    const module = await importGeneratedPrompt(generatedSource);
    const prompt = module.renderSystemPrompt("2026-27");
<<<<<<< HEAD
    assert.equal(prompt.length, 30823);
    assert.equal(sha256(prompt), "8ee9d822c664c031574b6b00771feb88a536a61c98e6a1d9a96a1c0333f1155d");
||||||| parent of 1ddf3db9f (artifacts: sharpen visual kind selection contracts)
    assert.equal(prompt.length, 30437);
    assert.equal(sha256(prompt), "bcd5ac28f7792175d1f0566eb8c47a7dc7fb8cbfe93053e95e3955beb5bdba37");
=======
    assert.equal(prompt.length, 30703);
    assert.equal(sha256(prompt), "145dac414425496296600cb7b7d689df83af76b04be5e0f80c4e8266eabce2c4");
>>>>>>> 1ddf3db9f (artifacts: sharpen visual kind selection contracts)
    const bullet = prompt.split("\n").find(line => line.startsWith("- Invocation forms:"));
    assert.ok(bullet);
    assert.equal(bullet.length, 6427);
    assert.equal(sha256(bullet), "544f5767f99d072dc41e4b5097ff48b5b58e153994f45a1c7941bcdc62fb5f38");
    const shifted = module.renderSystemPrompt("2099-00");
    assert.ok(shifted.includes("The current NBA season is 2099-00."));
    assert.ok(shifted.includes("use season '2099-00' or the current salary/roster data"));
    assert.equal(shifted.length, prompt.length);
});

test("hard rarity route example matches the get_rarity_events result schema", async () => {
    const module = await importGeneratedPrompt(generatedSource);
    const prompt = module.renderSystemPrompt("2026-27");
    const bullet = prompt.split("\n").find(line => line.startsWith("- Hard rarity/record route:"));
    assert.ok(bullet);
    assert.match(bullet, /const meta = rarity\.result\.meta;/);
    assert.doesNotMatch(bullet, /meta\)\)/);
    assert.ok(bullet.includes("value: row.pts"));
    assert.ok(bullet.includes("${row.pts} pts · ${row.blk} blk"));
    assert.ok(!bullet.includes("row.points"));
    assert.ok(!bullet.includes("row.blocks"));
    const example = "async function example(tools) {"
        + "const rarity = await tools.get_rarity_events({min_points: 40, min_blocks: 5, start_date: '2020-01-01'});"
        + "const rows = rarity.result.rows;"
        + "const meta = rarity.result.meta;"
        + "const events = rows.map(row => ({date: row.date, label: row.player, value: row.pts, valueLabel: `${row.pts} pts · ${row.blk} blk`, detail: row.matchup}));"
        + "return {rows, meta, events};"
        + "}";
    new Function(example);
});

test("catalog-resolved prompt entries match the generated module exactly", async () => {
    const module = await importGeneratedPrompt(generatedSource);
    const expected = systemPromptEntries(catalog).map(entry => entry.replaceAll("[[season]]", "2026-27")).join("\n");
    assert.equal(module.renderSystemPrompt("2026-27"), expected);
});

test("generated detail and warehouse skills preserve pre-migration bytes exactly", () => {
    assert.equal(detailSource.length, 17946);
    assert.equal(sha256(detailSource), "3e76a2ab385b427732a4531e95e492a87f0eacc0750fd57235a0330916536b83");
    const longestLine = Math.max(...detailSource.split("\n").map(line => line.length));
    assert.equal(longestLine, 7529);
    assert.equal(warehouseSource.length, 30536);
    assert.equal(sha256(warehouseSource), "835553b7dace59df9505d47eab5146402c7bb4ed27829dc7af245580fcce2ad6");
});

test("generated CBA constants match cap_rules exactly", () => {
    const cba = pythonCbaText();
    assert.ok(detailSource.includes(`the ${cba.season} lines are cap ${cba.cap}, tax ${cba.tax}, first apron ${cba.apron1}, second apron ${cba.apron2},`));
    assert.ok(detailSource.includes(`200% plus $250k up to ${cba.lowMax} outgoing, outgoing plus ${cba.cushion} from there to ${cba.midMax},`));
});

test("catalog mutations change every generated surface", () => {
    const constants = {
        cap: 164961000,
        tax: 200428000,
        apron1: 209015000,
        apron2: 221686000,
        tpeCushion: 9096000,
        tpeLowMax: 8846000,
        tpeMidMax: 35384000,
    };
    assert.equal(renderRoutingDetailDocument(catalog, constants), detailSource);
    assert.equal(renderWarehouseGuideDocument(catalog), warehouseSource);
    const mutatedRuntime = structuredClone(catalog);
    mutatedRuntime.runtimeSlices.shotZones.chunks[0] = "mutated shot-zone route";
    assert.notEqual(renderGeneratedPromptSource(mutatedRuntime), generatedSource);
    const mutatedPrompt = structuredClone(catalog);
    mutatedPrompt.systemPrompt[0] = "mutated analyst identity";
    assert.notEqual(renderGeneratedPromptSource(mutatedPrompt), generatedSource);
    const mutatedConstants = { ...constants, apron2: constants.apron2 + 1000 };
    assert.notEqual(renderRoutingDetailDocument(catalog, mutatedConstants), detailSource);
    const mutatedDetail = structuredClone(catalog);
    mutatedDetail.detailSlices.capAndTrade.chunks[0] = "mutated cap route";
    assert.notEqual(renderRoutingDetailDocument(mutatedDetail, constants), detailSource);
    const mutatedRows = structuredClone(catalog);
    mutatedRows.warehouseRows.rows.silver_zone_splits = { text: "| `silver_zone_splits` | mutated | mutated |" };
    assert.notEqual(renderWarehouseGuideDocument(mutatedRows), warehouseSource);
});

test("migrated sources keep generated line lengths below the ratchet ceiling", () => {
    for (const [name, source] of [
        ["runtime", runtimeSource],
        ["generated prompt", generatedSource],
        ["routing catalog", JSON.stringify(catalog, null, 2)],
    ]) {
        const longest = Math.max(...source.split("\n").map(line => line.length));
        assert.ok(longest < 500, `${name} longest line is ${longest}`);
    }
});
