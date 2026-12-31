import assert from "node:assert/strict";
import { test } from "node:test";
import fc from "fast-check";
import { auditAnswerNumbers, auditAskCoverage, createVerifyAnswerNumbersTool } from "./dist/verify-answer.js";

function makeSourceRecord(ref, { rows = [], isError = false, error, ...rest } = {}) {
  const result = error !== undefined ? { rows, error, ...rest } : { rows, ...rest };
  return {
    ref,
    callId: "call-" + ref,
    tool: "sql_exec",
    response: {
      content: [{ type: "text", text: JSON.stringify(result) }],
      structuredContent: result,
      isError,
    },
  };
}

test("auditAnswerNumbers matches supported literals across units and flags unsupported claims", () => {
  const sources = [
    makeSourceRecord("src-1", {
      rows: [{ player: "Luka Doncic", pts: 33.9, ts_pct: 0.637, salary: 19512195, gp: 76 }],
    }),
    makeSourceRecord("failed", { rows: [{ pts: 9999 }], isError: true, error: "bad query" }),
  ];
  const audit = auditAnswerNumbers(
    {
      blocks: [
        {
          text: "Luka Doncic averaged 33.9 points on 63.7% true shooting in 2025-26. Salary was $19.51M over 76 games, with 9999 rebounds.",
        },
      ],
      artifacts: [
        {
          kind: "compare",
          title: "Compare",
          aName: "Luka Doncic",
          bName: "Other Player",
          rows: [{ label: "Points", a: 33.9, b: 41.2 }],
        },
      ],
    },
    sources
  );
  const unsupported = audit.unsupported.map((claim) => claim.raw);
  assert.ok(audit.checked > 0);
  assert.ok(audit.supported > 0);
  assert.ok(unsupported.includes("9999"));
  assert.ok(unsupported.includes("41.2"));
  assert.equal(unsupported.includes("33.9"), false);
  assert.equal(unsupported.includes("63.7%"), false);
  assert.equal(unsupported.includes("$19.51M"), false);
  assert.equal(unsupported.includes("76"), false);
  assert.equal(audit.evidence_count > 0, true);
});

test("saved dashboard pins count only for the requested dashboard and matching table", async () => {
  const source = makeSourceRecord("pay", { rows: [{ salary: 5150000 }] });
  const dashboard = { hasPins: true, hasTable: true };
  async function verify(question, saved, text = "The payroll total is $5,150,000.") {
    const tool = createVerifyAnswerNumbersTool(() => [source], question, undefined, saved);
    const result = await tool.execute("check", { blocks: [{ text }] });
    return result.details;
  }
  const missing = async (question, saved) => (await verify(question, saved)).no_artifacts_on_artifact_ask;
  assert.deepEqual(await missing("Create a dashboard."), ["artifact"]);
  assert.deepEqual(await missing("Create a dashboard.", { hasPins: false, hasTable: false }), ["artifact"]);
  assert.deepEqual(await missing("Create a dashboard with a table.", dashboard), []);
  assert.deepEqual(await missing("Create a dashboard with a table.", { hasPins: true, hasTable: false }), ["table"]);
  assert.deepEqual(await missing("Save the dashboard and show a table in chat.", dashboard), ["table"]);
  assert.deepEqual(await missing("Show a table.", dashboard), ["table"]);
  assert.deepEqual(await missing("Make a dashboard with a table and a chart.", dashboard), ["chart"]);
  const wrong = await verify("Create a dashboard.", dashboard, "The payroll total is $8,400,000.");
  assert.ok(wrong.unsupported.length > 0);
});

test("createVerifyAnswerNumbersTool returns a JSON audit without submitting", async () => {
  const source = makeSourceRecord("src-1", { rows: [{ pts: 30.5 }] });
  const tool = createVerifyAnswerNumbersTool(() => [source]);
  const result = await tool.execute("call-1", {
    blocks: [{ text: "The player scored 30.5 points and 12.3 assists." }],
  });
  const audit = JSON.parse(result.content[0].text);
  assert.equal(audit.checked > 0, true);
  assert.deepEqual(audit.unsupported.map((claim) => claim.raw), ["12.3"]);
  assert.equal(result.details.unsupported.length, 1);
});

test("auditAnswerNumbers does not flag question-echoed thresholds as missing_in_artifacts", () => {
  const sources = [
    makeSourceRecord("src-1", {
      rows: [
        { player: "Jimmy Butler III", ftm: 359, fta: 416, minutes: 1744.63, points: 1116 },
        { player: "Bam Adebayo", ftm: 283, fta: 354, minutes: 2142.58, points: 1197 },
      ],
    }),
  ];
  const audit = auditAnswerNumbers(
    {
      blocks: [
        {
          text: "Qualifying thresholds: >=500 minutes and >=50 FTA. Ranked by FTA descending: Jimmy Butler III 416 FTA, Bam Adebayo 354 FTA.",
        },
      ],
      artifacts: [
        {
          kind: "table",
          title: "MIA Foul-Line Workload Shortlist",
          columns: [{ key: "player" }, { key: "fta" }],
          rows: [
            { player: "Jimmy Butler III", fta: 416 },
            { player: "Bam Adebayo", fta: 354 },
          ],
        },
      ],
    },
    sources,
    "Retain >=500 minutes and >=50 FTA; return the top five by FTA."
  );
  assert.equal(audit.missing_in_artifacts.length, 0);
});

test("auditAnswerNumbers still flags supported prose figures absent from artifacts", () => {
  const sources = [
    makeSourceRecord("src-1", {
      rows: [{ player: "Jimmy Butler III", ftm: 359, fta: 416 }],
    }),
  ];
  const audit = auditAnswerNumbers(
    {
      blocks: [{ text: "Jimmy Butler III attempted 416 free throws and made 359." }],
      artifacts: [
        {
          kind: "table",
          title: "FTA leaders",
          columns: [{ key: "player" }, { key: "fta" }],
          rows: [{ player: "Jimmy Butler III", fta: 416 }],
        },
      ],
    },
    sources,
    "Who led the team in free throws?"
  );
  assert.equal(audit.missing_in_artifacts.length, 1);
  assert.equal(audit.missing_in_artifacts[0].raw, "359");
});

test("auditAnswerNumbers covers derived aggregates from artifact rows", () => {
  const sources = [
    makeSourceRecord("src-1", {
      rows: [
        { unit: "A", min: 337, poss: 310, net_rating: 19.4 },
        { unit: "B", min: 120, poss: 105, net_rating: -13.4 },
        { unit: "C", min: 98, poss: 90, net_rating: 8.2 },
        { unit: "D", min: 40, poss: 36, net_rating: 2.1 },
        { unit: "E", min: 20, poss: 18, net_rating: -1.0 },
        { unit: "F", min: 15, poss: 14, net_rating: 4.0 },
      ],
    }),
  ];
  const audit = auditAnswerNumbers(
    {
      blocks: [
        {
          text: "6 qualifying units combined for 630 minutes. The possession-weighted average net rating across them is 3.16. The top unit's 337 minutes set the pace.",
        },
      ],
      artifacts: [
        {
          kind: "table",
          title: "MIL top units",
          columns: [{ key: "unit" }, { key: "min" }, { key: "poss" }, { key: "net_rating" }],
          rows: [
            { unit: "A", min: 337, poss: 310, net_rating: 19.4 },
            { unit: "B", min: 120, poss: 105, net_rating: -13.4 },
            { unit: "C", min: 98, poss: 90, net_rating: 8.2 },
            { unit: "D", min: 40, poss: 36, net_rating: 2.1 },
            { unit: "E", min: 20, poss: 18, net_rating: -1.0 },
            { unit: "F", min: 15, poss: 14, net_rating: 4.0 },
          ],
        },
      ],
    },
    sources,
    "How many units qualify, what are their combined minutes, and the possession-weighted net?"
  );
  assert.equal(audit.missing_in_artifacts.length, 0, JSON.stringify(audit.missing_in_artifacts.map(c => c.raw)));
});

test("auditAnswerNumbers still flags headline figures not derivable from artifacts", () => {
  const sources = [
    makeSourceRecord("src-1", {
      rows: [{ pool_size: 104 }, { unit: "A", min: 337, pts: 52.3 }, { unit: "B", min: 120 }, { unit: "C", min: 98 }],
    }),
  ];
  const audit = auditAnswerNumbers(
    {
      blocks: [{ text: "104 lineups qualified for the pool; the top unit averaged 52.3 points." }],
      artifacts: [
        {
          kind: "table",
          title: "Top units",
          columns: [{ key: "unit" }, { key: "min" }],
          rows: [
            { unit: "A", min: 337 },
            { unit: "B", min: 120 },
            { unit: "C", min: 98 },
          ],
        },
      ],
    },
    sources,
    "How many lineups qualify and which played most?"
  );
  assert.equal(audit.missing_in_artifacts.length, 1);
  assert.equal(audit.missing_in_artifacts[0].raw, "52.3");
});

