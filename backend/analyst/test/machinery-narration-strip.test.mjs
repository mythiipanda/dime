import assert from "node:assert/strict";
import { test } from "node:test";
import { createSubmitAnswerTool, stripMachineryNarration, stripMachineryNarrationText, substantiveSubmissionBlocks } from "../dist/submit-tool.js";

const SCAFFOLD_SIGNATURES = [
    /uncovered[ \t]+sub-?questions?/i,
    /\*{1,3}omitted\b/i,
    /`(?:omitted|artifacts|blocks)`/,
    /\bsubmit_answer\b/,
    /[-*][ \t]+\[[ xX]\]/,
];

function assertClean(text, label) {
    for (const signature of SCAFFOLD_SIGNATURES)
        assert.equal(signature.test(text), false, `${label}: scaffold signature ${signature} survives in: ${text.slice(0, 200)}`);
}

test("kimi empty-omission echo bullet is stripped, content preserved", () => {
    const input = "The top 5 most-used five-man lineups with rank, team, players, GP, minutes, and net rating\n- **Omitted:** Empty (no uncovered sub-questions)";
    const out = stripMachineryNarrationText(input);
    assert.match(out, /top 5 most-used five-man lineups/);
    assertClean(out, "kimi-echo");
});

test("uncovered sub-questions heading section with checkbox scaffolding is stripped to end", () => {
    const input = "Time budget exhausted before retry with corrected column names could complete\n\n### Uncovered Sub-Questions\n- [ ] Unique box keys before joining (ATL-specific GAME_ID/PLAYER_ID list)\n- [ ] ATL box player-game count with FGA > 0";
    const out = stripMachineryNarrationText(input);
    assert.match(out, /Time budget exhausted/);
    assertClean(out, "checkbox-section");
    assert.equal(/Unique box keys/.test(out), false);
});

test("strip stops at the next heading — following real sections survive", () => {
    const input = "Answer body.\n\n### Omitted (Uncovered Sub-questions)\n- Synergy PPP across top 4 teams\n\n### Source Anchors\n- Top-4 NET_RATING rows";
    const out = stripMachineryNarrationText(input);
    assert.match(out, /Answer body/);
    assert.match(out, /Source Anchors/);
    assert.match(out, /Top-4 NET_RATING rows/);
    assert.equal(/Synergy PPP/.test(out), false);
});

