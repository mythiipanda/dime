import test from "node:test";
import assert from "node:assert/strict";
import { auditAnswerNumbers } from "../dist/verify-answer.js";
import { numbersClose, resolveMirrorValue, claimSupportedByEntries } from "../dist/verify-numeric.js";

function makeSourceRecord(ref, { rows = [], isError = false, error } = {}) {
    const result = error !== undefined ? { rows, error } : { rows };
    return {
        ref,
        callId: "call-" + ref,
        tool: "sql_exec",
        response: {
            content: [{ type: "text", text: JSON.stringify(result) }],
            structuredContent: result,
            isError
        }
    };
}

function auditText(text, rows) {
    return auditAnswerNumbers({ blocks: [{ text }], artifacts: [] }, [makeSourceRecord("src-1", { rows })]);
}

function rawList(audit) {
    return audit.unsupported.map(claim => claim.raw);
}

test("wrong-metric collision: a points figure attributed to rebounds is rejected", () => {
    const rows = [{ player: "Luka Doncic", pts: 33.9, reb: 8.1 }];
    const audit = auditText("Luka Doncic grabbed 33.9 rebounds per game this season.", rows);
    assert.ok(rawList(audit).includes("33.9"), "33.9 as rebounds must not verify off the pts column");
});

test("wrong-metric mutation proof: the same figure attributed to points verifies", () => {
    const rows = [{ player: "Luka Doncic", pts: 33.9, reb: 8.1 }];
    const audit = auditText("Luka Doncic scored 33.9 points per game this season.", rows);
    assert.ok(!rawList(audit).includes("33.9"), "33.9 as points verifies against the pts column");
});

test("wrong-entity collision: a figure from another player's row is rejected", () => {
    const rows = [
        { player: "Luka Doncic", ts_pct: 0.637 },
        { player: "LeBron James", ts_pct: 0.512 }
    ];
    const audit = auditText("Luka Doncic posted 51.2% true shooting this season.", rows);
    assert.ok(rawList(audit).includes("51.2%"), "51.2 belongs to LeBron's row, not Luka's");
});

test("wrong-entity mutation proof: the figure verifies for the correct entity", () => {
    const rows = [
        { player: "Luka Doncic", ts_pct: 0.637 },
        { player: "LeBron James", ts_pct: 0.512 }
    ];
    const audit = auditText("LeBron James posted 51.2% true shooting this season.", rows);
    assert.ok(!rawList(audit).includes("51.2%"));
});

test("wrong-unit scale collision: a bare small integer never verifies off a millions-scale salary", () => {
    const rows = [{ player: "Luka Doncic", salary: 72000000 }];
    const audit = auditText("Luka Doncic played 72 games this season.", rows);
    assert.ok(rawList(audit).includes("72"), "72 games must not verify against a 72,000,000 salary");
});

test("wrong-unit mutation proof: the money-bearing figure verifies against the same salary", () => {
    const rows = [{ player: "Luka Doncic", salary: 72000000, gp: 72 }];
    const audit = auditText("Luka Doncic earned $72M and played 72 games this season.", rows);
    assert.ok(!rawList(audit).includes("72"), "72 games verifies against gp verbatim");
    assert.ok(!rawList(audit).includes("$72M"), "$72M verifies through money suffix expansion");
});

test("bare-scale-shift: unit-less figures reject x1e3/x1e6 shifted evidence", () => {
    const entry = value => [{ value }];
    assert.equal(claimSupportedByEntries({ values: [19.5], raw: "19.5", context: "the figure 19.5" }, entry(19512195)), false);
    assert.equal(claimSupportedByEntries({ values: [76], raw: "76", context: "the figure 76" }, entry(76000)), false);
    assert.equal(claimSupportedByEntries({ values: [19.5], raw: "$19.5M", context: "the figure $19.5M" }, entry(19512195)), true, "money class keeps the suffix-shift tolerance");
    assert.equal(claimSupportedByEntries({ values: [63.7], raw: "63.7%", context: "the figure 63.7%" }, entry(0.637)), true, "percent class keeps the x100 tolerance");
    assert.equal(claimSupportedByEntries({ values: [33.9], raw: "33.9", context: "the figure 33.9" }, entry(33.9)), true, "exact-scale always matches");
});

