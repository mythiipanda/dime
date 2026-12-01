import test from "node:test";
import assert from "node:assert/strict";
import { createSubmitAnswerTool } from "../dist/submit-tool.js";

test("submit description carries verdict/memo selection-fidelity guidance", () => {
    const tool = createSubmitAnswerTool({} );
    const desc = tool.description;
    assert.ok(desc.includes("Selection fidelity"), "selection guidance present");
    assert.ok(desc.includes("a table of the same numbers is not the verdict"), "trade_verdict fidelity clause");
    assert.ok(desc.includes("the artifact is memo even when its sections could be flattened"), "memo fidelity clause");
});
