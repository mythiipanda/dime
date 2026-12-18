import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = readFileSync(new URL("./runtime.ts", import.meta.url), "utf8");
const generatedPrompt = readFileSync(new URL("./routing-prompt.generated.ts", import.meta.url), "utf8");

test("skills are sorted by name for byte-stable prompt assembly", () => {
    assert.match(src, /uniqueSkills[\s\S]{0,200}\.sort\(\(a, b\) => a\.name\.localeCompare\(b\.name\)\)/);
});

test("system prompt interpolation carries no per-turn dynamic content", () => {
    assert.match(src, /renderSystemPrompt\(currentSeason\(\)\)/);
    const interps = [...generatedPrompt.matchAll(/\$\{(\w+)\}/g)].map((m) => m[1]);
    assert.deepEqual(interps, [], "generated prompt source composes the stable season value without per-turn interpolation");
    const seasonUses = generatedPrompt.match(/^ +\+ season$/gm) ?? [];
    assert.equal(seasonUses.length, 2);
});

test("system prompt contains no timestamps or run identifiers", () => {
    const body = src.slice(src.indexOf("function systemPrompt()"), src.indexOf("function discoverSkillDirs"));
    assert.ok(!/generated_at|fetched_at|version/i.test(body.replace(/inventory\?\.tables|inventory\.tables|in inventory\.tables/g, "")), "inventory-derived correction may only depend on table presence, never on timestamps or versions");
    assert.ok(!/new Date|Date\.now|toISOString|Math\.random|crypto/.test(body),
        "system prompt assembly must stay byte-stable across turns and runs for provider prefix caching");
    assert.ok(!/new Date|Date\.now|toISOString|Math\.random|crypto/.test(generatedPrompt),
        "generated prompt content must stay byte-stable across turns and runs for provider prefix caching");
});