test("scale classification is driven by the raw token's unit signal", () => {
    const entries = [{ value: 0.637 }];
    assert.equal(claimSupportedByEntries({ values: [63.7], raw: "63.7%", context: "a 63.7% figure" }, entries), true, "percent-bearing prose matches ratio-scale evidence");
    assert.equal(claimSupportedByEntries({ values: [63.7], raw: "63.7", context: "a 63.7 figure" }, entries), false, "bare prose never shifts x100");
    assert.equal(claimSupportedByEntries({ values: [63.7], raw: "$63.7", context: "a $63.7 figure" }, entries), false, "money prose only shifts by K/M/B magnitudes");
});

test("tolerance boundary: rounding within 0.051 absolute is one figure, beyond is not", () => {
    assert.equal(numbersClose(33.9, 33.95), true);
    assert.equal(numbersClose(33.9, 34.0), false);
    assert.equal(numbersClose(1000, 1001.5), true, "0.2 percent relative tolerance");
    assert.equal(numbersClose(1000, 1003), false);
});

test("comparator mutation proof: claims outside tolerance stay unsupported", () => {
    const rows = [{ player: "Luka Doncic", pts: 33.9 }];
    const near = auditText("Luka Doncic scored 33.95 points per game.", rows);
    assert.ok(!rawList(near).includes("33.95"), "within rounding tolerance");
    const far = auditText("Luka Doncic scored 34.1 points per game.", rows);
    assert.ok(rawList(far).includes("34.1"), "34.1 is outside tolerance and must be rejected");
});

test("percent encoding: ratio-scale evidence supports percent prose and vice versa", () => {
    const rows = [{ player: "Luka Doncic", ts_pct: 0.637 }];
    const audit = auditText("Luka Doncic posted 63.7% true shooting this season.", rows);
    assert.ok(!rawList(audit).includes("63.7%"), "the explicit num/100 expansion is a supported collision");
});

test("percent-conversion mutation: a tenfold-off percent figure is rejected", () => {
    const rows = [{ player: "Luka Doncic", ts_pct: 0.637 }];
    const audit = auditText("Luka Doncic posted 6.37% true shooting this season.", rows);
    assert.ok(rawList(audit).includes("6.37%"), "6.37% is a corrupt conversion of 0.637 and must not verify");
});

test("metric family extraction binds known columns and prose tokens", () => {
    const ptsEntry = [{ value: 33.9, key: "pts" }];
    assert.equal(claimSupportedByEntries({ values: [33.9], raw: "33.9", context: "he scored 33.9 points" }, ptsEntry), true, "the pts column backs a points-claiming context");
    assert.equal(claimSupportedByEntries({ values: [33.9], raw: "33.9", context: "he grabbed 33.9 rebounds" }, ptsEntry), false, "the pts column cannot back a rebounds-claiming context");
    const tsEntry = [{ value: 58.9, key: "ts_pct" }];
    assert.equal(claimSupportedByEntries({ values: [58.9], raw: "58.9", context: "his field goal percentage was 58.9" }, tsEntry), false, "true shooting columns cannot back a field-goal-percentage claim");
});

test("unbound claims stay supported: context without a metric family cannot be cross-metric rejected", () => {
    const entries = [{ value: 33.9, key: "pts", rowText: "Luka Doncic" }];
    assert.equal(claimSupportedByEntries({ values: [33.9], raw: "33.9", context: "the figure 33.9 appears here" }, entries), true);
});

test("unknown columns stay supported: cross-metric rejection requires both sides known", () => {
    const entries = [{ value: 33.9, key: "custom_metric_z", rowText: "Luka Doncic" }];
    assert.equal(claimSupportedByEntries({ values: [33.9], raw: "33.9", context: "33.9 rebounds" }, entries), true);
});