test("auditAnswerNumbers does not flag qualifying-cohort counts as missing_in_artifacts", () => {
  const sources = [
    makeSourceRecord("src-1", {
      rows: [
        { lineup: "A", min: 200, def_rating: 93.2 },
        { lineup: "B", min: 190, def_rating: 93.6 },
        { lineup: "C", min: 180, def_rating: 94.9 },
        { lineup: "D", min: 170, def_rating: 99.6 },
        { lineup: "E", min: 160, def_rating: 100.0 },
        { qualifying_rows: 71 },
      ],
    }),
  ];
  const audit = auditAnswerNumbers(
    {
      blocks: [
        {
          text: "**71 lineups** met the 120-minute floor. The best defensive unit posted a 93.2 defensive rating, ahead of 93.6 and 94.9.",
        },
      ],
      artifacts: [
        {
          kind: "table",
          title: "Top-5 defensive lineups",
          columns: [{ key: "lineup" }, { key: "min" }, { key: "def_rating" }],
          rows: [
            { lineup: "A", min: 200, def_rating: 93.2 },
            { lineup: "B", min: 190, def_rating: 93.6 },
            { lineup: "C", min: 180, def_rating: 94.9 },
            { lineup: "D", min: 170, def_rating: 99.6 },
            { lineup: "E", min: 160, def_rating: 100.0 },
          ],
        },
      ],
    },
    sources,
    "Top five defensive lineups at the 120-minute floor; how many lineups qualified?"
  );
  const raws = audit.missing_in_artifacts.map(c => c.raw);
  assert.equal(raws.includes("71"), false, JSON.stringify(raws));
});

test("provenance ref UUID digits do not become numeric claims", () => {
    const sources = [
        makeSourceRecord("src-1", { rows: [{ player: "A", possessions: 4592, off_rtg: 110.2 }] }),
    ];
    const audit = auditAnswerNumbers(
        {
            blocks: [
                {
                    text: "Lineup A posted a 110.2 offensive rating over 4,592 possessions. *Source: silver_stints (ref: f95f94db-4a14-4592-90a9-219a75ce9d3)*",
                },
            ],
            artifacts: [],
        },
        sources,
    );
    const unsupported = audit.unsupported_claims ?? [];
    assert(!unsupported.some(c => c.startsWith("4592") || c.includes("90a9")),
        `ref-uuid digits leaked into claims: ${unsupported.join(" | ")}`);
});

test("derived column totals over evidence rows are supported, wrong totals still flagged", () => {
    const sources = [
        makeSourceRecord("src-1", {
            rows: [
                { player: "A", possessions: 4800, points: 5100 },
                { player: "B", possessions: 5121, points: 5300 },
                { player: "C", possessions: 4300, points: 4900 },
            ],
        }),
    ];
    const audit = auditAnswerNumbers(
        {
            blocks: [
                {
                    text: "The trio shared 14,221 total possessions, averaging 4,740.3 each, with a spread of 821 between the highest and lowest workload. They combined for 15,999 points.",
                },
            ],
            artifacts: [],
        },
        sources,
    );
    const unsupported = audit.unsupported.map((claim) => claim.raw);
    assert.equal(unsupported.includes("14,221"), false, JSON.stringify(unsupported));
    assert.equal(unsupported.includes("821"), false, JSON.stringify(unsupported));
    assert.ok(unsupported.includes("15,999"), JSON.stringify(unsupported));
});

test("tiebreak instruction clauses are not uncovered asks", () => {
    const sources = [
        makeSourceRecord("src-1", {
            rows: [
                { lineup: "A", min: 940, net_rating: 3.3 },
                { lineup: "B", min: 714, net_rating: 3.2 },
            ],
        }),
    ];
    const audit = auditAnswerNumbers(
        {
            blocks: [
                {
                    text: "The most-used five-man unit was the Knicks group at 940 minutes with a +3.3 net rating, ahead of the Timberwolves unit at 714 minutes and +3.2.",
                },
            ],
            artifacts: [],
        },
        sources,
        "Which five-man units did coaches lean on hardest in 2024-25? Rank the league's five-man lineups by total minutes in the regular season and give me the top 5 — the five names, team, minutes, and net rating for each. Ties go to the higher net rating."
    );
    assert(!audit.uncovered_asks.some(c => /ties go/i.test(c)), JSON.stringify(audit.uncovered_asks));
});

test("content clauses sharing a sentence prefix with tiebreak phrasing still audit", () => {
    const sources = [makeSourceRecord("src-1", { rows: [{ pts: 30.5 }] })];
    const audit = auditAnswerNumbers(
        {
            blocks: [{ text: "Nothing relevant here." }],
            artifacts: [],
        },
        sources,
        "Rank the league's five-man lineups by total minutes and give the top 5 with names, team, minutes, and net rating. Ties go to the higher net rating."
    );
    assert.equal(audit.uncovered_asks.length, 1, JSON.stringify(audit.uncovered_asks));
});

test("standalone formatting directives are not uncovered asks, embedded ones keep coverage", () => {
    const sources = [makeSourceRecord("src-1", { rows: [{ player: "A", pts: 30.5, gp: 70 }] })];
    const audit = auditAnswerNumbers(
        {
            blocks: [{ text: "A scored 30.5 per game across 70 appearances, leading the pool." }],
            artifacts: [],
        },
        sources,
        "Who leads the league in scoring? Give me the top 5 with points per game and games played. One-line take."
    );
    assert(!audit.uncovered_asks.some(c => /one-line take/i.test(c)), JSON.stringify(audit.uncovered_asks));
    const embedded = auditAnswerNumbers(
        {
            blocks: [{ text: "A scored 30.1 per game across 70 appearances." }],
            artifacts: [],
        },
        sources,
        "Top 5 with scoring average, made free throws per game and the share, plus how big the pool is and a one-line take on who headlines the list."
    );
    assert.equal(embedded.uncovered_asks.length, 1, JSON.stringify(embedded.uncovered_asks));
});
test("apron walkthrough coverage passes without the procedural verb echo", () => {
  const question = "Can the Warriors afford to trade for a max-salary player this season? Walk me through their exact apron situation.";
  const input = {
    blocks: [{
      text: "The Warriors can trade for a max-salary player this season only by matching salary. Step one: payroll is $219,763,627, above the first apron. Step two: the second apron leaves only $1,922,373 of room. Step three: the incoming max salary must fit those constraints.",
    }],
    artifacts: [],
  };
  assert.equal(input.blocks[0].text.toLowerCase().includes("walk"), false);
  assert.deepEqual(auditAskCoverage(question, input), []);
});

test("figure lists and incidental procedural echoes do not cover the apron walkthrough", () => {
  const question = "Can the Warriors afford to trade for a max-salary player this season? Walk me through their exact apron situation.";
  const clause = "Walk me through their exact apron situation.";
  const figuresOnly = {
    blocks: [{ text: "Figures only: $219,763,627 payroll; $209,015,000 as the first line; $1,922,373 of room. Salary math for a player this season means trade filler is required." }],
    artifacts: [],
  };
  assert.deepEqual(auditAskCoverage(question, figuresOnly), [clause]);
  const incidental = {
    blocks: [{ text: "A walk in the park is not the issue: salary, trade, player, and season figures are $219,763,627 and $1,922,373." }],
    artifacts: [],
  };
  assert.deepEqual(auditAskCoverage(question, incidental), [clause]);
});

test("caps digit and proper noun fallback coverage remains intact", () => {
  const gswQuestion = "Did GSW win in 2024-25?";
  assert.deepEqual(auditAskCoverage(gswQuestion, { blocks: [{ text: "GSW won 48 games in 2024-25." }], artifacts: [] }), []);
  assert.equal(auditAskCoverage(gswQuestion, { blocks: [{ text: "The team won 48 games." }], artifacts: [] }).length, 1);
  const properQuestion = "Did Luka Doncic win MVP?";
  assert.deepEqual(auditAskCoverage(properQuestion, { blocks: [{ text: "Luka Doncic finished behind the MVP winner." }], artifacts: [] }), []);
  assert.equal(auditAskCoverage(properQuestion, { blocks: [{ text: "He finished second in voting." }], artifacts: [] }).length, 1);
});

