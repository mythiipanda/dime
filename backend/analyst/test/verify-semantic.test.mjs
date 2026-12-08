import test from "node:test";
import assert from "node:assert/strict";
import { auditAnswerNumbers } from "../dist/verify-answer.js";
import { validateAnswerSubmission } from "../dist/submit-tool.js";
import { buildSemanticEvidenceIndex } from "../dist/semantic-evidence.js";

function makeSourceRecord(ref, result, tool = "sql_exec") {
    return {
        ref,
        callId: "call-" + ref,
        tool,
        response: {
            content: [{ type: "text", text: JSON.stringify(result) }],
            structuredContent: result,
            isError: false
        }
    };
}

function sourceLookup(...sources) {
    return ref => sources.find(source => source.ref === ref);
}

const capLedger = makeSourceRecord("cap-1", {
    rows: [{
        team: "MIA",
        payroll: 219763627,
        roster_payroll: 214763627,
        dead_money: 5000000,
        room_under_apron1: -10748627,
        room_under_apron2: 1922373
    }],
    columns: ["team", "payroll", "roster_payroll", "dead_money", "room_under_apron1", "room_under_apron2"],
    meta: {
        season: "2026-27",
        cap: 164961000,
        tax: 200428000,
        apron1: 209015000,
        apron2: 221686000
    }
}, "get_cap_ledger");

const forwardCapRoom = makeSourceRecord("cap-forward", {
    rows: [{
        TEAM: "MIA",
        CAP_SEASON: "2027-28",
        PROJECTED_CAP: 181457100,
        PROJECTED_TAX: 220470800,
        PROJECTED_APRON1: 229916500,
        PROJECTED_APRON2: 243854600,
        _season: "2026-27"
    }]
});

const capFrameSources = [capLedger, forwardCapRoom];

const capQuestion = "State Miami's exact payroll, first apron, second apron, and room relative to each apron for 2026-27.";

function capAudit(text, question = capQuestion, sources = [capLedger]) {
    return auditAnswerNumbers({ blocks: [{ text }], artifacts: [] }, sources, question);
}

test("d269-shaped figure-free cap answer hard-flags every retrieved demanded figure class", () => {
    const audit = capAudit("Miami is above the first apron but below the second apron, so its transaction flexibility is restricted.");
    assert.equal(audit.dropped_retrieved_figures.length, 5);
    const joined = audit.dropped_retrieved_figures.join("\n");
    for (const expected of ["$219,763,627", "$209,015,000", "$221,686,000", "$-10,748,627", "$1,922,373"])
        assert.ok(joined.includes(expected), expected);
    assert.equal(audit.unsupported_claims.length, audit.dropped_retrieved_figures.length);
    assert.ok(audit.unsupported_claims.every(flag => flag.startsWith("dropped_retrieved_figures:")));
});

test("partial amputation rejects only the omitted demanded apron class", () => {
    const audit = capAudit(
        "Miami payroll is $219,763,627 and the second apron is $221,686,000.",
        "State Miami's exact payroll, first apron, and second apron for 2026-27."
    );
    assert.equal(audit.dropped_retrieved_figures.length, 1);
    assert.ok(audit.dropped_retrieved_figures[0].includes("first apron"));
    assert.ok(!audit.dropped_retrieved_figures[0].includes("payroll —"));
    assert.ok(!audit.dropped_retrieved_figures[0].includes("second apron"));
});

test("complete exact cap answer passes including sign-conventional over-apron room", () => {
    const audit = capAudit("Miami payroll is $219,763,627. The first apron is $209,015,000 and the second apron is $221,686,000. Miami is $10,748,627 over the first apron and has $1,922,373 of room below the second apron.");
    assert.deepEqual(audit.dropped_retrieved_figures, []);
});

test("artifact payload satisfies demanded cap figures even when prose is terse", () => {
    const artifact = {
        kind: "table",
        title: "Miami 2026-27 cap position",
        columns: [
            { key: "measure", label: "Measure" },
            { key: "value", label: "Value", numeric: true }
        ],
        rows: [
            { measure: "Payroll", value: 219763627 },
            { measure: "First apron", value: 209015000 },
            { measure: "Second apron", value: 221686000 },
            { measure: "Room below first apron", value: -10748627 },
            { measure: "Room below second apron", value: 1922373 }
        ],
        sources: [{ ref: "cap-1" }]
    };
    const audit = auditAnswerNumbers({ blocks: [{ text: "The table carries the requested cap position." }], artifacts: [artifact] }, [capLedger], capQuestion);
    assert.deepEqual(audit.dropped_retrieved_figures, []);
});

