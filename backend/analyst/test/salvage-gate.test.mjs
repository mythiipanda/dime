import assert from "node:assert/strict";
import { test } from "node:test";
import { auditSalvageSubmission } from "../dist/pi-salvage-gate.js";

function makeSource(rows) {
    const result = { rows };
    return {
        ref: "src-1",
        callId: "call-src-1",
        tool: "sql_exec",
        response: {
            content: [{ type: "text", text: JSON.stringify(result) }],
            structuredContent: result,
            isError: false,
        },
    };
}

function makeSubmission(text) {
    return {
        blocks: [{ kind: "markdown", text }],
        artifacts: [],
        omitted: [],
    };
}

test("salvage gate disclosure-accepts one or two unsupported figures", () => {
    const source = makeSource([{ player: "Luka Doncic", pts: 33.9, reb: 9.2 }]);
    const submission = makeSubmission("Luka Doncic averages 33.9 points and 9.2 rebounds, with 7.7 assists and 1.4 steals.");
    const verdict = auditSalvageSubmission(submission, [source], undefined);
    assert.equal(verdict.fatalReasons.length, 0, `small unsupported counts must not be fatal: ${verdict.fatalReasons.join("; ")}`);
    assert.ok(verdict.disclosures.length > 0, "the gap must still be disclosed to the user");
});

test("salvage gate keeps three or more unsupported figures fatal", () => {
    const source = makeSource([{ player: "Luka Doncic", pts: 33.9 }]);
    const submission = makeSubmission("Averaging 11.1 points and 22.2 rebounds plus 33.3 assists.");
    const verdict = auditSalvageSubmission(submission, [source], undefined);
    assert.ok(verdict.fatalReasons.some(reason => reason.startsWith("unsupported_claims")), `fabrication-volume gaps must stay fatal: ${verdict.fatalReasons.join("; ")}`);
});