test("substance coverage accepts direct inflectional variants", () => {
  assert.deepEqual(auditAskCoverage("Who led scoring?", { blocks: [{ text: "Luka Doncic led all scorers with 33.9 points per game." }], artifacts: [] }), []);
  assert.deepEqual(auditAskCoverage("Explain the salary matching constraints.", { blocks: [{ text: "The matched amount must fit within the applicable margin." }], artifacts: [] }), []);
});

test("numeric constraints remain binding alongside lowercase substance anchors", () => {
  const question = "Who were the 5 leading scorers?";
  assert.equal(auditAskCoverage(question, { blocks: [{ text: "Luka Doncic and Shai Gilgeous-Alexander were the leading scorers." }], artifacts: [] }).length, 1);
  assert.deepEqual(auditAskCoverage(question, { blocks: [{ text: "The 5 leading scorers were Luka Doncic and Shai Gilgeous-Alexander." }], artifacts: [] }), []);
});

test("d369 fragment shape passes substance coverage while fragment coherence remains separate", () => {
  const question = "Can the Warriors afford to trade for a max-salary player this season? Walk me through their exact apron situation.";
  const fragment = "The run_status confirms:\n- submitted: true\n- 29 tool calls made\n- 14 sources referenced\n- 96 seconds remaining on budget\n\n- Current cap position ($219.7M payroll, $10.7M over First Apron, $1.92M cushion)\n- Max contract tiers ($41.2M, $49.5M, $57.7M)\n- Trade matching options (Butler, Curry, or blocked aggregation)\n- Second Apron consequences and final verdict";
  assert.deepEqual(auditAskCoverage(question, { blocks: [{ text: fragment }], artifacts: [] }), []);
});

test("anchor-driven ask coverage is deterministic", () => {
  fc.assert(fc.property(fc.string({ maxLength: 300 }), text => {
    const question = `Explain the apron. ${text}`;
    const input = { blocks: [{ text }], artifacts: [] };
    assert.deepEqual(auditAskCoverage(question, input), auditAskCoverage(question, input));
  }));
});

test("lowercase cap substance nouns become anchors", () => {
  const walkthrough = "Walk me through their exact apron situation.";
  const empty = { blocks: [], artifacts: [] };
  assert.deepEqual(auditAskCoverage(walkthrough, empty), [walkthrough]);
  assert.deepEqual(auditAskCoverage(walkthrough, { blocks: [{ text: "apron" }], artifacts: [] }), []);
  assert.deepEqual(auditAskCoverage(walkthrough, { blocks: [{ text: "walk" }], artifacts: [] }), [walkthrough]);
  for (const token of ["apron", "payroll", "cushion", "matching", "salary", "tier", "contract"]) {
    const clause = `Explain the ${token}.`;
    assert.deepEqual(auditAskCoverage(clause, empty), [clause], `${token} did not become an anchor`);
    assert.deepEqual(auditAskCoverage(clause, { blocks: [{ text: `The ${token} is covered.` }], artifacts: [] }), [], `${token} did not cover its clause`);
  }
});

test("procedural and framing stopwords never become anchors", () => {
  const word = fc.constantFrom("walk", "walkthrough", "tell", "explain", "describe", "break", "down", "step", "exact", "exactly", "situation", "me", "us", "their", "its", "this", "that", "these", "those", "through", "just", "simply", "delve");
  fc.assert(fc.property(word, fc.boolean(), (token, uppercase) => {
    const surface = uppercase ? token[0].toUpperCase() + token.slice(1) : token;
    const question = `Please ${surface} me through this exact situation.`;
    assert.deepEqual(auditAskCoverage(question, { blocks: [], artifacts: [] }), [], `${token} became enforceable`);
  }));
});

test("procedural-only clauses are never enforced", () => {
  fc.assert(fc.property(
    fc.constantFrom("walk", "tell", "explain", "describe"),
    fc.constantFrom("exact", "exactly"),
    fc.constantFrom("situation", "situations"),
    fc.string({ maxLength: 300 }),
    (verb, adverb, noun, answer) => {
      const question = `Please ${verb} me ${adverb} through this ${noun}.`;
      assert.deepEqual(auditAskCoverage(question, { blocks: [{ text: answer }], artifacts: [] }), []);
    }
  ));
});

test("missing_in_artifacts does not flag rank ordinals derivable from artifact row positions", () => {
  const src = makeSourceRecord("s1", { rows: [{ player: "A", pts: 30 }, { player: "B", pts: 25 }, { player: "C", pts: 20 }, { player: "D", pts: 18 }, { player: "E", pts: 15 }] });
  const artifact = { kind: "table", title: "T", columns: [{ key: "player", label: "Player" }, { key: "pts", label: "Pts" }], rows: [["A", 30], ["B", 25], ["C", 20], ["D", 18], ["E", 15]] };
  const submission = { blocks: [{ text: "C ranks 3rd with 20 points." }], artifacts: [artifact] };
  const audit = auditAnswerNumbers(submission, [src]);
  const flagged = (audit.missing_in_artifacts ?? []).filter(c => String(c.raw).includes("3"));
  assert.equal(flagged.length, 0);
});

test("unsupported_claims carries machine-actionable deficit and fix fields", () => {
  const sources = [makeSourceRecord("src-1", { rows: [{ pts: 30.5 }] })];
  const audit = auditAnswerNumbers(
    { blocks: [{ text: "efficiency dropped 45.3% in the second half" }] },
    sources
  );
  assert.equal(audit.unsupported_claims.length, 1);
  const flag = audit.unsupported_claims[0];
  assert.ok(flag.includes("deficit:not-in-tool-results"), flag);
  assert.ok(flag.includes("fix:drop-claim"), flag);
  assert.ok(flag.includes("45.3%"), flag);
});

test("wrong-value candidate fires only under the three-condition guard", () => {
  const sources = [makeSourceRecord("src-1", { rows: [{ rating: 100.0 }] })];
  const audit = auditAnswerNumbers(
    { blocks: [{ text: "the lineup posted a 115.0 offensive rating" }] },
    sources
  );
  assert.equal(audit.unsupported_claims.length, 1);
  const flag = audit.unsupported_claims[0];
  assert.ok(flag.includes("deficit:wrong-value-candidate"), flag);
  assert.ok(flag.includes("fix:recompute-in-sql"), flag);
  assert.ok(!flag.includes("100"), "no specific candidate value is suggested — the gaslighting vector measured at a >=21% false-positive floor in nightly33/34");
  assert.ok(flag.includes("a different figure in this metric family"), flag);
});

test("wrong-value degrades to drop-claim when two candidates share the band", () => {
  const sources = [makeSourceRecord("src-1", { rows: [{ rating: 100.0, other_rating: 103.0 }] })];
  const audit = auditAnswerNumbers(
    { blocks: [{ text: "the lineup posted a 115.0 offensive rating" }] },
    sources
  );
  const flag = audit.unsupported_claims[0] ?? "";
  assert.ok(flag.includes("deficit:not-in-tool-results"), flag);
  assert.ok(!flag.includes("wrong-value-candidate"), flag);
});

test("artifact derived-field hint names the field and the evidence-credit boundary", () => {
  const sources = [makeSourceRecord("src-blend", { rows: [{ board_rank: 27, pts: 22.7, gp: 10 }] })];
  const audit = auditAnswerNumbers(
    {
      blocks: [{ text: "Synthetic composite board." }],
      artifacts: [{
        kind: "table",
        title: "Blend",
        columns: [{ key: "blend_score", label: "Blend Score", numeric: true }],
        rows: [{ blend_score: 81.818 }]
      }]
    },
    sources
  );
  const flag = audit.unsupported_claims.find(item => item.includes("blend_score")) ?? "";
  assert.ok(flag.includes("artifact field 'blend_score'"), flag);
  assert.ok(flag.includes("component inputs alone do not count"), flag);
  assert.ok(flag.includes("materialize the exact result under that name"), flag);
});

test("artifact derived-field hint also bounds a wrong-value artifact rejection", () => {
  const sources = [makeSourceRecord("src-wrong-artifact", { rows: [{ blend_input: 100 }] })];
  const audit = auditAnswerNumbers(
    {
      blocks: [{ text: "Synthetic composite board." }],
      artifacts: [{
        kind: "table",
        title: "Blend",
        columns: [{ key: "blend_score", label: "Blend Score", numeric: true }],
        rows: [{ blend_score: 92.424 }]
      }]
    },
    sources
  );
  const flag = audit.unsupported_claims.find(item => item.includes("blend_score")) ?? "";
  assert.ok(flag.includes("deficit:wrong-value-candidate"), flag);
  assert.ok(flag.includes("artifact field 'blend_score'"), flag);
});