test("qualitative explicit no-figures control does not fire", () => {
    const audit = capAudit("Miami faces meaningful restrictions without using exact figures.", "Explain qualitatively, without numbers, what Miami's apron posture means.");
    assert.deepEqual(audit.dropped_retrieved_figures, []);
});

test("unavailable-data control does not manufacture a dropped-figure rejection", () => {
    const audit = capAudit("The payroll data was unavailable.", capQuestion, []);
    assert.deepEqual(audit.dropped_retrieved_figures, []);
});

test("direction-only apron control does not demand the apron constants", () => {
    const audit = capAudit("Miami is over the first apron and under the second apron.", "Are the Heat over or under the first and second aprons?");
    assert.deepEqual(audit.dropped_retrieved_figures, []);
});

test("question-stipulated apron constants are not treated as retrieved figures demanded downstream", () => {
    const audit = capAudit(
        "Miami payroll is $219,763,627, so it sits in the first-apron band.",
        "Using First Apron = $208.1M and Second Apron = $221.2M, audit Miami's exact payroll tier for 2026-27."
    );
    assert.deepEqual(audit.dropped_retrieved_figures, []);
});

test("non-cap qualitative control does not fire", () => {
    const audit = capAudit("The answer explains the concept only.", "Explain the concept of a hard cap in qualitative terms.");
    assert.deepEqual(audit.dropped_retrieved_figures, []);
});

const lineupCount = makeSourceRecord("count-1", {
    rows: [{ lineup: "A" }, { lineup: "B" }],
    qualifying_rows: 17
});

test("explicit count demand flags a dropped strong count", () => {
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "Several lineups qualified at the minute floor." }], artifacts: [] },
        [lineupCount],
        "How many lineups qualified at the 120-minute floor?"
    );
    assert.equal(audit.dropped_retrieved_figures.length, 1);
    assert.ok(audit.dropped_retrieved_figures[0].includes("17"));
    assert.ok(audit.dropped_retrieved_figures[0].includes("explicit count"));
});

test("explicit count exact integer and number word both satisfy the count figure", () => {
    for (const text of ["17 lineups qualified.", "Seventeen lineups qualified."]) {
        const audit = auditAnswerNumbers(
            { blocks: [{ text }], artifacts: [] },
            [lineupCount],
            "How many lineups qualified at the 120-minute floor?"
        );
        assert.deepEqual(audit.dropped_retrieved_figures, []);
    }
});

test("generic small count prose remains outside unsupported numeric enforcement", () => {
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "He appeared in 7 games and hit 4 threes." }], artifacts: [] },
        [makeSourceRecord("misc-1", { rows: [{ player: "A" }] })],
        "Summarize the performance."
    );
    assert.deepEqual(audit.unsupported_claims, []);
});

test("mutated selected exact-copy artifact cell rejects", () => {
    const source = makeSourceRecord("stats-1", { rows: [{ player: "Luka Doncic", pts: 33.9, season: 2026 }] });
    const artifact = {
        kind: "table",
        title: "2025-26 scoring leaders",
        columns: [
            { key: "player", label: "Player" },
            { key: "pts", label: "PTS", numeric: true }
        ],
        rows: [["Luka Doncic", 34.1]],
        sources: [{ ref: "stats-1", rows: [0], columns: ["player", "pts"] }]
    };
    assert.throws(
        () => validateAnswerSubmission({ blocks: [{ text: "Leader table." }], artifacts: [artifact] }, sourceLookup(source)),
        /mutated exact-copy leaderboard cells|column 'pts' carries 34\.1/
    );
});

test("matching selected exact-copy artifact cell passes", () => {
    const source = makeSourceRecord("stats-1", { rows: [{ player: "Luka Doncic", pts: 33.9, season: 2026 }] });
    const artifact = {
        kind: "table",
        title: "2025-26 scoring leaders",
        columns: [
            { key: "player", label: "Player" },
            { key: "pts", label: "PTS", numeric: true }
        ],
        rows: [["Luka Doncic", 33.9]],
        sources: [{ ref: "stats-1", rows: [0], columns: ["player", "pts"] }]
    };
    const out = validateAnswerSubmission({ blocks: [{ text: "Leader table." }], artifacts: [artifact] }, sourceLookup(source));
    assert.equal(out.artifacts.length, 1);
});

