import test from "node:test";
import assert from "node:assert/strict";
import { submissionCitedRefs } from "../dist/submit-tool.js";

test("submissionCitedRefs collects anchor, artifact-source and card refs recursively", () => {
    const refs = submissionCitedRefs({
        blocks: [{ text: "answer", anchors: [{ ref: "ref-a", row: 0, columns: ["pts"] }] }],
        artifacts: [
            { kind: "table", title: "t", columns: [], rows: [], sources: [{ ref: "ref-b", rows: [0] }] },
            { kind: "trade_verdict", title: "v", ref: "ref-c" },
            { kind: "player_card", sourceRef: "ref-e", sections: [{ sourceRef: "ref-f" }] },
            { kind: "memo", title: "m", sections: [{ heading: "h", body: "b", anchors: [{ ref: "ref-d", row: 1, columns: [] }] }] },
        ],
    });
    assert.deepEqual([...refs].sort(), ["ref-a", "ref-b", "ref-c", "ref-d", "ref-e", "ref-f"]);
});

test("submissionCitedRefs is empty for undefined or ref-less drafts", () => {
    assert.equal(submissionCitedRefs(undefined).size, 0);
    assert.equal(submissionCitedRefs({ blocks: [{ text: "x", anchors: [] }] }).size, 0);
});