test("repeated rows in one artifact field carry the derivation hint only once", () => {
  const sources = [makeSourceRecord("src-repeat-blend", { rows: [{ board_rank: 27, pts: 22.7, gp: 10 }] })];
  const audit = auditAnswerNumbers(
    {
      blocks: [{ text: "Synthetic composite board." }],
      artifacts: [{
        kind: "table",
        title: "Blend",
        columns: [{ key: "blend_score", label: "Blend Score", numeric: true }],
        rows: [{ blend_score: 81.818 }, { blend_score: 87.879 }]
      }]
    },
    sources
  );
  const artifactFlags = audit.unsupported_claims.filter(item => item.includes("blend_score"));
  assert.equal(artifactFlags.filter(item => item.includes("artifact field 'blend_score'")).length, 1, artifactFlags.join("\n"));
});

test("artifact hint fails open when the figure is verbatim evidence under another metric", () => {
  const sources = [makeSourceRecord("src-other-metric", { rows: [{ reb: 81.818 }] })];
  const audit = auditAnswerNumbers(
    {
      blocks: [{ text: "Synthetic metric mismatch." }],
      artifacts: [{
        kind: "table",
        title: "Mismatch",
        columns: [{ key: "pts", label: "Points", numeric: true }],
        rows: [{ pts: 81.818 }]
      }]
    },
    sources
  );
  const flag = audit.unsupported_claims.find(item => item.includes("artifacts[0].rows[0].pts")) ?? "";
  assert.ok(flag.includes("deficit:not-in-tool-results"), flag);
  assert.ok(!flag.includes("artifact field 'pts'"), flag);
});

test("non-artifact unsupported figures fail open to the legacy recovery wording", () => {
  const sources = [makeSourceRecord("src-plain", { rows: [{ pts: 30.5 }] })];
  const audit = auditAnswerNumbers(
    { blocks: [{ text: "efficiency fell 45.3% in the fixture." }] },
    sources
  );
  const flag = audit.unsupported_claims[0] ?? "";
  assert.ok(flag.includes("recompute it in sql_exec or delete it from the text"), flag);
  assert.ok(!flag.includes("artifact field '"), flag);
});

test("artifact derived-field hints stay bounded for long field names", () => {
  const key = `blend_${"x".repeat(180)}`;
  const sources = [makeSourceRecord("src-long-field", { rows: [{ board_rank: 27, pts: 22.7, gp: 10 }] })];
  const audit = auditAnswerNumbers(
    {
      blocks: [{ text: "Synthetic composite board." }],
      artifacts: [{
        kind: "table",
        title: "Blend",
        columns: [{ key, label: "Blend Score", numeric: true }],
        rows: [{ [key]: 81.818 }]
      }]
    },
    sources
  );
  const flag = audit.unsupported_claims.find(item => item.includes("artifact field 'blend_")) ?? "";
  assert.ok(flag.length < 520, flag);
  assert.ok(!flag.includes(key), flag);
});

test("repeated magnitudes dedupe into one flag", () => {
  const sources = [makeSourceRecord("src-1", { rows: [{ pts: 30.5 }] })];
  const audit = auditAnswerNumbers(
    {
      blocks: [
        { text: "efficiency fell 45.3% in the first half. Later, efficiency fell 45.3% in the second half too." },
      ],
    },
    sources
  );
  const matching = audit.unsupported_claims.filter(flag => flag.includes("45.3%"));
  assert.equal(matching.length, 1);
});

test("limitation challenge fires on a false surrender with table+season contradiction", async () => {
  const { auditLimitationClaims } = await import("./dist/verify-answer.js");
  const inventory = {
    tables: {
      silver_hist_shots: { seasons: { "2022-23": 231293, "2024-25": 233904 } },
      silver_shots: { seasons: { "2025-26": 39056 } },
    },
  };
  const submission = {
    blocks: [{
      text: "The analysis cannot be executed because MIA 2022-23 regular season shot-level data does not exist in the warehouse.",
    }],
  };
  const challenges = auditLimitationClaims(submission, inventory);
  assert.equal(challenges.length, 1);
  assert.equal(challenges[0].table, "silver_hist_shots");
  assert.equal(challenges[0].season, "2022-23");
  assert.equal(challenges[0].kind, "absence");
  assert.ok(challenges[0].rows > 0);
});

test("limitation challenge stays silent when the gap is genuine", async () => {
  const { auditLimitationClaims } = await import("./dist/verify-answer.js");
  const inventory = {
    tables: {
      silver_hist_shots: { seasons: { "2022-23": 231293 } },
    },
  };
  const submission = {
    blocks: [{
      text: "Shot-level data for the 2005-06 season is not available in the warehouse, so the analysis cannot be completed from warehouse data.",
    }],
  };
  assert.equal(auditLimitationClaims(submission, inventory).length, 0);
});

test("limitation challenge stays silent on sufficiency hedges and proxy-delivered caveats", async () => {
  const { auditLimitationClaims } = await import("./dist/verify-answer.js");
  const inventory = {
    tables: {
      silver_hist_shots: { seasons: { "2024-25": 233904 } },
    },
  };
  const hedge = {
    blocks: [{
      text: "The 2024-25 sample is a small sample so shot-level confidence is limited.",
    }],
  };
  assert.equal(auditLimitationClaims(hedge, inventory).length, 0);
  const proxy = {
    blocks: [{
      text: "Tracking data is not available in the warehouse for 2024-25; using shot-level data as a proxy instead.",
    }],
  };
  assert.equal(auditLimitationClaims(proxy, inventory).length, 0);
});

test("limitation challenge fires on narrow-coverage claims contradicted by other seasons", async () => {
  const { auditLimitationClaims } = await import("./dist/verify-answer.js");
  const inventory = {
    tables: {
      silver_hist_gamelogs: { seasons: { "2021-22": 2634, "2023-24": 2624, "2025-26": 900 } },
    },
  };
  const submission = {
    blocks: [{
      text: "The warehouse source silver_hist_gamelogs contains game-level data for the 2025-26 season only.",
    }],
  };
  const challenges = auditLimitationClaims(submission, inventory);
  assert.equal(challenges.length, 1);
  assert.equal(challenges[0].kind, "coverage");
  assert.equal(challenges[0].table, "silver_hist_gamelogs");
});

test("limitation challenge returns nothing without an inventory snapshot", async () => {
  const { auditLimitationClaims } = await import("./dist/verify-answer.js");
  const submission = {
    blocks: [{
      text: "Shot-level data for 2024-25 does not exist in the warehouse.",
    }],
  };
  assert.equal(auditLimitationClaims(submission, null).length, 0);
});

test("limitation challenge advisory names the table, season, rowcount and _season encoding", async () => {
  const { limitationChallengeAdvisory } = await import("./dist/verify-answer.js");
  const text = limitationChallengeAdvisory({ claim: "x", table: "silver_hist_shots", season: "2024-25", rows: 233904, kind: "absence" });
  assert.ok(text.includes("silver_hist_shots"));
  assert.ok(text.includes("2024-25"));
  assert.ok(text.includes("233,904"));
  assert.ok(text.includes("_season"));
});

test("auditAnswerNumbers does not accept web-sourced numbers as numeric evidence", () => {
  const webSource = {
    ref: "web-1",
    callId: "call-web-1",
    tool: "web_fetch",
    response: {
      content: [{ type: "text", text: JSON.stringify({ rows: [{ player: "Victor Wembanyama", pts: 24.3, blk: 3.8 }] }) }],
      structuredContent: { rows: [{ player: "Victor Wembanyama", pts: 24.3, blk: 3.8 }] },
      isError: false,
    },
  };
  const audit = auditAnswerNumbers(
    { blocks: [{ text: "Wembanyama averaged 24.3 points and 3.8 blocks per game." }] },
    [webSource],
    "How many points and blocks per game did Wembanyama average this season?"
  );
  const unsupported = audit.unsupported.map((claim) => claim.raw);
  assert.ok(unsupported.includes("24.3"));
  assert.ok(unsupported.includes("3.8"));
});