test("swapped first and second apron labels reject even though both literals exist in evidence", () => {
    const artifact = {
        kind: "table",
        title: "Miami 2026-27 cap position",
        columns: [
            { key: "measure", label: "Measure" },
            { key: "value", label: "Value", numeric: true }
        ],
        rows: [
            { measure: "First apron", value: 221686000 },
            { measure: "Second apron", value: 209015000 }
        ],
        sources: [{ ref: "cap-1" }]
    };
    assert.throws(
        () => validateAnswerSubmission({ blocks: [{ text: "Cap table." }], artifacts: [artifact] }, sourceLookup(capLedger)),
        /swapped apron lines/
    );
});

test("correct canonical cap-line artifact passes", () => {
    const artifact = {
        kind: "table",
        title: "Miami 2026-27 cap position",
        columns: [
            { key: "measure", label: "Measure" },
            { key: "value", label: "Value", numeric: true }
        ],
        rows: [
            { measure: "Payroll", value: 219763627 },
            { measure: "First apron", value: 209015000 },
            { measure: "Second apron", value: 221686000 },
            { measure: "Room below second apron", value: 1922373 }
        ],
        sources: [{ ref: "cap-1" }]
    };
    const out = validateAnswerSubmission({ blocks: [{ text: "Cap table." }], artifacts: [artifact] }, sourceLookup(capLedger));
    assert.equal(out.artifacts.length, 1);
});

test("wrong-season leaderboard copy rejects when the literal only matches a different season", () => {
    const source = makeSourceRecord("seasons-1", {
        rows: [
            { player: "Luka Doncic", pts: 33.9, season: 2026 },
            { player: "Luka Doncic", pts: 31.1, season: 2027 }
        ]
    });
    const artifact = {
        kind: "table",
        title: "2026-27 scoring leaders",
        columns: [
            { key: "player", label: "Player" },
            { key: "pts", label: "PTS", numeric: true }
        ],
        rows: [["Luka Doncic", 33.9]],
        sources: [{ ref: "seasons-1" }]
    };
    assert.throws(
        () => validateAnswerSubmission({ blocks: [{ text: "Leader table." }], artifacts: [artifact] }, sourceLookup(source)),
        /different season/
    );
});

test("undeclared million-dollar unit scaling rejects while declared USD millions passes", () => {
    const undeclared = {
        kind: "table",
        title: "Miami 2026-27 cap position",
        columns: [
            { key: "measure", label: "Measure" },
            { key: "value", label: "Value", numeric: true }
        ],
        rows: [{ measure: "First apron", value: 209.015 }],
        sources: [{ ref: "cap-1" }]
    };
    assert.throws(
        () => validateAnswerSubmission({ blocks: [{ text: "Cap table." }], artifacts: [undeclared] }, sourceLookup(capLedger)),
        /undeclared million-dollar scaling/
    );
    const declared = {
        ...undeclared,
        columns: [
            { key: "measure", label: "Measure" },
            { key: "value", label: "Value ($M)", numeric: true }
        ]
    };
    const out = validateAnswerSubmission({ blocks: [{ text: "Cap table." }], artifacts: [declared] }, sourceLookup(capLedger));
    assert.equal(out.artifacts.length, 1);
    const rawDollarsInMillionsColumn = {
        ...declared,
        rows: [{ measure: "First apron", value: 209015000 }]
    };
    assert.throws(
        () => validateAnswerSubmission({ blocks: [{ text: "Cap table." }], artifacts: [rawDollarsInMillionsColumn] }, sourceLookup(capLedger)),
        /undeclared million-dollar scaling|semantic artifact evidence/
    );
});

