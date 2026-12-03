import test from "node:test";
import assert from "node:assert/strict";
import fc from "fast-check";
import { salvageDraftSubmission, salvageSubmissionSource } from "../dist/pi-execution.js";

const textOf = (len) => "analysis figure 42.5% and 1280 points ".repeat(Math.ceil(len / 38)).slice(0, len);

const validTextArb = fc.integer({ min: 40, max: 400 }).map(textOf);
const validDraftArb = fc.array(validTextArb, { minLength: 1, maxLength: 12 })
  .map(texts => texts.map(text => ({ text })))
  .filter(items => items.reduce((n, i) => n + i.text.trim().length, 0) >= 200);

const norm = (v) => JSON.parse(JSON.stringify(v));

test("prop: any valid store.blocks draft yields a submission carrying every block", () => {
  fc.assert(fc.property(validDraftArb, draft => {
    const sub = salvageDraftSubmission({ blocks: draft });
    assert.ok(sub, "valid draft produced no submission");
    assert.equal(sub.blocks.length, draft.length);
    draft.forEach((item, i) => assert.equal(sub.blocks[i].text, item.text.trim()));
    assert.ok(sub.host_notes.some(note => note.includes("codemode store draft")));
    assert.ok(!sub.omitted?.some(note => note.includes("codemode store draft")) ?? true, "machinery notes stay out of user-facing omitted");
  }));
});

test("prop: drafts with any text under 40 chars or total under 200 never yield a submission", () => {
  fc.assert(fc.property(
    fc.array(fc.string({ minLength: 0, maxLength: 39 }), { minLength: 1, maxLength: 5 }),
    shorts => {
      const sub = salvageDraftSubmission({ blocks: shorts.map(text => ({ text })) });
      assert.equal(sub, undefined);
    }
  ));
});

test("prop: draft arrays over 12 items never yield a submission", () => {
  fc.assert(fc.property(
    fc.integer({ min: 13, max: 20 }),
    n => {
      const draft = Array.from({ length: n }, () => ({ text: textOf(60) }));
      assert.equal(salvageDraftSubmission({ blocks: draft }), undefined);
    }
  ));
});

test("prop: the draft always wins over prose narration when both exist", () => {
  fc.assert(fc.property(validDraftArb, draft => {
    const prose = "The team scored 128.5 points per 100 possessions with a 62.3% true shooting mark across the season split and the halfcourt offense produced 98.4 points per 100.";
    const messages = [{ role: "assistant", content: [{ type: "text", text: prose }] }];
    const pick = salvageSubmissionSource({ blocks: draft }, messages);
    assert.ok(pick, "no salvage at all");
    assert.equal(pick.drafted, true, "prose beat the draft");
    assert.equal(pick.submission.blocks.length, draft.length);
  }));
});

test("prop: an empty or invalid draft falls through to narration", () => {
  const prose = "The team scored 128.5 points per 100 possessions with a 62.3% true shooting mark across the season split and the halfcourt offense produced 98.4 points per 100.";
  const messages = [{ role: "assistant", content: [{ type: "text", text: prose }] }];
  for (const bad of [{}, { blocks: [] }, { blocks: [{ text: "short" }] }]) {
    const pick = salvageSubmissionSource(bad, messages);
    assert.ok(pick, `no salvage for ${JSON.stringify(Object.keys(bad))}`);
    assert.equal(pick.drafted, false, "draft claimed precedence with no valid draft");
    assert.ok(pick.submission.host_notes.some(note => note.includes("narration")));
    assert.ok(!(pick.submission.omitted ?? []).some(note => note.includes("narration")), "machinery notes stay out of user-facing omitted");
  }
});

test("prop: no draft and no prose yields nothing", () => {
  assert.equal(salvageSubmissionSource({}, []), undefined);
  assert.equal(salvageSubmissionSource({ blocks: [] }, [{ role: "user", content: [{ type: "text", text: "hi" }] }]), undefined);
});

test("prop: output is deterministic — identical inputs give deep-equal submissions", () => {
  fc.assert(fc.property(validDraftArb, draft => {
    const snapshot = { blocks: draft };
    assert.deepEqual(norm(salvageDraftSubmission(snapshot)), norm(salvageDraftSubmission(snapshot)));
  }));
});

test("prop: salvaged artifacts never exceed the cap of 4 and inputs are never mutated", () => {
  fc.assert(fc.property(validDraftArb, draft => {
    const artifacts = Array.from({ length: 8 }, (_, i) => ({ kind: "table", title: `t${i}`, columns: [{ key: "a", label: "a" }], rows: [[i]] }));
    const snapshot = { blocks: draft, artifacts };
    const before = JSON.stringify(snapshot);
    const sub = salvageDraftSubmission(snapshot);
    assert.equal(JSON.stringify(snapshot), before, "snapshot mutated");
    if (sub?.artifacts)
      assert.ok(sub.artifacts.length <= 4, `artifacts ${sub.artifacts.length} over cap`);
  }));
});