test("auditAnswerNumbers keeps warehouse evidence authoritative when web mirrors it", () => {
  const warehouse = makeSourceRecord("src-1", { rows: [{ player: "Victor Wembanyama", pts: 24.3 }] });
  const webSource = {
    ref: "web-1",
    callId: "call-web-1",
    tool: "web_search",
    response: {
      content: [{ type: "text", text: JSON.stringify({ rows: [{ pts: 24.3, blk: 3.8 }] }) }],
      structuredContent: { rows: [{ pts: 24.3, blk: 3.8 }] },
      isError: false,
    },
  };
  const audit = auditAnswerNumbers(
    { blocks: [{ text: "Wembanyama averaged 24.3 points and 3.8 blocks per game." }] },
    [warehouse, webSource],
    "How many points and blocks per game did Wembanyama average this season?"
  );
  const unsupported = audit.unsupported.map((claim) => claim.raw);
  assert.equal(unsupported.includes("24.3"), false);
  assert.ok(unsupported.includes("3.8"));
});

test("auditAnswerNumbers still accepts web evidence for news asks the warehouse doesn't cover", () => {
  const webSource = {
    ref: "web-1",
    callId: "call-web-1",
    tool: "web_fetch",
    response: {
      content: [{ type: "text", text: JSON.stringify({ rows: [{ status: "out", weeks: 4, games_missed: 12 }] }) }],
      structuredContent: { rows: [{ status: "out", weeks: 4, games_missed: 12 }] },
      isError: false,
    },
  };
  const audit = auditAnswerNumbers(
    { blocks: [{ text: "Wembanyama is expected to miss 4 weeks, roughly 12 games." }] },
    [webSource],
    "What's the latest injury news on Wembanyama?"
  );
  assert.equal(audit.unsupported.length, 0);
});

test("auditAnswerNumbers accepts web evidence for trade-rumor asks", () => {
  const webSource = {
    ref: "web-1",
    callId: "call-web-1",
    tool: "web_search",
    response: {
      content: [{ type: "text", text: JSON.stringify({ rows: [{ picks: 2, salary_millions: 41.5 }] }) }],
      structuredContent: { rows: [{ picks: 2, salary_millions: 41.5 }] },
      isError: false,
    },
  };
  const audit = auditAnswerNumbers(
    { blocks: [{ text: "The rumored deal sends out 2 first-round picks for a $41.5M salary." }] },
    [webSource],
    "What trade rumors are circulating around the Lakers this week?"
  );
  assert.equal(audit.unsupported.length, 0);
});

test("isDataAsk precision table — positive and negative example asks", async () => {
  const { isDataAsk } = await import("./dist/verify-answer.js");
  const positives = [
    ["stat metric", "Who led the league in true shooting percentage in 2024-25?"],
    ["stat abbreviation", "Rank the top 10 players by TS% with at least 58 games."],
    ["rating ask", "What was the Nuggets offensive rating after the All-Star break?"],
    ["usage-efficiency", "Compute the correlation between usage rate and true shooting for qualified players in 2024-25."],
    ["named table", "Pull the rows from silver_hist_player_seasons for 2024-25."],
    ["season anchor", "How deep was Denver's rotation in 2024-25?"],
    ["inventory frame", "Which players are on the Lakers roster right now?"],
    ["quantity frame", "How many minutes per game does Jokic play?"],
    ["ranking frame", "Who has the most wins in the league this season?"],
    ["comparison frame", "Compare the Thunder and Celtics rotations."],
    ["cap data", "What is the salary cap for 2025-26 and the first apron line?"],
    ["entity-possessive rotation", "What does Denver's rotation look like?"],
    ["per-game frame", "List the lineup minutes per game for the Celtics."],
  ];
  const negatives = [
    ["quoted rotation", "What did the coach mean by \"tightening the rotation\"?"],
    ["quoted games", "In the interview he said \"games like this define us\" — what was he referring to?"],
    ["conceptual rotation", "Why do NBA coaches shorten rotations in the playoffs?"],
    ["conceptual shooting", "Explain why shooting matters more in the modern game."],
    ["definition ask", "What is a rotation in basketball?"],
    ["opinion frame", "Do you think lineup continuity matters more than talent?"],
    ["hypothetical mechanics", "If a team could freeze its rotation at seven players, would that help?"],
    ["quoted minutes", "When he said \"minutes don't matter in April\", was he right about rest?"],
    ["coaching philosophy", "How has the philosophy of rotations changed since the 90s — conceptually?"],
    ["metaphorical wins", "What wins in the long run: process or talent?"],
  ];
  const failures = [];
  for (const [name, q] of positives)
    if (!isDataAsk(q))
      failures.push(`positive missed (${name}): ${q}`);
  for (const [name, q] of negatives)
    if (isDataAsk(q))
      failures.push(`negative snagged (${name}): ${q}`);
  assert.deepEqual(failures, []);
});

test("ask coverage ignores constraint stipulations and format directives but keeps real asks", async () => {
  const { auditAskCoverage } = await import("./dist/verify-answer.js");
  const input = { blocks: [{ text: "The answer discusses nothing relevant at all, plain filler." }], artifacts: [] };
  const stipulations = [
    "Treat raw row sums as the stipulated team salary, ignoring holds, bonuses, dead money, roster charges and all other transactions.",
    "Assume both restrictions apply throughout this transaction.",
    "Use silver_hist_possessions for possession counts.",
    "Count only regular-season games in the pool.",
    "Report per-100 numbers to one decimal.",
  ];
  for (const clause of stipulations)
    assert.deepEqual(auditAskCoverage(clause, input), [], `stipulation flagged: ${clause}`);
  const asks = [
    "Which five-man lineup dominated the 2025 playoffs?",
    "Explain how garbage-time filtering changes each team's apparent offensive rating.",
  ];
  for (const clause of asks)
    assert.ok(auditAskCoverage(clause, input).length > 0, `real ask missed: ${clause}`);
});

test("entity recall does not treat the minutes stat MIN as the Minnesota tricode", async () => {
  const { auditEntityRecall } = await import("./dist/verify-answer.js");
  const input = { blocks: [{ text: "LeBron James played 1838 total minutes this season." }], artifacts: [] };
  assert.deepEqual(
    auditEntityRecall("Compute the naive inflated MIN leaderboard for 2024-25.", input),
    []
  );
  const noWolves = { blocks: [{ text: "Denver leads the league." }], artifacts: [] };
  assert.deepEqual(
    auditEntityRecall("Compare Minnesota and Denver defensive ratings.", noWolves),
    ["MIN"]
  );
});

test("ask coverage ignores declarative stipulations, injunctions and pool labels", async () => {
  const { auditAskCoverage } = await import("./dist/verify-answer.js");
  const input = { blocks: [{ text: "The answer discusses nothing relevant at all, plain filler." }], artifacts: [] };
  const stipulations = [
    "The line is projected at $221,152,800.",
    "Don't confuse swap rights with picks owed outright.",
    "Pool: groups with at least 120 regular-season minutes.",
    "Cohort: players with at least 500 minutes.",
  ];
  for (const clause of stipulations)
    assert.deepEqual(auditAskCoverage(clause, input), [], `stipulation flagged: ${clause}`);
  const asks = [
    "For every 2027 pick where a swap right exists: which team's pick is it?",
    "Explain how garbage-time filtering changes each team's apparent offensive rating.",
  ];
  for (const clause of asks)
    assert.ok(auditAskCoverage(clause, input).length > 0, `real ask missed: ${clause}`);
});

test("unauditedGapDisclosures narrates unsupported figures and skips acknowledged flags", async () => {
  const { unauditedGapDisclosures } = await import("./dist/verify-answer.js");
  const audit = {
    checked: 5, supported: 3, unsupported: [], evidence_count: 10,
    missing_in_artifacts: [], uncovered_asks: [], no_artifacts_on_artifact_ask: [],
    prose_table_without_artifact: [], metric_value_gaps: [],
    unsupported_claims: ["250 | deficit:not-in-tool-results | fix:drop-claim — no tool output contains this figure"],
    unevidenced_asks: ["Report every metric side by side."],
    missing_entities: [],
  };
  const none = unauditedGapDisclosures(audit, () => false);
  assert.ok(none.some(line => line.includes("1 figure(s)")));
  assert.ok(none.some(line => line.includes("narrated ask facet")));
  const acknowledged = unauditedGapDisclosures(audit, () => true);
  assert.deepEqual(acknowledged, []);
});