test("percent conversion is unit-aware and only accepts declared percent presentation", () => {
    const source = makeSourceRecord("pct-1", { rows: [{ player: "Luka Doncic", ts_pct: 0.637, season: 2026 }] });
    const columns = percentLabel => [
        { key: "player", label: "Player" },
        { key: "ts_pct", label: percentLabel, numeric: true }
    ];
    const artifact = (label, value) => ({
        kind: "table",
        title: "2025-26 shooting",
        columns: columns(label),
        rows: [["Luka Doncic", value]],
        sources: [{ ref: "pct-1", rows: [0], columns: ["player", "ts_pct"] }]
    });
    assert.equal(validateAnswerSubmission({ blocks: [{ text: "Shooting." }], artifacts: [artifact("TS%", 63.7)] }, sourceLookup(source)).artifacts.length, 1);
    assert.equal(validateAnswerSubmission({ blocks: [{ text: "Shooting." }], artifacts: [artifact("TS%", 0.637)] }, sourceLookup(source)).artifacts.length, 1);
    assert.throws(
        () => validateAnswerSubmission({ blocks: [{ text: "Shooting." }], artifacts: [artifact("TS", 63.7)] }, sourceLookup(source)),
        /column 'ts_pct'/
    );
});

test("mutated compare leaderboard row rejects and exact compare row passes", () => {
    const source = makeSourceRecord("compare-1", {
        rows: [
            { player: "Luka Doncic", pts: 33.9, season: 2026 },
            { player: "Shai Gilgeous-Alexander", pts: 31.4, season: 2026 }
        ]
    });
    const compare = value => ({
        kind: "compare",
        title: "2025-26 scoring comparison",
        aName: "Luka Doncic",
        bName: "Shai Gilgeous-Alexander",
        rows: [{ label: "PTS", a: value, b: 31.4 }],
        sources: [{ ref: "compare-1" }]
    });
    assert.equal(validateAnswerSubmission({ blocks: [{ text: "Comparison." }], artifacts: [compare(33.9)] }, sourceLookup(source)).artifacts.length, 1);
    assert.throws(
        () => validateAnswerSubmission({ blocks: [{ text: "Comparison." }], artifacts: [compare(33.8)] }, sourceLookup(source)),
        /compare row 0/
    );
});

test("wrong-season cap literal rejects even when the artifact season is explicit", () => {
    const artifact = {
        kind: "table",
        title: "Miami 2026-27 cap position",
        columns: [
            { key: "measure", label: "Measure" },
            { key: "value", label: "Value", numeric: true }
        ],
        rows: [{ measure: "First apron", value: 195945000 }],
        sources: [{ ref: "cap-old" }]
    };
    const oldCap = makeSourceRecord("cap-old", {
        rows: [{ team: "MIA", payroll: 190000000 }],
        meta: { season: "2025-26", apron1: 195945000, apron2: 207824000 }
    }, "get_cap_ledger");
    assert.throws(
        () => validateAnswerSubmission({ blocks: [{ text: "Cap table." }], artifacts: [artifact] }, sourceLookup(oldCap)),
        /different season/
    );
});

test("cap-frame evidence indexes semantic season fields ahead of provenance season", () => {
    const endYearSource = makeSourceRecord("cap-history-endyear", {
        rows: [{
            season: 2027,
            salary_cap: 164961000,
            luxury_tax: 200428000,
            apron_1: 209015000,
            apron_2: 221686000,
            _season: "2025-26"
        }]
    });
    const endYearFigures = buildSemanticEvidenceIndex([endYearSource]).capFigures.filter(figure => figure.canonicalLine === true);
    assert.deepEqual(Object.fromEntries(endYearFigures.map(figure => [figure.kind, [figure.season, figure.value]])), {
        cap: ["2026-27", 164961000],
        tax: ["2026-27", 200428000],
        apron1: ["2026-27", 209015000],
        apron2: ["2026-27", 221686000]
    });
    const forwardFigure = buildSemanticEvidenceIndex(capFrameSources).capFigures.find(figure => figure.ref === "cap-forward" && figure.kind === "apron1" && figure.canonicalLine === true);
    assert.equal(forwardFigure?.season, "2027-28");
    assert.equal(forwardFigure?.value, 229916500);
});

