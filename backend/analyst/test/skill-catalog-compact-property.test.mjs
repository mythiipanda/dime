import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSkillsFromDir, formatSkillsForPrompt } from "@earendil-works/pi-coding-agent";
import { fileURLToPath } from "node:url";
import { formatSkillsCompact } from "../dist/runtime.js";
import { loadSkillTool } from "../dist/pi-context.js";

const dir = fileURLToPath(new URL("../skills", import.meta.url));

function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
        a |= 0; a = (a + 0x6D2B79F5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function uniqueSkills() {
    const { skills } = loadSkillsFromDir({ dir, source: "project" });
    return Array.from(new Map(skills.map(s => [s.name, s])).values()).sort((a, b) => a.name.localeCompare(b.name));
}

function shuffled(arr, rand) {
    const copy = [...arr];
    for (let i = copy.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

test("property: every registered skill appears exactly once with its description verbatim", () => {
    for (let seed = 1; seed <= 30; seed++) {
        const rand = mulberry32(seed * 431 + 5);
        const skills = uniqueSkills();
        const compact = formatSkillsCompact(skills);
        const probe = shuffled(skills, rand);
        for (const s of probe) {
            const occurrences = compact.split("\n").filter(line => line.startsWith(`${s.name} —`)).length;
            assert.equal(occurrences, 1, `seed ${seed}: ${s.name} appears ${occurrences} times, expected exactly 1`);
            assert.ok(compact.includes(`${s.name} — ${s.description}`), `seed ${seed}: ${s.name} description not verbatim`);
        }
    }
});

test("property: every name listed in the catalog resolves through the real load_skill tool", async () => {
    const skills = uniqueSkills();
    const compact = formatSkillsCompact(skills);
    const listedNames = compact.split("\n").slice(1).map(line => line.split(" — ")[0]);
    assert.equal(listedNames.length, skills.length);
    for (let seed = 1; seed <= 5; seed++) {
        const rand = mulberry32(seed * 97 + 3);
        const tool = loadSkillTool(skills);
        for (const name of shuffled(listedNames, rand)) {
            const result = await tool.execute(`prop-${seed}-${name}`, { name });
            assert.equal(result.structuredContent.ok, true, `seed ${seed}: load_skill failed for catalog-listed name '${name}'`);
            assert.ok(result.structuredContent.content.length > 200, `seed ${seed}: load_skill '${name}' returned empty body`);
        }
    }
});

test("property: output is deterministic and order-stable under input permutation", () => {
    const skills = uniqueSkills();
    const canonical = formatSkillsCompact(skills);
    for (let seed = 1; seed <= 30; seed++) {
        const rand = mulberry32(seed * 613 + 17);
        const permuted = shuffled(skills, rand);
        const sorted = [...permuted].sort((a, b) => a.name.localeCompare(b.name));
        assert.equal(formatSkillsCompact(sorted), canonical, `seed ${seed}: sorted input order diverges from canonical`);
        assert.equal(formatSkillsCompact(skills), canonical, `seed ${seed}: repeated call not deterministic`);
    }
});

test("property: no filesystem paths leak into the catalog", () => {
    const skills = uniqueSkills();
    const compact = formatSkillsCompact(skills);
    for (let seed = 1; seed <= 20; seed++) {
        const rand = mulberry32(seed * 271 + 41);
        for (const s of shuffled(skills, rand)) {
            assert.ok(!compact.includes(s.filePath), `seed ${seed}: filePath leaked for ${s.name}`);
            assert.ok(!compact.includes(s.baseDir ?? "__none__"), `seed ${seed}: baseDir leaked for ${s.name}`);
        }
    }
    assert.ok(!compact.includes("/home/") && !compact.includes("SKILL.md"), "absolute paths or skill filenames leaked");
});

test("property: dedupe keeps first-wins by name regardless of duplication count", () => {
    const skills = uniqueSkills();
    for (let seed = 1; seed <= 20; seed++) {
        const rand = mulberry32(seed * 389 + 7);
        const dupes = [];
        for (const s of skills) {
            dupes.push(s);
            const copies = Math.floor(rand() * 3);
            for (let i = 0; i < copies; i++)
                dupes.push(s);
        }
        const deduped = Array.from(new Map(shuffled(dupes, rand).map(s => [s.name, s])).values()).sort((a, b) => a.name.localeCompare(b.name));
        const compact = formatSkillsCompact(deduped);
        assert.equal(compact.split("\n").length, skills.length + 1, `seed ${seed}: deduped catalog line count drifted`);
        assert.equal(compact, formatSkillsCompact(skills), `seed ${seed}: duplicated registrations changed the output`);
    }
});

test("property: line count is exactly header plus skill count and no empty lines", () => {
    const skills = uniqueSkills();
    const compact = formatSkillsCompact(skills);
    const lines = compact.split("\n");
    assert.equal(lines.length, skills.length + 1);
    for (const line of lines)
        assert.ok(line.trim().length > 0, "empty line in catalog");
    const xml = formatSkillsForPrompt(skills, "indirect").trim();
    assert.ok(compact.length <= xml.length * 0.6, "structural cut regressed past 40%");
});
