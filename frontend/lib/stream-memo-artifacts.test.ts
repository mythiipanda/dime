import assert from "node:assert/strict";
import test from "node:test";
import { reduceBackendEvent } from "./dime-stream";

test("a memo renders exactly the submitted sections rather than stale normalized text", () => {
  const chunks = reduceBackendEvent("custom_data", {
    tables: [],
    artifacts: [
      {
        kind: "memo",
        title: "Exact sections",
        text: "stale host text that must not control rendering",
        sections: [
          { heading: "One", body: "First body." },
          { heading: "Two", body: "Second body." },
        ],
      },
    ],
  });
  assert.equal(chunks.length, 1);
  const only = chunks[0];
  if (only.type !== "artifact" || only.artifact.kind !== "memo") assert.fail("memo did not resolve");
  assert.deepEqual(only.artifact.sections?.map(section => [section.heading, section.body]), [["One", "First body."], ["Two", "Second body."]]);
  assert.equal(only.artifact.text, "One\nFirst body.\n\nTwo\nSecond body.");
});

test("mixed malformed memo sections, bad anchors, and extra keys drop the whole memo", () => {
  const cases = [
    { kind: "memo", title: "mixed", sections: [{ heading: "Good", body: "Good." }, { heading: "Bad", body: "" }] },
    { kind: "memo", title: "bad anchor", sections: [{ heading: "Good", body: "Good.", anchors: [{ ref: "src-1", row: 0, columns: [] }] }] },
    { kind: "memo", title: "extra section key", sections: [{ heading: "Good", body: "Good.", note: "extra" }] },
    { kind: "memo", title: "extra top key", sections: [{ heading: "Good", body: "Good." }], model_override: "fabricated" },
  ];
  for (const artifact of cases) {
    const chunks = reduceBackendEvent("custom_data", { tables: [], artifacts: [artifact] });
    assert.deepEqual(chunks, [], artifact.title);
  }
});