test("entityless evidence stays supported: entity binding needs the entity in evidence rows", () => {
    const entries = [{ value: 0.589, key: "ts_pct", rowText: "" }];
    assert.equal(claimSupportedByEntries({ values: [58.9, 0.589], raw: "58.9%", context: "Luka Doncic posted 58.9% true shooting" }, entries), true);
});

test("cross-metric mutation proof at the matcher level: known key family mismatch skips the entry", () => {
    const entries = [{ value: 33.9, key: "pts", rowText: "Luka Doncic" }];
    assert.equal(claimSupportedByEntries({ values: [33.9], raw: "33.9", context: "Luka Doncic grabbed 33.9 rebounds" }, entries), false);
});

test("resolveMirrorValue picks the verbatim scale coherent with sibling cells", () => {
    assert.equal(resolveMirrorValue([63.7, 0.637], [0.612, 0.598], true), 0.637, "ratio-scale column takes the ratio form");
    assert.equal(resolveMirrorValue([63.7, 0.637], [61.2, 59.8], true), 63.7, "percent-scale column takes the percent form");
    assert.equal(resolveMirrorValue([63.7, 0.637], [], true), 63.7, "empty column falls back to first verbatim deterministically");
});

test("resolveMirrorValue refuses wrong-scale injection for percent claims when conversion is not verbatim", () => {
    assert.equal(resolveMirrorValue([63.7], [0.612, 0.598], true), null, "injecting 63.7 into a ratio column is the 63.7 vs 0.637 regression");
    assert.equal(resolveMirrorValue([0.637], [61.2, 59.8], true), null, "injecting 0.637 into a percent column is the inverse regression");
    assert.equal(resolveMirrorValue([2.1], [0.8, 1.2], false), 2.1, "non-percent claims keep injecting at their own scale");
});

test("filter mutation proof: meta-context figures stay excluded while stat figures surface", () => {
    const rows = [{ player: "Luka Doncic", pts: 33.9 }];
    const stat = auditText("Luka Doncic scored 41.2 points per game.", rows);
    assert.ok(stat.unsupported_claims.join("\n").includes("41.2"), "the unsupported stat figure is reported");
    const meta = auditText("The run hit a 429 rate limit during retrieval and recovered.", rows);
    assert.ok(!meta.unsupported_claims.join("\n").includes("429"), "infrastructure figures are filtered out of unsupported_claims");
});

test("small-integer counts in cohort phrasing do not verify off shifted scale", () => {
    const rows = [{ player: "Luka Doncic", salary: 5000000, gp: 5 }];
    const audit = auditText("Luka Doncic played 5 games this season.", rows);
    assert.ok(!rawList(audit).includes("5"), "verbatim small integer verifies exactly");
    const shifted = auditAnswerNumbers(
        { blocks: [{ text: "Luka Doncic played 5 games this season." }], artifacts: [] },
        [makeSourceRecord("src-2", { rows: [{ player: "Luka Doncic", salary: 5000000 }] })]
    );
    assert.ok(rawList(shifted).includes("5"), "5 games must not verify off a 5,000,000 salary");
});
test("a total salary is pay, even when its SQL alias starts with the TO abbreviation", () => {
    const rows = [{ total_options_salary: 7818189 }];
    assert.equal(auditText("The combined contract salary is $7,818,189.", rows).unsupported.length, 0);
    assert.ok(auditText("The club had 7,818,189 turnovers.", rows).unsupported.length > 0);
    assert.ok(auditText("The club had 17 turnovers.", [{ total_points: 17 }]).unsupported.length > 0);
    for (const key of ["to", "TO_pct", "tov", "turnovers", "total_turnovers"]) {
        assert.equal(auditText("The club had 17 turnovers.", [{ [key]: 17 }]).unsupported.length, 0);
        assert.ok(auditText("The club scored 17 points.", [{ [key]: 17 }]).unsupported.length > 0);
    }
});
