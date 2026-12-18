import test from "node:test";
import assert from "node:assert/strict";
import { askClauses, auditAskCoverage } from "../dist/verify-ask-coverage.js";

test("manner-only verification directives are not asks — production rc5 case", () => {
    const clauses = askClauses("Is it true that the Nets are over the second apron this season? Confirm with exact figures.");
    assert.equal(clauses.length, 1);
    assert.ok(clauses[0].includes("Nets"));
});

test("content-bearing confirm clauses survive", () => {
    const clauses = askClauses("Confirm whether the Lakers can legally trade Austin Reaves this season.");
    assert.ok(clauses.some(c => c.includes("Lakers")), JSON.stringify(clauses));
});

test("verify-the-numbers style bare manner clauses drop", () => {
    const clauses = askClauses("What is the Warriors payroll? Verify the numbers.");
    assert.equal(clauses.length, 1);
});

test("manner clause with numeric or entity content survives", () => {
    const clauses = askClauses("Confirm the 2024-25 Celtics payroll against the second apron.");
    assert.ok(clauses.length >= 1 && clauses.some(c => c.includes("Celtics")), JSON.stringify(clauses));
});

test("brevity style instructions are not coverage requirements — 'answer briefly' never fatals", () => {
    const submission = { blocks: [{ type: "text", text: "The Celtics payroll is 204.5 million for 2026-27." }], artifacts: [] };
    assert.deepEqual(auditAskCoverage("What is the Celtics payroll? Answer briefly.", submission), []);
});

test("keep-it-short style directives are not coverage requirements", () => {
    const submission = { blocks: [{ type: "text", text: "The Celtics payroll is 204.5 million for 2026-27." }], artifacts: [] };
    for (const style of ["Keep it short.", "Keep it brief.", "Keep the answer short.", "Keep this concise.", "Keep it simple."])
        assert.deepEqual(auditAskCoverage(`What is the Celtics payroll? ${style}`, submission), [], style);
});

test("substantive keep asks survive — roster-retention questions are real asks", () => {
    const submission = { blocks: [{ type: "text", text: "The Celtics payroll is 204.5 million." }], artifacts: [] };
    assert.ok(auditAskCoverage("Which Celtics players can they keep under the second apron?", submission).length > 0);
});

test("plain-english / eli5 / bullet-points / beginner style directives never fatal", () => {
    const submission = { blocks: [{ type: "text", text: "The Celtics payroll is 204.5 million for 2026-27." }], artifacts: [] };
    for (const style of ["In plain English.", "Explain like I am five.", "ELI5.", "In bullet points.", "Quick answer.", "For a beginner."])
        assert.deepEqual(auditAskCoverage(`What is the Celtics payroll? ${style}`, submission), [], style);
});

test("entity-named asks survive the plain-english pattern — Alex English is a player", () => {
    const submission = { blocks: [{ type: "text", text: "The Celtics payroll is 204.5 million." }], artifacts: [] };
    assert.ok(auditAskCoverage("Did Alex English ever score 50 in a game?", submission).length > 0);
});

test("accuracy manner adjectives and gratitude/context filler never fatal", () => {
    const submission = { blocks: [{ type: "text", text: "Jokic leads at 31.2 points per game in 2026-27." }], artifacts: [] };
    for (const trail of ["Please be accurate.", "Be accurate.", "Please be precise.", "Be careful.", "Thanks in advance.", "Much appreciated.", "Asking for a friend.", "I need this for a meeting.", "It is for a piece I am writing."])
        assert.deepEqual(auditAskCoverage(`Who leads the league in scoring? ${trail}`, submission), [], trail);
});