test("d332-shaped prose wrong-season first-apron frame rejects against the season-keyed warehouse line", () => {
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "Miami payroll is $219,763,627. For 2026-27, the first apron is $229.9165M." }], artifacts: [] },
        capFrameSources,
        capQuestion
    );
    const flags = audit.season_misalignments.filter(flag => flag.startsWith("cap-frame wrong season:"));
    assert.equal(flags.length, 1);
    assert.ok(flags[0].includes("first apron as $229.9165M for 2026-27"));
    assert.ok(flags[0].includes("warehouse first apron for 2026-27 is $209,015,000"));
    assert.ok(flags[0].includes("matches the 2027-28 line"));
    assert.ok(!audit.season_misalignments.some(flag => flag.startsWith("cap-frame wrong role:")));
});

test("bare cap wrong-season citation rejects against the season-keyed warehouse cap", () => {
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "For 2026-27, the cap is $181.4571M." }], artifacts: [] },
        capFrameSources,
        capQuestion
    );
    const flags = audit.season_misalignments.filter(flag => flag.startsWith("cap-frame wrong season:"));
    assert.equal(flags.length, 1);
    assert.ok(flags[0].includes("salary cap as $181.4571M for 2026-27"));
    assert.ok(flags[0].includes("warehouse salary cap for 2026-27 is $164,961,000"));
    assert.ok(flags[0].includes("matches the 2027-28 line"));
});

test("correct season-keyed cap constants in prose produce no cap-frame semantic flags", () => {
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "For 2026-27, the salary cap is $164.961M, the tax line is $200.428M, the first apron is $209.015M, and the second apron is $221.686M." }], artifacts: [] },
        capFrameSources,
        capQuestion
    );
    assert.deepEqual(audit.season_misalignments.filter(flag => flag.startsWith("cap-frame")), []);
});

test("wrong-season cap constant in a table artifact rejects during verify-answer audit", () => {
    const artifact = {
        kind: "table",
        title: "Miami 2026-27 cap position",
        columns: [
            { key: "measure", label: "Measure" },
            { key: "value", label: "Value", numeric: true }
        ],
        rows: [{ measure: "First apron", value: 229916500 }]
    };
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "Miami's 2026-27 cap frame is in the table." }], artifacts: [artifact] },
        capFrameSources,
        capQuestion
    );
    const flags = audit.season_misalignments.filter(flag => flag.startsWith("cap-frame wrong season:"));
    assert.equal(flags.length, 1);
    assert.ok(flags[0].includes("$229,916,500 for 2026-27"));
    assert.ok(flags[0].includes("matches the 2027-28 line"));
});

test("correct-season cap constant in a table artifact passes verify-answer audit", () => {
    const artifact = {
        kind: "table",
        title: "Miami 2026-27 cap position",
        columns: [
            { key: "measure", label: "Measure" },
            { key: "value", label: "Value", numeric: true }
        ],
        rows: [{ measure: "First apron", value: 209015000 }]
    };
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "Miami's 2026-27 cap frame is in the table." }], artifacts: [artifact] },
        capFrameSources,
        capQuestion
    );
    assert.deepEqual(audit.season_misalignments.filter(flag => flag.startsWith("cap-frame")), []);
});

test("wrong-role cap-frame constant rejects even when the amount is correct for the same season", () => {
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "For 2026-27, the first apron is $221.686M." }], artifacts: [] },
        capFrameSources,
        capQuestion
    );
    const flags = audit.season_misalignments.filter(flag => flag.startsWith("cap-frame wrong role:"));
    assert.equal(flags.length, 1);
    assert.ok(flags[0].includes("labels $221.686M as the 2026-27 first apron"));
    assert.ok(flags[0].includes("warehouse second apron for 2026-27"));
    assert.ok(flags[0].includes("warehouse first apron is $209,015,000"));
});

test("season-keyed cap constant mismatch rejects even without a wrong-season or wrong-role twin", () => {
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "For 2026-27, the first apron is $210.015M." }], artifacts: [] },
        capFrameSources,
        capQuestion
    );
    const flags = audit.season_misalignments.filter(flag => flag.startsWith("cap-frame wrong constant:"));
    assert.equal(flags.length, 1);
    assert.ok(flags[0].includes("first apron as $210.015M for 2026-27"));
    assert.ok(flags[0].includes("warehouse first apron for 2026-27 is $209,015,000"));
});

