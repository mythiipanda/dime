import test from "node:test";
import assert from "node:assert/strict";
import { composeNarrationBlocks } from "../dist/pi-execution.js";

test("prefers evidence-rich earlier analysis over thin final process narration", () => {
    const newestFirst = [
        "Now let me compose the final answer and call submit_answer with the verified results.",
        "Jokic leads the board at 18.5 net over 3200.2 possessions with a 42.1% three-point clip. Second is SGA at 9.6 net over 2800 possessions. The top five each cleared 2100 possessions logged with positive results.",
    ];
    const blocks = composeNarrationBlocks(newestFirst);
    assert.equal(blocks.length, 1);
    assert.match(blocks[0], /18\.5 net/);
    assert.doesNotMatch(blocks[0], /compose the final answer/);
});

test("composes multiple complementary evidence-rich turns chronologically", () => {
    const newestFirst = [
        "The protection analysis adds 8 protected 2027 firsts out of 30 total tracked picks league-wide, with specific protections carried in plain terms on each pick row.",
        "I will now run the final query to confirm the figures before composing the answer.",
        "The draft capital board shows OKC holding 13.5 expected value units across 11 picks in the next four drafts, the deepest stockpile in the league by that measure.",
    ];
    const blocks = composeNarrationBlocks(newestFirst);
    assert.equal(blocks.length, 2);
    assert.match(blocks[0], /13\.5 expected value/);
    assert.match(blocks[1], /8 protected 2027/);
});

test("dedupes a repeated text contained in a richer one", () => {
    const base = "The lineup posts a -33.5 net over 207.7 minutes with 0.887 points per possession allowed.";
    const newestFirst = [base, `${base} Further, the bench unit adds 12.4 net over 640.5 minutes.`];
    const blocks = composeNarrationBlocks(newestFirst);
    assert.equal(blocks.length, 1);
    assert.match(blocks[0], /12\.4 net/);
});

test("falls back to the newest text when nothing is substantive", () => {
    const newestFirst = ["short", "A longer narration without figures that still describes what happened across the run in plain terms for the reader here."];
    const blocks = composeNarrationBlocks(newestFirst);
    assert.equal(blocks.length, 1);
});

test("empty input yields no blocks", () => {
    assert.deepEqual(composeNarrationBlocks([]), []);
    assert.deepEqual(composeNarrationBlocks(["tiny"]), []);
});

test("total composition stays within the length cap", () => {
    const big = "The figure is 123.5 and repeats. ".repeat(200);
    const blocks = composeNarrationBlocks([big, big, big]);
    assert.ok(blocks.join("").length <= 8000);
});

test("machinery-dominated narration with embedded figures never composes — the demo dry-run failure shape", () => {
    const machinery = "Let me start by understanding the warehouse structure. I'll query the cap tables first. Now let me check the salary rows — the values 103247282 and 219763627 appear in the output. I need to verify these figures against the ledger. Let me continue examining the cap sheet data. I will run one more check on the totals.";
    const out = composeNarrationBlocks([machinery]);
    assert.deepEqual(out, [], "pure machinery narration renders nothing — honest failure beats a broken-looking answer");
});

test("declarative analysis with figures still composes when it dominates the text", () => {
    const answer = "Oklahoma City leads the league at 11.5 net rating across 3200 possessions. Denver follows at 9.1 over 2800 possessions. The gap widens in clutch minutes where the Thunder hold a 14.2 edge. Boston rounds out the top three at 8.7. These figures cover the full season-to-date window.";
    const out = composeNarrationBlocks([answer]);
    assert.equal(out.length, 1, "declarative answer-shaped narration survives");
});

test("d345 meta-submission narration never composes even when its recap carries figures", () => {
    const meta = "The answer was already submitted successfully in the previous turn. The analysis covered: 42 fixture rows, 3 rotation anchors, and 2 coverage counters, with the pick-and-roll breakdown summarized there.";
    assert.deepEqual(composeNarrationBlocks([meta]), []);
});

test("composition keeps the substantive evidence after removing retrospective submission framing", () => {
    const text = "The answer was already submitted successfully in the previous turn. The analysis covered: pick-and-roll coverages and rotation anchors. Golden State held opponents to 42 points in the audited fixture window, with 3 rotation anchors preserving that margin across 12 fixture possessions.";
    const out = composeNarrationBlocks([text]);
    assert.equal(out.length, 1);
    assert.match(out[0], /42 points/);
    assert.doesNotMatch(out[0], /already submitted|analysis covered/i);
});

test("d355-shaped omitted-count fragment and coverage recap composes no shippable answer", () => {
    const text = "1 omitted part(s) recorded.\"). The complete analysis with all SQL-verified figures and six structured table artifacts has been delivered.";
    assert.deepEqual(composeNarrationBlocks([text]), []);
});

test("d347-shaped intent-only narration composes no shippable answer", () => {
    const newestFirst = [
        "I'll walk through the Warriors' exact apron situation and trade constraints for 2026-27. Let me load the relevant cap and trade skills, then pull their current ledger.",
    ];
    assert.deepEqual(composeNarrationBlocks(newestFirst), []);
});

test("mixed intent preamble and evidence composes the evidence only", () => {
    const newestFirst = [
        "Let me pull the ledger first. The Warriors hold $178.5M in committed salary for 2026-27, sitting $7.2M below the first apron, and they can absorb up to $12M in a trade without hard-cap violations.",
    ];
    const blocks = composeNarrationBlocks(newestFirst);
    assert.equal(blocks.length, 1);
    assert.match(blocks[0], /\$178\.5M/);
    assert.doesNotMatch(blocks[0], /let me pull/i);
});

test("narration that is a json-encoded array-of-strings paste composes as clean prose", () => {
    const prose = "Jokic leads the board at 18.5 net over 3200.2 possessions with a 42.1% three-point clip. Second is SGA at 9.6 net over 2800 possessions, and the top five each cleared 2100 possessions logged.";
    const pasted = JSON.stringify([prose]);
    const blocks = composeNarrationBlocks([pasted]);
    assert.equal(blocks.length, 1);
    assert.match(blocks[0], /18\.5 net/);
    assert.ok(!blocks[0].startsWith("["), "bracket framing must not survive composition");
    assert.ok(!blocks[0].includes("\\n"), "literal escapes must not survive composition");
});