test("artifactKindSkeletons map demand tokens to validator-passing skeletons", async () => {
  const { artifactKindSkeletons } = await import("./dist/verify-answer.js");
  const { artifactRejectionReason } = await import("./dist/submit-tool.js");
  for (const token of ["table", "compare", "chart", "histogram", "scatter", "timeline", "shot_chart", "memo", "card"]) {
    const skeletons = artifactKindSkeletons([token]);
    assert.ok(skeletons.length === 1, `${token} yields one skeleton`);
    assert.equal(artifactRejectionReason(JSON.parse(skeletons[0])), null, `${token} skeleton passes artifact validation`);
  }
});

test("artifactKindSkeletons ignores non-kind noise tokens and caps at three", async () => {
  const { artifactKindSkeletons } = await import("./dist/verify-answer.js");
  assert.deepEqual(artifactKindSkeletons(["visualization", "payload", "deliverable"]), []);
  assert.ok(artifactKindSkeletons(["table", "compare", "chart", "histogram", "scatter"]).length === 3);
});

test("surrender audit fires on blanket inability claims when the run holds non-empty results", async () => {
  const { auditSurrenderClaims } = await import("./dist/verify-answer.js");
  const sources = [
    makeSourceRecord("src-board", {
      rows: [
        { TEAM_ABBREVIATION: "WAS", GROUP_NAME: "K. Kuzma - J. Poole", NET_RATING: -33.5, MIN: 207.7 },
        { TEAM_ABBREVIATION: "POR", GROUP_NAME: "Unit B", NET_RATING: -30.5, MIN: 150.2 },
      ],
    }),
  ];
  const submission = {
    blocks: [{
      text: "I was unable to retrieve the 2024-25 five-man lineup data from the warehouse tools. The warehouse appears to have limited coverage for this historical season, so the following sub-questions remain uncovered.",
    }],
  };
  const flags = auditSurrenderClaims(submission, sources);
  assert.equal(flags.length, 1);
  assert.ok(flags[0].includes("sql_exec"));
});

test("surrender audit stays silent when the run genuinely holds no evidence", async () => {
  const { auditSurrenderClaims } = await import("./dist/verify-answer.js");
  const submission = {
    blocks: [{
      text: "I was unable to retrieve the lineup data from the warehouse tools.",
    }],
  };
  assert.equal(auditSurrenderClaims(submission, []).length, 0);
  const errored = [makeSourceRecord("src-err", { rows: [], isError: true, error: "boom" })];
  assert.equal(auditSurrenderClaims(submission, errored).length, 0);
});

test("surrender audit stays silent on sufficiency hedges", async () => {
  const { auditSurrenderClaims } = await import("./dist/verify-answer.js");
  const sources = [makeSourceRecord("src-x", { rows: [{ v: 1.5 }] })];
  const hedge = {
    blocks: [{
      text: "The lineup sample is a small sample, so confidence is limited.",
    }],
  };
  assert.equal(auditSurrenderClaims(hedge, sources).length, 0);
  const answered = {
    blocks: [{
      text: "The worst five-man lineup was WAS at -33.5 net over 207.7 minutes.",
    }],
  };
  assert.equal(auditSurrenderClaims(answered, sources).length, 0);
});

test("impossible games-played: 64 GP in seasonless rows fires on a current-scoped ask", async () => {
    const { auditImpossibleGamesPlayed } = await import("./dist/verify-answer.js");
    const record = makeSourceRecord("s1", { rows: [{ player: "X", ppg: 33.4, gp: 64 }] });
    const flags = auditImpossibleGamesPlayed("Who are the top scorers this season?", [record], new Date(Date.UTC(2026, 10, 20)));
    assert.equal(flags.length, 1);
    assert.match(flags[0], /64/);
});

test("impossible games-played: low GP stays silent", async () => {
    const { auditImpossibleGamesPlayed } = await import("./dist/verify-answer.js");
    const record = makeSourceRecord("s1", { rows: [{ player: "X", ppg: 33.4, gp: 18 }] });
    assert.deepEqual(auditImpossibleGamesPlayed("Who are the top scorers this season?", [record], new Date(Date.UTC(2026, 10, 20))), []);
});

test("impossible games-played: rows labeled non-current season never fire — cross-check owns those", async () => {
    const { auditImpossibleGamesPlayed } = await import("./dist/verify-answer.js");
    const record = makeSourceRecord("s1", { rows: [{ player: "X", ppg: 33.4, gp: 64, season: "2025-26" }] });
    assert.deepEqual(auditImpossibleGamesPlayed("Who are the top scorers this season?", [record], new Date(Date.UTC(2026, 10, 20))), []);
});

test("impossible games-played: historical-framed asks never fire", async () => {
    const { auditImpossibleGamesPlayed } = await import("./dist/verify-answer.js");
    const record = makeSourceRecord("s1", { rows: [{ player: "X", ppg: 33.4, gp: 64 }] });
    assert.deepEqual(auditImpossibleGamesPlayed("Who were the top scorers in 2023-24?", [record], new Date(Date.UTC(2026, 10, 20))), []);
});

test("impossible games-played: rows labeled current season with high gp still fire — labels can lie", async () => {
    const { auditImpossibleGamesPlayed } = await import("./dist/verify-answer.js");
    const record = makeSourceRecord("s1", { rows: [{ player: "X", ppg: 33.4, gp: 70, season: "2026-27" }] });
    assert.equal(auditImpossibleGamesPlayed("top scorers?", [record], new Date(Date.UTC(2026, 10, 20))).length, 1);
});

test("impossible team record: 53-29 in seasonless rows fires on a current-scoped ask", async () => {
    const { auditImpossibleTeamRecord } = await import("./dist/verify-answer.js");
    const record = makeSourceRecord("s1", { rows: [{ team: "Los Angeles Lakers", w: 53, l: 29 }] });
    const flags = auditImpossibleTeamRecord("What is the Lakers record this season?", [record], new Date(Date.UTC(2026, 11, 4)));
    assert.equal(flags.length, 1);
    assert.match(flags[0], /53/);
});

test("impossible team record: record-string shape fires", async () => {
    const { auditImpossibleTeamRecord } = await import("./dist/verify-answer.js");
    const record = makeSourceRecord("s1", { rows: [{ team: "Oklahoma City Thunder", Record: "68-14" }] });
    const flags = auditImpossibleTeamRecord("What is the Thunder record right now?", [record], new Date(Date.UTC(2026, 11, 4)));
    assert.equal(flags.length, 1);
});

test("impossible team record: in-progress lines stay silent", async () => {
    const { auditImpossibleTeamRecord } = await import("./dist/verify-answer.js");
    const record = makeSourceRecord("s1", { rows: [{ team: "Los Angeles Lakers", w: 16, l: 5, Record: "16-5" }] });
    assert.deepEqual(auditImpossibleTeamRecord("What is the Lakers record this season?", [record], new Date(Date.UTC(2026, 11, 4))), []);
});

test("impossible team record: rows labeled non-current season never fire", async () => {
    const { auditImpossibleTeamRecord } = await import("./dist/verify-answer.js");
    const record = makeSourceRecord("s1", { rows: [{ team: "Los Angeles Lakers", w: 53, l: 29, season: "2025-26" }] });
    assert.deepEqual(auditImpossibleTeamRecord("What is the Lakers record this season?", [record], new Date(Date.UTC(2026, 11, 4))), []);
});

test("impossible team record: historical-framed asks never fire", async () => {
    const { auditImpossibleTeamRecord } = await import("./dist/verify-answer.js");
    const record = makeSourceRecord("s1", { rows: [{ team: "Los Angeles Lakers", w: 53, l: 29 }] });
    assert.deepEqual(auditImpossibleTeamRecord("What was the Lakers record in 2025-26?", [record], new Date(Date.UTC(2026, 11, 4))), []);
});

test("impossible team record: rows labeled current season with full-season lines still fire — labels can lie", async () => {
    const { auditImpossibleTeamRecord } = await import("./dist/verify-answer.js");
    const record = makeSourceRecord("s1", { rows: [{ team: "Oklahoma City Thunder", WINS: 68, LOSSES: 14, season: "2026-27" }] });
    assert.equal(auditImpossibleTeamRecord("Thunder record?", [record], new Date(Date.UTC(2026, 11, 4))).length, 1);
});

test("impossible team record: multi-season franchise totals above 82 stay silent", async () => {
    const { auditImpossibleTeamRecord } = await import("./dist/verify-answer.js");
    const record = makeSourceRecord("s1", { rows: [{ team: "Los Angeles Lakers", wins: 240 }] });
    assert.deepEqual(auditImpossibleTeamRecord("What is the Lakers record this season?", [record], new Date(Date.UTC(2026, 11, 4))), []);
});

