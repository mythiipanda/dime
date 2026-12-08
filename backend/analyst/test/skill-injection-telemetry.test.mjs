import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
    createSkillInjectionTelemetry,
    loadSkillFamilyIndex,
    SKILL_INJECTION_TRACE
} from "../dist/skill-injection-telemetry.js";

function indexFromCatalog(shape) {
    return loadSkillFamilyIndex(() => JSON.stringify(shape));
}

const testDir = dirname(fileURLToPath(import.meta.url));
const analystDir = resolve(testDir, "..");
const catalog = JSON.parse(readFileSync(resolve(analystDir, "routing-catalog.json"), "utf8"));

function routingSliceText(value) {
    if (typeof value === "string")
        return value;
    if (typeof value.text === "string")
        return value.text;
    return value.chunks.join("");
}

function fixtureIndex() {
    return indexFromCatalog({
        skillFamilies: {
            shotZones: {
                skill: "shot-diet-and-spatial",
                tools: ["get_shot_zones", "get_zone_deltas"],
                tables: ["silver_zone_splits", "silver_hist_shots"]
            },
            lineups: {
                skill: "lineups-and-rotations",
                tools: ["get_lineups"],
                tables: ["silver_lineups"]
            }
        }
    });
}

function fixtureTelemetry(index = fixtureIndex()) {
    const measurements = [];
    const telemetry = createSkillInjectionTelemetry(index, measurement => measurements.push(measurement));
    return { telemetry, measurements };
}

test("measurement schema contract: exact keys, types and values on a first tool use without a prior load", () => {
    const { telemetry, measurements } = fixtureTelemetry();
    telemetry.observeToolCall("get_shot_zones", { player: "Jayson Tatum" });
    assert.equal(measurements.length, 1);
    const record = measurements[0];
    assert.deepEqual(Object.keys(record).sort(), [
        "family",
        "name",
        "schema",
        "skill",
        "skill_loaded_before_first_use",
        "surface"
    ]);
    assert.equal(record.schema, "dime.skill-injection-measurement/v1");
    assert.equal(record.family, "shotZones");
    assert.equal(record.skill, "shot-diet-and-spatial");
    assert.equal(record.surface, "tool");
    assert.equal(record.name, "get_shot_zones");
    assert.strictEqual(record.skill_loaded_before_first_use, false);
});

test("exactly-once emission: repeated family uses emit one record total", () => {
    const { telemetry, measurements } = fixtureTelemetry();
    telemetry.observeToolCall("get_shot_zones", { player: "A" });
    telemetry.observeToolCall("get_shot_zones", { player: "B" });
    telemetry.observeToolCall("get_zone_deltas", { player: "C" });
    telemetry.recordQueryText("select * from silver_zone_splits");
    assert.equal(measurements.length, 1);
    assert.equal(measurements[0].name, "get_shot_zones");
    assert.equal(telemetry.measuredFamilyCount(), 1);
});

test("skill loaded before first use is measured as covered", () => {
    const { telemetry, measurements } = fixtureTelemetry();
    telemetry.observeToolCall("load_skill", { name: "shot-diet-and-spatial" });
    assert.equal(measurements.length, 0);
    telemetry.observeToolCall("get_shot_zones", { player: "A" });
    assert.equal(measurements.length, 1);
    assert.strictEqual(measurements[0].skill_loaded_before_first_use, true);
});

test("repeated skill loads are idempotent and never emit", () => {
    const { telemetry, measurements } = fixtureTelemetry();
    telemetry.observeToolCall("load_skill", { name: "shot-diet-and-spatial" });
    telemetry.observeToolCall("load_skill", { name: "shot-diet-and-spatial" });
    telemetry.recordSkillLoad("shot-diet-and-spatial");
    telemetry.recordSkillLoad("  Shot-Diet-And-Spatial  ");
    assert.equal(measurements.length, 0);
    assert.equal(telemetry.loadedSkillCount(), 1);
    telemetry.observeToolCall("get_zone_deltas", {});
    assert.equal(measurements.length, 1);
    assert.strictEqual(measurements[0].skill_loaded_before_first_use, true);
});

test("skill loaded after first family use does not rewrite the measurement", () => {
    const { telemetry, measurements } = fixtureTelemetry();
    telemetry.observeToolCall("get_shot_zones", {});
    telemetry.observeToolCall("load_skill", { name: "shot-diet-and-spatial" });
    telemetry.observeToolCall("get_zone_deltas", {});
    assert.equal(measurements.length, 1);
    assert.strictEqual(measurements[0].skill_loaded_before_first_use, false);
});

test("warehouse table use inside query args measures the table family once", () => {
    const { telemetry, measurements } = fixtureTelemetry();
    telemetry.observeToolCall("sql_exec", { sql: "SELECT * FROM silver_zone_splits WHERE player_id = 1" });
    assert.equal(measurements.length, 1);
    const record = measurements[0];
    assert.equal(record.family, "shotZones");
    assert.equal(record.surface, "table");
    assert.equal(record.name, "silver_zone_splits");
    assert.strictEqual(record.skill_loaded_before_first_use, false);
    telemetry.observeToolCall("sql_exec", { sql: "select count(*) from silver_zone_splits" });
    assert.equal(measurements.length, 1);
});

