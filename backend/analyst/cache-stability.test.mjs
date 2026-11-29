import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("./runtime.ts", import.meta.url), "utf8");

test("skills are sorted by name for byte-stable prompt assembly", () => {
    assert.match(src, /uniqueSkills[\s\S]{0,200}\.sort\(\(a, b\) => a\.name\.localeCompare\(b\.name\)\)/);
});

test("system prompt interpolation carries no per-turn dynamic content", () => {
    const body = src.slice(src.indexOf("function systemPrompt()"), src.indexOf("function systemPrompt()") + 40000);
    const interps = [...body.matchAll(/\$\{(\w+)\}/g)].map((m) => m[1]);
    const dynamic = interps.filter((name) => !["season"].includes(name));
    assert.deepEqual(dynamic, [], `unexpected dynamic interpolations in system prompt: ${dynamic}`);
});

test("system prompt contains no timestamps or run identifiers", () => {
    const body = src.slice(src.indexOf("function systemPrompt()"));
    const promptSection = body.slice(0, body.indexOf("return [") + 50000);
    assert.ok(!/new Date|Date\.now|toISOString|Math\.random|crypto/.test(promptSection),
        "system prompt must stay byte-stable across turns and runs for provider prefix caching");
    const dynamicInterp = [...promptSection.matchAll(/\$\{(\w+)\}/g)].map((mm) => mm[1]);
    assert.deepEqual([...new Set(dynamicInterp)], ["season"],
        "only the season-year interpolation is allowed — it is stable within a run and across a season");
});
