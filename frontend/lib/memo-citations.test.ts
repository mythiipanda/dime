import assert from "node:assert/strict";
import test from "node:test";
import { memoCitationText } from "./stream/memo-citations";
import { memoToMarkdown } from "./stream/artifacts";
import { memoPdfLines } from "./stream/memo-pdf";
import type { MemoArtifactPayload } from "./stream/types";

const collisionAnchors = [
  { ref: "silver_salaries", row: 0, columns: ["raw_salary"] },
  { ref: "silver_salaries", row: 0, columns: ["salary"] },
  { ref: "salary_records", row: 0, columns: ["cap_hit"] },
];

const expected = "Salary records (silver_salaries) · Row 1 · Raw salary, Salary; Salary records (salary_records) · Row 1 · Cap hit";

test("distinct sources sharing a label are disambiguated with their raw ids, and repeated anchors merge", () => {
  assert.equal(memoCitationText(collisionAnchors), expected);
});

test("column qualifiers survive humanization", () => {
  assert.equal(memoCitationText([{ ref: "src", row: 0, columns: ["raw_salary", "salary"] }]), "Src · Row 1 · Raw salary, Salary");
});

test("labels without collisions carry no raw ids", () => {
  assert.equal(memoCitationText([{ ref: "design-fixture", row: 0, columns: ["zone", "pct"] }]), "Design fixture · Row 1 · Zone, Pct");
});

test("same source at different rows stays terse", () => {
  const text = memoCitationText([{ ref: "silver_salaries", row: 0, columns: [] }, { ref: "silver_salaries", row: 4, columns: [] }]);
  assert.equal(text, "Salary records · Row 1; Salary records · Row 5");
});

const memo: MemoArtifactPayload = {
  kind: "memo",
  title: "t",
  text: "x",
  sections: [{ heading: "h", body: "b", anchors: collisionAnchors }],
};

test("markdown export carries the same disambiguated citation", () => {
  assert.match(memoToMarkdown(memo), new RegExp(`_${expected.replace(/[·;()*]/g, m => `\\${m}`)}_`));
});

test("pdf export carries the same disambiguated citation", () => {
  const line = memoPdfLines(memo).find(l => l.style === "meta");
  assert.equal(line?.text, expected);
});
