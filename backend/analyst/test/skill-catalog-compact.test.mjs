import assert from "node:assert/strict";
import { test } from "node:test";
import { loadSkillsFromDir, formatSkillsForPrompt } from "@earendil-works/pi-coding-agent";
import { fileURLToPath } from "node:url";
import { formatSkillsCompact } from "../dist/runtime.js";

const dir = fileURLToPath(new URL("../skills", import.meta.url));

function uniqueSkills() {
    const { skills } = loadSkillsFromDir({ dir, source: "project" });
    return Array.from(new Map(skills.map(s => [s.name, s])).values()).sort((a, b) => a.name.localeCompare(b.name));
}

test("compact catalog keeps every skill reachable: name and description verbatim for all skills", () => {
    const skills = uniqueSkills();
    assert.ok(skills.length >= 10, "expected the full bundled catalog");
    const compact = formatSkillsCompact(skills);
    for (const s of skills) {
        assert.ok(compact.includes(s.name), `missing name ${s.name}`);
        assert.ok(compact.includes(s.description), `missing description for ${s.name}`);
    }
});

test("compact catalog is structurally smaller than the pi XML format", () => {
    const skills = uniqueSkills();
    const xml = formatSkillsForPrompt(skills, "indirect").trim();
    const compact = formatSkillsCompact(skills);
    assert.ok(compact.length <= xml.length * 0.6, `cut regressed: ${compact.length} vs ${xml.length}`);
});

test("compact catalog drops dead per-skill location paths and xml scaffolding", () => {
    const skills = uniqueSkills();
    const compact = formatSkillsCompact(skills);
    assert.ok(!compact.includes("<skill>") && !compact.includes("<location>"));
    for (const s of skills)
        assert.ok(!compact.includes(s.filePath), `location path leaked for ${s.name}`);
});

test("compact catalog instructs load_skill by exact name", () => {
    const compact = formatSkillsCompact(uniqueSkills());
    assert.ok(compact.includes("load_skill"));
});

test("compact format is deterministic and one line per skill", () => {
    const skills = uniqueSkills();
    const a = formatSkillsCompact(skills);
    assert.equal(a, formatSkillsCompact(skills));
    const lines = a.split("\n");
    assert.equal(lines.length, skills.length + 1, "header plus exactly one line per skill");
});