test("question-stipulated cap constants stay outside warehouse season-frame enforcement", () => {
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "Using the stipulated 2026-27 lines, the first apron is $208.1M and Miami payroll is $219,763,627." }], artifacts: [] },
        [capLedger],
        "Using First Apron = $208.1M and Second Apron = $221.2M, audit Miami's exact payroll tier for 2026-27."
    );
    assert.deepEqual(audit.season_misalignments.filter(flag => flag.startsWith("cap-frame")), []);
});

test("a wrong cap constant in a non-stipulating question does not excuse the answer", () => {
    const audit = auditAnswerNumbers(
        { blocks: [{ text: "Yes, the 2026-27 first apron is $229.9165M." }], artifacts: [] },
        capFrameSources,
        "Is the 2026-27 first apron really $229.9165M?"
    );
    const flags = audit.season_misalignments.filter(flag => flag.startsWith("cap-frame wrong season:"));
    assert.equal(flags.length, 1);
});

test("ambiguous multi-season prose and apron-distance prose stay outside fatal cap-frame validation", () => {
    for (const text of [
        "Across 2026-27 and 2027-28, the first apron is $229.9165M.",
        "For 2026-27, Miami is $10.748627M over the first apron.",
        "For 2026-27, a 25% maximum under the salary cap is $41.24025M."
    ]) {
        const audit = auditAnswerNumbers(
            { blocks: [{ text }], artifacts: [] },
            capFrameSources,
            capQuestion
        );
        assert.deepEqual(audit.season_misalignments.filter(flag => flag.startsWith("cap-frame")), [], text);
    }
});

test("precision corpus of genuine evidence-backed artifacts has zero false positives", () => {
    const stats = makeSourceRecord("corpus-stats", {
        rows: [
            { player: "Luka Doncic", pts: 33.9, ts_pct: 0.637, season: 2026 },
            { player: "Shai Gilgeous-Alexander", pts: 31.4, ts_pct: 0.621, season: 2026 }
        ]
    });
    const validArtifacts = [
        {
            kind: "table",
            title: "2025-26 scoring leaders",
            columns: [
                { key: "player", label: "Player" },
                { key: "pts", label: "PTS", numeric: true }
            ],
            rows: [["Luka Doncic", 33.9], ["Shai Gilgeous-Alexander", 31.4]],
            sources: [{ ref: "corpus-stats", rows: [0, 1], columns: ["player", "pts"] }]
        },
        {
            kind: "table",
            title: "2025-26 shooting",
            columns: [
                { key: "player", label: "Player" },
                { key: "ts_pct", label: "TS%", numeric: true }
            ],
            rows: [["Luka Doncic", 63.7], ["Shai Gilgeous-Alexander", 62.1]],
            sources: [{ ref: "corpus-stats", rows: [0, 1], columns: ["player", "ts_pct"] }]
        },
        {
            kind: "table",
            title: "Miami 2026-27 cap position",
            columns: [
                { key: "measure", label: "Measure" },
                { key: "value", label: "Value", numeric: true }
            ],
            rows: [
                { measure: "Payroll", value: 219763627 },
                { measure: "First apron", value: 209015000 },
                { measure: "Second apron", value: 221686000 },
                { measure: "Room below second apron", value: 1922373 }
            ],
            sources: [{ ref: "cap-1" }]
        },
        {
            kind: "table",
            title: "Miami 2026-27 cap position",
            columns: [
                { key: "measure", label: "Measure" },
                { key: "value", label: "Value ($M)", numeric: true }
            ],
            rows: [
                { measure: "Payroll", value: 219.763627 },
                { measure: "First apron", value: 209.015 },
                { measure: "Second apron", value: 221.686 }
            ],
            sources: [{ ref: "cap-1" }]
        },
        {
            kind: "compare",
            title: "2025-26 scoring comparison",
            aName: "Luka Doncic",
            bName: "Shai Gilgeous-Alexander",
            rows: [{ label: "PTS", a: 33.9, b: 31.4 }],
            sources: [{ ref: "corpus-stats" }]
        }
    ];
    let falsePositives = 0;
    const failures = [];
    for (const artifact of validArtifacts) {
        try {
            validateAnswerSubmission({ blocks: [{ text: "Evidence-backed table." }], artifacts: [artifact] }, sourceLookup(stats, capLedger));
        }
        catch (error) {
            falsePositives += 1;
            failures.push(String(error instanceof Error ? error.message : error));
        }
    }
    assert.equal(falsePositives, 0, failures.join("\n"));
});