test("bold inline uncovered sub-questions mid-paragraph is stripped", () => {
    const input = "Values to two decimals - interpret the comp set implications for Thompson's profile  **Uncovered Sub-questions** (due to data access gap): - z-score calculation across 2024-25 qualifier pool for all 8 metrics - Euclidean distance ranking";
    const out = stripMachineryNarrationText(input);
    assert.match(out, /Thompson's profile/);
    assertClean(out, "bold-inline");
});

test("submit_answer meta-narration sentences are stripped, adjacent prose survives", () => {
    const input = "The reconciliation table is verified. **Submitted** via `submit_answer` with the verified reconciliation table and `omitted` listing uncovered sub-questions. Every figure ties to the warehouse.";
    const out = stripMachineryNarrationText(input);
    assert.match(out, /reconciliation table is verified/);
    assert.match(out, /ties to the warehouse/);
    assertClean(out, "meta-narration");
});

test("no-sub-questions-uncovered declarations are stripped", () => {
    const input = "Two structured tables with source anchors.\n\nNo sub-questions remain uncovered.";
    const out = stripMachineryNarrationText(input);
    assert.match(out, /Two structured tables/);
    assertClean(out, "no-subq-declaration");
});

test("bare uncovered sub-questions lead-in without decoration is stripped", () => {
    const input = "The under-23 core ranking by PIE cannot be produced.\n\nUncovered sub-questions from the original request: (1) Full ranking of under-23 players by PIE";
    const out = stripMachineryNarrationText(input);
    assert.match(out, /cannot be produced/);
    assertClean(out, "bare-leadin");
});

test("clean prose with figures is byte-identical", () => {
    const input = "The Warriors sit $1,922,373 below the second apron.\n\n- Stephen Curry: 28.4 points per game\n- Jimmy Butler: 19.2 points per game\n\n**Verdict:** the trade is legal under the expanded matching band.";
    assert.equal(stripMachineryNarrationText(input), input);
});

test("horizontal rules trailing a stripped section do not leak", () => {
    const input = "Real answer content.\n\n---\n### Uncovered Sub-Questions (data unavailable)\n- per-zone FGA totals\n\n---";
    const out = stripMachineryNarrationText(input);
    assert.equal(/-{3,}/.test(out), false, `rule leaks: ${out}`);
    assertClean(out, "trailing-rule");
});

test("submission-level strip drops empty blocks but never empties the whole answer", () => {
    const allScaffold = { blocks: [{ text: "### Uncovered Sub-Questions\n- [ ] everything", anchors: [] }], omitted: [] };
    const result = stripMachineryNarration(allScaffold);
    assert.equal(result.submission, allScaffold, "all-scaffold submission must be returned unchanged");
    const mixed = { blocks: [{ text: "Real content with 28.4 points.", anchors: [] }, { text: "### Omitted (uncovered sub-questions)\n- debris", anchors: [] }], omitted: [] };
    const stripped = stripMachineryNarration(mixed);
    assert.equal(stripped.submission.blocks.length, 1);
    assert.match(stripped.submission.blocks[0].text, /28\.4 points/);
    assert.ok(stripped.strippedBlocks >= 1);
});

test("omitted-field documentation narration is stripped", () => {
    const input = "Share values could not be derived here due to warehouse access limitations. Those uncovered sub-questions are documented in the `omitted` field for future follow-up.";
    const out = stripMachineryNarrationText(input);
    assertClean(out, "omitted-doc");
    assert.match(out, /could not be derived/);
});

test("artifacts-array echo lines are stripped", () => {
    const input = "Verified counts below.\n\n- **Artifacts:** Empty array (no visual charts were possible without the underlying data)\n- **Omitted:** The five uncovered sub-questions";
    const out = stripMachineryNarrationText(input);
    assert.match(out, /Verified counts below/);
    assertClean(out, "artifacts-echo");
});

test("first-person submit-intent fragment is stripped, leaving the answer-shaped remainder", () => {
    const input = "I need to submit with the best information I have gathered so far.\n\nThe top unit by net rating is Dennis Schroder, Grayson Allen, Naz Reid, Ryan Kalkbrenner, and Sion James at +29.9.";
    const out = stripMachineryNarrationText(input);
    assert.equal(/I need to submit/.test(out), false);
    assert.match(out, /top unit by net rating/);
});

test("let-me-submit and wrap-up intent sentences are stripped", () => {
    const input = "Let me submit the final answer now. The Nets can create $48.1M in cap space. I will wrap up with the ledger attached.";
    const out = stripMachineryNarrationText(input);
    assert.match(out, /\$48\.1M/);
    assert.equal(/let me submit/i.test(out), false);
    assert.equal(/wrap up/i.test(out), false);
});

test("a pure narration fragment strips to empty — the answer is withheld, not emitted", () => {
    const input = "I need to submit with the best information I have gathered.";
    const out = stripMachineryNarrationText(input);
    assert.equal(out.trim(), "");
});

test("ordinary analysis with no submission intent survives untouched", () => {
    const input = "The Celtics generate 1.21 points per possession with Porzingis on the floor, a +6.2 differential.";
    const out = stripMachineryNarrationText(input);
    assert.equal(out, input);
});

test("d345 retrospective submission-status narration strips away completely", () => {
    const input = "The answer was already submitted successfully in the previous turn. The analysis covered: pick-and-roll coverages, rotation-player switching anchors, and the remaining defensive gaps.";
    assert.equal(stripMachineryNarrationText(input), "");
});

test("retrospective submission framing strips while the substantive evidence sentence survives", () => {
    const input = "The answer was already submitted successfully in the previous turn. The analysis covered: pick-and-roll coverages and rotation anchors. Golden State held opponents to 42 points in the audited fixture window, with the switching unit preserving that margin across the window.";
    const out = stripMachineryNarrationText(input);
    assert.equal(/already submitted/i.test(out), false);
    assert.equal(/analysis covered/i.test(out), false);
    assert.match(out, /42 points/);
});

test("coverage recaps carrying figures are still submission framing rather than evidence", () => {
    const input = "The analysis covered: 42 fixture rows, 3 rotation anchors, and 2 coverage counters.";
    assert.equal(stripMachineryNarrationText(input), "");
});

test("passive retrospective submission variants are recognized by their discourse structure", () => {
    const input = "The response had already been submitted in an earlier turn. The review included: switching anchors, pick-and-roll counters, and rotation context.";
    assert.equal(stripMachineryNarrationText(input), "");
});

test("an evidence-bearing clause embedded after retrospective submission framing survives the frame removal", () => {
    const input = "The answer was already submitted successfully, showing Golden State held opponents to 42 points in the audited fixture window.";
    assert.equal(stripMachineryNarrationText(input), "Golden State held opponents to 42 points in the audited fixture window.");
});

test("an evidence-bearing clause embedded after a coverage frame survives the frame removal", () => {
    const input = "The analysis covered: Golden State held opponents to 42 points in the audited fixture window.";
    assert.equal(stripMachineryNarrationText(input), "Golden State held opponents to 42 points in the audited fixture window.");
});

test("d347 prospective intent-only narration strips to empty — no shippable answer", () => {
    const input = "I'll walk through the Warriors' exact apron situation and trade constraints for 2026-27. Let me load the relevant cap and trade skills, then pull their current ledger.";
    assert.equal(stripMachineryNarrationText(input), "");
});

test("prospective intent preamble strips while the substantive evidence sentences survive", () => {
    const input = "Let me pull the ledger first. The Warriors hold $178.5M in committed salary for 2026-27, sitting $7.2M below the first apron, and they can absorb up to $12M in a trade without hard-cap violations.";
    const out = stripMachineryNarrationText(input);
    assert.equal(/let me pull/i.test(out), false);
    assert.match(out, /\$178\.5M in committed salary/);
    assert.match(out, /absorb up to \$12M/);
});

test("an evidence-bearing clause after an intent colon survives the frame removal", () => {
    const input = "Let me walk through the math: Golden State sits at $185M in payroll, which leaves them $7.2M below the first apron for 2026-27.";
    assert.equal(stripMachineryNarrationText(input), "Golden State sits at $185M in payroll, which leaves them $7.2M below the first apron for 2026-27.");
});

test("a figure-bearing clause before trailing intent narration is kept", () => {
    const input = "The Warriors sit $7.2M below the first apron, and I'll pull the exact ledger next.";
    assert.equal(stripMachineryNarrationText(input), "The Warriors sit $7.2M below the first apron");
});

test("plan announcement chains strip away completely", () => {
    const input = "I will check the cap sheet. Then I'll verify the apron math. Next I need to examine the trade exceptions.";
    assert.equal(stripMachineryNarrationText(input), "");
});

test("substantive forward-looking basketball content survives byte-identical", () => {
    const input = "Golden State can absorb $8M in incoming salary because they remain below the second apron. The trade is legal under the matching band, and the Warriors will hard-cap themselves at the first apron if they aggregate salaries.";
    assert.equal(stripMachineryNarrationText(input), input);
});

test("process-only intent verbs strip across the full verb set", () => {
    for (const sentence of [
        "I'll load the cap ledger.",
        "Let me check the apron math.",
        "I need to pull the trade machine output.",
        "Let me examine the exception ladder.",
        "I'm going to verify the matching band.",
        "I want to compile the salary rows.",
        "Let me dig into the apron breakdown.",
        "I should compare the two cap sheets.",
    ])
        assert.equal(stripMachineryNarrationText(sentence), "", `survives: ${sentence}`);
});

test("intent-only submission blocks yield no substantive blocks", () => {
    const submission = { blocks: [{ text: "I'll walk through the Warriors' apron situation. Let me load the cap skills.", anchors: [] }], omitted: [] };
    assert.equal(substantiveSubmissionBlocks(submission).length, 0);
});

test("mixed submission blocks keep the evidence block and drop the intent block", () => {
    const submission = { blocks: [
        { text: "Let me pull the ledger first.", anchors: [] },
        { text: "The Warriors hold $178.5M in committed salary for 2026-27.", anchors: [] },
    ], omitted: [] };
    const out = substantiveSubmissionBlocks(submission);
    assert.equal(out.length, 1);
    assert.match(out[0].text, /\$178\.5M/);
});

test("d355 omitted-count feedback plus coverage-delivery recap yields no shippable answer", () => {
    const input = "1 omitted part(s) recorded. The complete analysis with all SQL-verified figures and six structured table artifacts has been delivered.";
    assert.equal(stripMachineryNarrationText(input), "");
    const submission = { blocks: [{ text: input, anchors: [] }], omitted: [] };
    assert.equal(substantiveSubmissionBlocks(submission).length, 0);
});

test("d355 narration-only submit_answer rejects honestly instead of accepting", async () => {
    const input = "1 omitted part(s) recorded. The complete analysis with all SQL-verified figures and six structured table artifacts has been delivered.";
    const accepted = [];
    const tool = createSubmitAnswerTool(() => [], submission => accepted.push(submission));
    const result = await tool.execute("call-d355", { blocks: [{ text: input }] });
    assert.equal(accepted.length, 0);
    assert.match(result.content[0].text, /Not submitted/);
});

test("copied submit-tool feedback strips with the omission and coverage recap", () => {
    const input = "Answer submitted with 6 block(s). 1 omitted part(s) recorded. The complete analysis with all SQL-verified figures and six structured table artifacts has been delivered.";
    assert.equal(stripMachineryNarrationText(input), "");
    const submission = { blocks: [{ text: input, anchors: [] }], omitted: [] };
    assert.equal(substantiveSubmissionBlocks(submission).length, 0);
});

test("an omitted-count parenthetical after submission framing cannot survive as pseudo-evidence", () => {
    const input = "The answer was submitted (1 omitted part(s) recorded). The complete analysis with all SQL-verified figures and six structured table artifacts has been delivered.";
    assert.equal(stripMachineryNarrationText(input), "");
    const submission = { blocks: [{ text: input, anchors: [] }], omitted: [] };
    assert.equal(substantiveSubmissionBlocks(submission).length, 0);
});

test("omission feedback and retrospective delivery mutations strip the whole sentence unit", () => {
    for (const input of [
        "2 omitted parts recorded. The full breakdown with all source rows was completed.",
        "12 omitted part(s) recorded. The final evaluation is now complete.",
        "1 omitted part recorded. The entire workup had been finished.",
        "3 omitted parts recorded. Analysis has been delivered.",
        "One omitted part recorded. The complete analysis, including all SQL-verified figures and six structured table artifacts, has been delivered.",
    ])
        assert.equal(stripMachineryNarrationText(input), "", `survives: ${input}`);
});

test("a leading punctuation tail after stripping drops the block", () => {
    const input = "). Golden State held opponents to 42 points. The answer was submitted.";
    assert.equal(stripMachineryNarrationText(input), "");
});

test("a lowercase mid-sentence start after stripping drops the block", () => {
    const input = "and Golden State held opponents to 42 points. The answer was submitted.";
    assert.equal(stripMachineryNarrationText(input), "");
});

test("an unbalanced parenthesis tail left inside an extracted clause drops the block", () => {
    const input = "The answer was already submitted successfully, showing Golden State held opponents to 42 points in the audited fixture window).";
    assert.equal(stripMachineryNarrationText(input), "");
});

test("an unbalanced quote inside an extracted clause drops the block", () => {
    const input = "The answer was already submitted successfully, showing \"Golden State held opponents to 42 points in the audited fixture window.";
    assert.equal(stripMachineryNarrationText(input), "");
});

test("sentence-boundary stripping preserves substantive prose with complex punctuation intact", () => {
    const evidence = "Stephen Curry (6'2\") finished with 42 points — \"a ridiculous outlier,\" per the report — on 61.2% true shooting (e.g., transition and relocation).";
    const input = `The answer was already submitted successfully, showing ${evidence}`;
    assert.equal(stripMachineryNarrationText(input), evidence);
});

test("closing quotes and parentheses are consumed with the stripped sentence rather than left as tails", () => {
    const input = "(The answer was submitted with 1 omitted part(s) recorded.) Golden State held opponents to 42 points.";
    assert.equal(stripMachineryNarrationText(input), "Golden State held opponents to 42 points.");
});

test("the malformed d355 punctuation-tail shape still yields no shippable answer", () => {
    const input = "1 omitted part(s) recorded.\"). The complete analysis with all SQL-verified figures and six structured table artifacts has been delivered.";
    assert.equal(stripMachineryNarrationText(input), "");
    const submission = { blocks: [{ text: input, anchors: [] }], omitted: [] };
    assert.equal(substantiveSubmissionBlocks(submission).length, 0);
});

test("sentence stripping treats soft-wrapped prose as one sentence", () => {
    const input = "The answer was submitted with 1 omitted\npart(s) recorded. Golden State held opponents to 42 points.";
    assert.equal(stripMachineryNarrationText(input), "Golden State held opponents to 42 points.");
});

test("an evidence-bearing clause after delivery coverage framing survives the frame removal", () => {
    const input = "The complete analysis has been delivered: Golden State held opponents to 42 points in the audited fixture window.";
    assert.equal(stripMachineryNarrationText(input), "Golden State held opponents to 42 points in the audited fixture window.");
});

test("parenthetical submission narration strips as a clause while surrounding evidence survives", () => {
    for (const input of [
        "Golden State held opponents to 42 points (the answer was submitted).",
        "(The answer was submitted) Golden State held opponents to 42 points.",
        "(The answer was submitted). Golden State held opponents to 42 points.",
        "Golden State (the answer was submitted) held opponents to 42 points.",
    ])
        assert.equal(stripMachineryNarrationText(input), "Golden State held opponents to 42 points.", `wrong strip: ${input}`);
});

test("semicolon-separated submission narration strips as a clause while evidence survives", () => {
    const input = "Golden State held opponents to 42 points; the answer was submitted.";
    assert.equal(stripMachineryNarrationText(input), "Golden State held opponents to 42 points");
});

test("lowercase statistical bullet labels survive stripping adjacent narration", () => {
    const input = "The answer was submitted. Golden State held opponents to 42 points.\n- transition scoring: 18 points\n- Curry creation: 12 points";
    assert.equal(stripMachineryNarrationText(input), "Golden State held opponents to 42 points.\n- transition scoring: 18 points\n- Curry creation: 12 points");
});

test("basketball evaluative prose using complete as a predicate survives untouched", () => {
    const input = "The review of Golden State's season shows Curry was complete as a scorer, with 42 points across every scoring level.";
    assert.equal(stripMachineryNarrationText(input), input);
});

test("statistical artifacts as basketball evidence are not confused with structured answer artifacts", () => {
    const input = "The analysis covered: Small-sample artifacts were evident in Curry's 42-point lineup sample.";
    assert.equal(stripMachineryNarrationText(input), "Small-sample artifacts were evident in Curry's 42-point lineup sample.");
});

test("soft-wrapped lowercase continuations survive stripping adjacent narration", () => {
    const input = "The answer was submitted. Golden State held opponents to\ntheir lowest total of the season at 42 points.";
    assert.equal(stripMachineryNarrationText(input), "Golden State held opponents to\ntheir lowest total of the season at 42 points.");
});

test("d369 run_status machinery plus topic-label outline strips to no shippable answer", () => {
    const input = "The run_status confirms:\n- **submitted: true**\n- 29 tool calls made\n- 14 sources referenced\n- 96 seconds remaining on budget\n\n- Current cap position ($219.7M payroll, $10.7M over First Apron, $1.92M cushion)\n- Max contract tiers ($41.2M, $49.5M, $57.7M)\n- Trade matching options (Butler, Curry, or blocked aggregation)\n- Second Apron consequences and final verdict";
    assert.equal(stripMachineryNarrationText(input), "");
    const submission = { blocks: [{ text: input, anchors: [] }], omitted: [] };
    assert.equal(substantiveSubmissionBlocks(submission).length, 0);
});

test("topic-label outline bullets strip while substantive answer prose survives", () => {
    const input = "Golden State sits $1.9M below the second apron, so salary aggregation is the binding constraint.\n- Max contract tiers ($41.2M, $49.5M, $57.7M)";
    assert.equal(stripMachineryNarrationText(input), "Golden State sits $1.9M below the second apron, so salary aggregation is the binding constraint.");
});

test("answer-shaped statistical bullets are not topic-label fragments", () => {
    const input = "The Warriors sit $1,922,373 below the second apron.\n\n- Stephen Curry: 28.4 points per game\n- Jimmy Butler: 19.2 points per game";
    assert.equal(stripMachineryNarrationText(input), input);
});

test("narration-only validation fails before the pre-audit can emit acceptance", async () => {
    const input = "The run_status confirms:\n- **submitted: true**\n- 29 tool calls made\n\n- Current cap position ($219.7M payroll)\n- Max contract tiers ($41.2M)";
    let preAudits = 0;
    const accepted = [];
    const tool = createSubmitAnswerTool(() => [], submission => accepted.push(submission), () => {
        preAudits += 1;
        return null;
    });
    const result = await tool.execute("call-d369", { blocks: [{ text: input }] });
    assert.equal(preAudits, 0);
    assert.equal(accepted.length, 0);
    assert.match(result.content[0].text, /Not submitted/);
});