test("distinct families measure independently", () => {
    const { telemetry, measurements } = fixtureTelemetry();
    telemetry.observeToolCall("get_shot_zones", {});
    telemetry.observeToolCall("get_lineups", {});
    assert.equal(measurements.length, 2);
    assert.deepEqual(measurements.map(record => record.family), ["shotZones", "lineups"]);
    assert.equal(telemetry.measuredFamilyCount(), 2);
});

test("unmapped tools and tables emit nothing", () => {
    const { telemetry, measurements } = fixtureTelemetry();
    telemetry.observeToolCall("get_leaders", { stat: "pts" });
    telemetry.observeToolCall("get_leaders", { sql: "select * from silver_zone_splits" });
    telemetry.observeToolCall("named_tool_sql_fallback", { tool: "get_leaders", sql: "select * from silver_zone_splits" });
    telemetry.observeToolCall("sql_exec", { sql: "select * from silver_boxscores" });
    telemetry.observeToolCall("submit_answer", { blocks: [] });
    telemetry.observeToolCall(undefined, undefined);
    telemetry.observeToolCall("get_shot_zones", null);
    assert.equal(measurements.length, 1);
    assert.equal(measurements[0].name, "get_shot_zones");
});

test("load_skill args with a non-string name are ignored", () => {
    const { telemetry, measurements } = fixtureTelemetry();
    telemetry.observeToolCall("load_skill", {});
    telemetry.observeToolCall("load_skill", { name: 42 });
    telemetry.recordSkillLoad(undefined);
    assert.equal(telemetry.loadedSkillCount(), 0);
    telemetry.observeToolCall("get_shot_zones", {});
    assert.strictEqual(measurements[0].skill_loaded_before_first_use, false);
});

test("catalog validation rejects duplicate tools, duplicate tables and missing skills", () => {
    assert.throws(() => indexFromCatalog({
        skillFamilies: {
            a: { skill: "s1", tools: ["get_x"], tables: [] },
            b: { skill: "s2", tools: ["get_x"], tables: [] }
        }
    }), /claimed by both/);
    assert.throws(() => indexFromCatalog({
        skillFamilies: {
            a: { skill: "s1", tools: [], tables: ["silver_x"] },
            b: { skill: "s2", tools: [], tables: ["SILVER_X"] }
        }
    }), /claimed by both/);
    assert.throws(() => indexFromCatalog({ skillFamilies: { a: { tools: [], tables: [] } } }), /must name its skill/);
    assert.throws(() => indexFromCatalog({}), /skillFamilies/);
    assert.throws(() => indexFromCatalog({ skillFamilies: {} }), /must not be empty/);
});

test("shipped routing catalog skillFamilies parse into a valid index", () => {
    const index = loadSkillFamilyIndex();
    assert.ok(index.families.size >= 5);
    for (const [family, skill] of index.families) {
        assert.equal(typeof skill, "string");
        assert.ok(skill.length > 0, `${family} must name a skill`);
    }
});

test("shipped catalog skills exist on disk and tools are registered", () => {
    const index = loadSkillFamilyIndex();
    const skillDirs = new Set(readdirSync(resolve(analystDir, "skills"), { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .map(entry => entry.name));
    for (const [family, skill] of index.families)
        assert.ok(skillDirs.has(skill), `family ${family} maps to missing skill ${skill}`);
    const manifest = JSON.parse(readFileSync(resolve(analystDir, "tools", "manifest.json"), "utf8"));
    const registered = new Set(manifest.tools.map(tool => tool.name));
    for (const [tool, family] of index.tools)
        assert.ok(registered.has(tool), `family ${family} maps unregistered tool ${tool}`);
    for (const [table] of index.tables)
        assert.match(table, /^(silver|gold|bronze)_[a-z0-9_]+$/);
});

test("catalog family mapping stays aligned with catalog routing slices", () => {
    const index = loadSkillFamilyIndex();
    const lineupSlice = routingSliceText(catalog.runtimeSlices.lineupTools);
    for (const tool of ["get_lineups", "get_lineup_stats", "get_lineup_leaders"]) {
        assert.ok(lineupSlice.includes(tool), `routing slice must still route ${tool}`);
        assert.equal(index.tools.get(tool), "lineups");
    }
    const shotSlice = routingSliceText(catalog.runtimeSlices.shotZones);
    for (const tool of ["get_shot_zones", "get_zone_deltas", "get_team_shot_zones", "get_shot_zone_leaders"]) {
        assert.ok(shotSlice.includes(tool), `routing slice must still route ${tool}`);
        assert.equal(index.tools.get(tool), "shotZones");
    }
});

test("trace name constant is stable for downstream consumers", () => {
    assert.equal(SKILL_INJECTION_TRACE, "skill_injection_measurement");
});