test("directional inversion: verbatim gp2-0941 inverted claim flags", async () => {
  const { auditDirectionalConsistency } = await import("./dist/verify-answer.js");
  const text = "Miami is currently **over the second tax apron by approximately $14.75 million**, with a payroll of **$206.9 million** against a second apron line of **$221.7 million** for the 2026-27 season.";
  const flags = auditDirectionalConsistency(text);
  assert.ok(flags.length > 0, "expected the inverted over-claim to flag");
});

test("directional inversion: correct under-claim passes", async () => {
  const { auditDirectionalConsistency } = await import("./dist/verify-answer.js");
  const text = "Per the warehouse ledger, Miami's committed payroll stands at **$206,935,956**. With the second apron set at **$221,686,000**, they possess **$14,750,044 of headroom** below that hard cap line.";
  assert.equal(auditDirectionalConsistency(text).length, 0);
});

test("directional inversion: correct over-claim passes", async () => {
  const { auditDirectionalConsistency } = await import("./dist/verify-answer.js");
  const text = "With a payroll of $230 million against a second apron line of $221.7 million, Miami is over the second apron by $8.3 million.";
  assert.equal(auditDirectionalConsistency(text).length, 0);
});

test("directional inversion: inverted under-claim flags", async () => {
  const { auditDirectionalConsistency } = await import("./dist/verify-answer.js");
  const text = "Miami is under the second apron by $8.3 million, with a payroll of $230 million against a second apron line of $221.7 million.";
  const flags = auditDirectionalConsistency(text);
  assert.ok(flags.length > 0, "expected the inverted under-claim to flag");
});

test("directional inversion: no cap keywords means silence", async () => {
  const { auditDirectionalConsistency } = await import("./dist/verify-answer.js");
  assert.equal(auditDirectionalConsistency("Luka leads the league at 35.8 points per game, well ahead of the field.").length, 0);
});

test("directional inversion: no payroll label means silence", async () => {
  const { auditDirectionalConsistency } = await import("./dist/verify-answer.js");
  assert.equal(auditDirectionalConsistency("The second apron sits at $221.7 million, and crossing it restricts aggregation.").length, 0);
});

test("directional inversion: mixed over-and-under sentence is too ambiguous to judge", async () => {
  const { auditDirectionalConsistency } = await import("./dist/verify-answer.js");
  const text = "Miami is over the tax line but under the second apron, with a payroll of $206.9 million against a second apron line of $221.7 million.";
  assert.equal(auditDirectionalConsistency(text).length, 0);
});

function uniformNestedRecord(ref, lineageStatus) {
  return makeSourceRecord(ref, {
    rows: [{ player: "X", ppg: 33.4, gp: 64 }],
    meta: {
      scope: {
        status: "partial",
        basis: "executed_sql_syntax",
        season_lineage: { status: lineageStatus, ...(lineageStatus === "unknown" ? { reason: "mixed_source_seasons" } : {}) },
        uniform_season: {
          season_label: "2025-26",
          basis: "enforced_sql_filter",
          table: "silver_hist_player_seasons",
          column: "season",
          encoding: "end_year_numeric",
          operator: "eq",
          constraint_count: 2,
        },
      },
    },
  });
}

test("nested uniform season certificate suppresses current-only impossible-games audit for non-current rows", async () => {
  const { auditImpossibleGamesPlayed } = await import("./dist/verify-answer.js");
  const flags = auditImpossibleGamesPlayed(
    "Who are the top scorers this season?",
    [uniformNestedRecord("certified", "certified_uniform")],
    new Date(Date.UTC(2026, 10, 20))
  );
  assert.deepEqual(flags, []);
});

test("typed unknown nested lineage rejects an attached uniform-season claim", async () => {
  const { auditImpossibleGamesPlayed } = await import("./dist/verify-answer.js");
  for (const status of ["unknown", "traced"]) {
    const flags = auditImpossibleGamesPlayed(
      "Who are the top scorers this season?",
      [uniformNestedRecord(status, status)],
      new Date(Date.UTC(2026, 10, 20))
    );
    assert.equal(flags.length, 1);
    assert.match(flags[0], /64/);
  }
});

function seasonOutputRecord(ref, output, value) {
  return makeSourceRecord(ref, {
    rows: [{ player: "X", gp: 64, season: value }],
    meta: {
      scope: {
        status: "partial",
        basis: "executed_sql_syntax",
        season_lineage: {
          status: "unknown",
          reason: "mixed_source_seasons",
          output_columns: [output],
        },
      },
    },
  });
}

test("certified nested season output decodes row season through the source encoding", async () => {
  const { auditImpossibleGamesPlayed } = await import("./dist/verify-answer.js");
  const record = seasonOutputRecord("direct-certified", {
    column: "season",
    status: "certified",
    encoding: "end_year_numeric",
    table: "silver_hist_player_seasons",
    source_column: "season",
  }, 2026);
  assert.deepEqual(
    auditImpossibleGamesPlayed("Who are the top scorers this season?", [record], new Date(Date.UTC(2026, 10, 20))),
    []
  );
});

test("unknown nested season output blocks canonical-label fallback instead of false proof", async () => {
  const { auditImpossibleGamesPlayed } = await import("./dist/verify-answer.js");
  const record = seasonOutputRecord("direct-unknown", {
    column: "season",
    status: "unknown",
    reason: "expression_output_lineage_unknown",
  }, "2025-26");
  const flags = auditImpossibleGamesPlayed(
    "Who are the top scorers this season?",
    [record],
    new Date(Date.UTC(2026, 10, 20))
  );
  assert.equal(flags.length, 1);
  assert.match(flags[0], /64/);
});

function makeLeaderframeSource(rows, sql = "SELECT PLAYER, TEAM, GP, PPG, _season FROM silver_player_season WHERE TEAM = 'LAL' ORDER BY PPG DESC") {
  const result = { rows };
  return {
    ref: "leaderframe-src",
    callId: "call-leaderframe-src",
    tool: "sql_exec",
    args: { sql },
    response: {
      content: [{ type: "text", text: JSON.stringify(result) }],
      structuredContent: result,
      isError: false,
    },
  };
}

const D385_ROWS = [
  { PLAYER: "Luka Doncic", TEAM: "LAL", GP: 17, PPG: 36.3, _season: "2026-27" },
  { PLAYER: "Austin Reaves", TEAM: "LAL", GP: 13, PPG: 24.4, _season: "2026-27" },
  { PLAYER: "Walker Kessler", TEAM: "LAL", GP: 18, PPG: 13.8, _season: "2026-27" },
];

function leaderframeAudit(question, text, rows = D385_ROWS, sources = [makeLeaderframeSource(rows)]) {
  return auditAnswerNumbers({ blocks: [{ text }], artifacts: [] }, sources, question).leaderframe_conflicts;
}

test("leaderframe audit rejects an invented load-bearing games qualifier and names the unqualified leader", () => {
  const flags = leaderframeAudit(
    "Who leads the Lakers in scoring this season and what is their exact points per game?",
    "**Walker Kessler** leads the Los Angeles Lakers in scoring for the 2026-27 season, averaging **13.4 points per game** — qualified on at least 20 games played."
  );
  assert.equal(flags.length, 1);
  assert.match(flags[0], /load-bearing qualifier/i);
  assert.match(flags[0], /Luka Doncic/);
  assert.match(flags[0], /36\.3/);
  assert.match(flags[0], /18 games played/);
});

test("leaderframe audit accepts the same scope when the question itself carries the qualifier", () => {
  const rows = D385_ROWS.map(row => row.PLAYER === "Walker Kessler" ? { ...row, GP: 22 } : row);
  const text = "Walker Kessler leads the Lakers in scoring at 13.8 points per game, qualified on at least 20 games played.";
  const control = leaderframeAudit("Who leads the Lakers in scoring this season?", text, rows);
  assert.equal(control.length, 1);
  const flags = leaderframeAudit("Who leads the Lakers in scoring this season among players with 20+ games?", text, rows);
  assert.deepEqual(flags, []);
});

test("leaderframe audit accepts an unqualified correct leader answer", () => {
  const flags = leaderframeAudit(
    "Who leads the Lakers in scoring this season and what is their exact points per game?",
    "Luka Doncic leads the Lakers in scoring at 36.3 points per game."
  );
  assert.deepEqual(flags, []);
});

