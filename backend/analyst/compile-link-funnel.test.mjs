import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./pi-execution.ts", import.meta.url), "utf8");

test("every answer emission carrying a submission is funneled through withCompiledLink", () => {
    const emissions = [...source.matchAll(/emit\(\{ type: "answer"[^}]*?\}\)/gs)].map(match => match[0]);
    assert.ok(emissions.length >= 2, "expected answer emission sites");
    for (const emission of emissions) {
        if (!emission.includes("submission"))
            continue;
        assert.ok(
            emission.includes("withCompiledLink") || emission.includes("acceptedSubmission"),
            `answer emission carries an un-injected submission: ${emission.slice(0, 120)}`
        );
    }
});

test("acceptedSubmission is wrapped once in the single direct-emission funnel", () => {
    const directSites = [...source.matchAll(/submission: acceptedSubmission/g)];
    assert.equal(directSites.length, 1);
    const assignmentsBeforeEmit = source.match(/acceptedSubmission = withCompiledLink\(acceptedSubmission\)/g) ?? [];
    assert.equal(assignmentsBeforeEmit.length, 1, "the shared funnel reassigns through withCompiledLink before the only direct emission");
});
