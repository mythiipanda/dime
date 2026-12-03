import assert from "node:assert/strict";
import { test } from "node:test";
import { readFileSync } from "node:fs";

test("cap warehouse steer redirects to the tables that actually carry cap history", () => {
    const src = readFileSync(new URL("./pi-execution.ts", import.meta.url), "utf8");
    const steerMatch = src.match(/domain\.warehouse_steer = ([\s\S]*?);/);
    assert.ok(steerMatch, "warehouse_steer text must exist");
    const text = steerMatch[1];
    assert.ok(text.includes("silver_cap_history"), "steer must name silver_cap_history — the table carrying cap/tax/apron lines by season (1985+); without it a cap-history ask gets redirected only to tools that cannot answer");
    assert.ok(text.includes("get_salary_history"), "steer must name get_salary_history — the named tool for pre-2022 salary and cap history");
});
