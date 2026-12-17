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

test("breaker-honoring terminal audit: non-fabrication fatal classes disclose, never block", () => {
    const blocks = [{ text: "I do not have enough information in the data to answer this question.", anchors: [] }];
    const plain = auditSalvageSubmission({ blocks }, [makeSource([{ player: "X", pts: 33.9 }])], "Who leads in scoring?");
    const verdict = auditSalvageSubmission({ blocks }, [makeSource([{ player: "X", pts: 33.9 }])], "Who leads in scoring?", true);
    assert.ok(plain.fatalReasons.length > 0, `fixture must be fatal without honoring: ${JSON.stringify(plain.fatalReasons)}`);
    assert.equal(verdict.fatalReasons.length, 0, JSON.stringify(verdict.fatalReasons));
    assert.ok(verdict.disclosures.length > 0, "breaker-honored gaps must surface as disclosures");
});

test("breaker-honoring terminal audit: fabrication volume stays fatal regardless", () => {
    const blocks = [{ text: "Averaging 11.1 points and 22.2 rebounds plus 33.3 assists.", anchors: [] }];
    const verdict = auditSalvageSubmission({ blocks }, [makeSource([{ player: "X", pts: 33.9 }])], undefined, true);
    assert.ok(verdict.fatalReasons.some(r => r.startsWith("unsupported_claims")), JSON.stringify(verdict.fatalReasons));
});