test("leaderframe audit passes silently without relevant evidence rows", () => {
  const flags = leaderframeAudit(
    "Who leads the Lakers in scoring this season?",
    "Walker Kessler leads the Lakers in scoring at 13.8 points per game, qualified on at least 20 games played.",
    D385_ROWS,
    []
  );
  assert.deepEqual(flags, []);
});

test("leaderframe audit flags the claimed leader row failing its own stated threshold", () => {
  const flags = leaderframeAudit(
    "Who leads the Lakers in scoring this season among players with 20+ games?",
    "Walker Kessler leads the Lakers in scoring at 13.8 points per game, qualified on at least 20 games played."
  );
  assert.equal(flags.length, 1);
  assert.match(flags[0], /own evidence row has 18 games played/);
});

test("leaderframe audit does not recompute across a position-scoped ask", () => {
  const rows = D385_ROWS.map(row => row.PLAYER === "Walker Kessler" ? { ...row, GP: 22 } : row);
  const flags = leaderframeAudit(
    "Which Lakers guard leads the team in scoring this season?",
    "Walker Kessler leads the Lakers in scoring at 13.8 points per game, qualified on at least 20 games played.",
    rows
  );
  assert.deepEqual(flags, []);
});

test("leaderframe audit stays silent when rows lack silver_player_season provenance", () => {
  const flags = leaderframeAudit(
    "Who leads the Lakers in scoring this season?",
    "Walker Kessler leads the Lakers in scoring at 13.8 points per game, qualified on at least 20 games played.",
    D385_ROWS,
    [makeSourceRecord("unprovenanced", { rows: D385_ROWS })]
  );
  assert.deepEqual(flags, []);
});

test("leaderframe audit recognizes top-scorer and scoring-average superlative shapes", () => {
  const texts = [
    "Top scorer: Walker Kessler at 13.8 points per game, qualified on at least 20 games played.",
    "Walker Kessler has the highest scoring average on the Lakers at 13.8 points per game, qualified on at least 20 games played.",
  ];
  for (const text of texts) {
    const flags = leaderframeAudit("Who leads the Lakers in scoring this season?", text);
    assert.equal(flags.length, 1);
    assert.match(flags[0], /Luka Doncic/);
  }
});

test("leaderframe audit does not recompute across an era-scoped ask", () => {
  const rows = D385_ROWS.map(row => row.PLAYER === "Walker Kessler" ? { ...row, GP: 22 } : row);
  const flags = leaderframeAudit(
    "Which Lakers player has the highest scoring average in the modern era?",
    "Walker Kessler leads the Lakers in scoring at 13.8 points per game, qualified on at least 20 games played.",
    rows
  );
  assert.deepEqual(flags, []);
});

test("auditAnswerNumbers does not extract claims from month-year date labels", () => {
  const sources = [
    makeSourceRecord("src-1", {
      rows: [{ season_year: 2021, month: "2021-10", efg: 0.464, tov: 16.5, gp: 6 }],
    }),
  ];
  const audit = auditAnswerNumbers(
    {
      blocks: [{ text: "October 2021 (6 games) opened at 46.4% eFG and 16.5 turnovers per game. March 2022 was the peak month at 53.1% eFG." }],
      artifacts: [
        {
          kind: "table",
          title: "Monthly",
          columns: [{ key: "month" }, { key: "efg", numeric: true }],
          rows: [{ month: "2021-10", efg: 0.464 }],
        },
      ],
    },
    sources
  );
  const raws = audit.missing_in_artifacts.map(claim => claim.raw);
  assert.equal(raws.includes("2021"), false, JSON.stringify(raws));
  assert.equal(raws.includes("2022"), false, JSON.stringify(raws));
});

test("auditAnswerNumbers does not extract claims from ISO dates or full calendar dates", () => {
  const sources = [
    makeSourceRecord("src-1", {
      rows: [{ season_year: 2026, player: "Luka Doncic", tov: 4.6, gp: 25 }],
    }),
  ];
  const audit = auditAnswerNumbers(
    {
      blocks: [{ text: "As of December 13, 2026, the season has played approximately 25 games. The 2026-03-14 roundup confirmed Luka Doncic at 4.6 turnovers per game." }],
      artifacts: [
        {
          kind: "table",
          title: "t",
          columns: [{ key: "player" }, { key: "tov", numeric: true }],
          rows: [{ player: "Luka Doncic", tov: 4.6 }],
        },
      ],
    },
    sources
  );
  const raws = audit.missing_in_artifacts.map(claim => claim.raw);
  assert.equal(raws.includes("2026"), false, JSON.stringify(raws));
});

test("auditAnswerNumbers does not extract claims from season key encodings or inline code spans", () => {
  const sources = [
    makeSourceRecord("src-1", {
      rows: [{ season: 2025, player: "x", pace: 102.4 }],
    }),
  ];
  const audit = auditAnswerNumbers(
    {
      blocks: [{ text: "Lineups qualified in the regular season (season=2025) using `silver_hist_player_seasons` filters; the warehouse season identifier: 2025 scope held. Pace leader hit 102.4." }],
      artifacts: [
        {
          kind: "table",
          title: "t",
          columns: [{ key: "lineup" }, { key: "pace", numeric: true }],
          rows: [{ lineup: "x", pace: 102.4 }],
        },
      ],
    },
    sources
  );
  const raws = audit.missing_in_artifacts.map(claim => claim.raw);
  assert.equal(raws.includes("2025"), false, JSON.stringify(raws));
});

test("auditAnswerNumbers still extracts bare figures in the year range when they are real data", () => {
  const sources = [
    makeSourceRecord("src-1", {
      rows: [{ team: "DET", rim_makes: 1170, rim_att: 1967, rim_pct: 0.595 }],
    }),
  ];
  const audit = auditAnswerNumbers(
    {
      blocks: [{ text: "Rim FG% (made/attempts) 59.5% (1170/1967) for Detroit." }],
      artifacts: [
        {
          kind: "table",
          title: "t",
          columns: [{ key: "team" }, { key: "rim_pct", numeric: true }],
          rows: [{ team: "DET", rim_pct: 0.595 }],
        },
      ],
    },
    sources
  );
  const raws = audit.missing_in_artifacts.map(claim => claim.raw);
  assert.ok(raws.includes("1170") || raws.includes("1967"), JSON.stringify(raws));
});

test("auditAnswerNumbers treats empty and date-only prose as a passthrough with no claims", () => {
  const sources = [makeSourceRecord("src-1", { rows: [{ season_year: 2024, pts: 30 }] })];
  for (const text of ["", "October 2021.", "See `silver_hist_shots` for 2024-25 detail."]) {
    const audit = auditAnswerNumbers(
      {
        blocks: [{ text }],
        artifacts: [{ kind: "table", title: "t", columns: [{ key: "x" }], rows: [{ x: 1 }] }],
      },
      sources
    );
    const raws = audit.missing_in_artifacts.map(claim => claim.raw);
    assert.equal(raws.includes("2021"), false, JSON.stringify(raws));
    assert.equal(raws.includes("2024"), false, JSON.stringify(raws));
  }
});

test("offline replay drill: archived date-token audit flags eliminated while true figures persist", async () => {
  const { readFileSync } = await import("node:fs");
  const { fileURLToPath } = await import("node:url");
  const path = fileURLToPath(new URL("./test/fixtures/dab-date-token-drillcases.json", import.meta.url));
  const cases = JSON.parse(readFileSync(path, "utf8"));
  const measurement = {};
  for (const [key, drill] of Object.entries(cases)) {
    const sources = [makeSourceRecord("src-1", { rows: drill.evidence_rows })];
    const audit = auditAnswerNumbers({ blocks: drill.blocks, artifacts: drill.artifacts }, sources, "", "");
    const raws = audit.missing_in_artifacts.map(claim => claim.raw);
    const yearHits = drill.year_raws.filter(raw => raws.includes(raw));
    const trueHits = drill.true_raws.filter(raw => raws.includes(raw) || raws.some(r => String(r).startsWith(String(raw))));
    measurement[key] = { year_flags_remaining: yearHits.length, true_figures_preserved: trueHits.length, archive: drill.archive };
    assert.equal(yearHits.length, 0, `${key} year raws still flagged: ${JSON.stringify(yearHits)} of ${JSON.stringify(raws)}`);
  }
  const control = measurement["dab-v1-078-shot-counts-control"];
  assert.ok(control.true_figures_preserved > 0, JSON.stringify(measurement));
  console.log(`DATE_TOKEN_AUDIT_REPLAY ${JSON.stringify(measurement)}`);
});
