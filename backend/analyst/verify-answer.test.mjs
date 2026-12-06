import assert from "node:assert/strict";
import { test } from "node:test";
import { auditAnswerNumbers, createVerifyAnswerNumbersTool } from "./dist/verify-answer.js";

function makeSourceRecord(ref, { rows = [], isError = false, error } = {}) {
  const result = error !== undefined ? { rows, error } : { rows };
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
  assert.ok(flag.includes("100"), flag);
  assert.ok(flag.includes("unverified candidate"), flag);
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

test("entity recall flags a dropped central player named in the ask", async () => {
  const { auditEntityRecall, extractQuestionPersonNames } = await import("./dist/verify-answer.js");
  const evidence = "luka doncic lal 30.2 ppg austin reaves 22.1";
  const question = "What is Luka Doncic's PPG this season?";
  const dropped = { blocks: [{ text: "Austin Reaves is averaging 22.1 points per game this season." }], artifacts: [] };
  const flags = auditEntityRecall(question, dropped, evidence);
  assert.equal(flags.length, 1, "dropped central player is flagged");
  assert.ok(flags[0].includes("Luka Doncic"), "flag names the missing player");
  const covered = { blocks: [{ text: "Luka Doncic is averaging 30.2 points per game this season." }], artifacts: [] };
  assert.deepEqual(auditEntityRecall(question, covered, evidence), []);
  const surnameOnly = { blocks: [{ text: "Doncic averages 30.2 per game." }], artifacts: [] };
  assert.deepEqual(auditEntityRecall(question, surnameOnly, evidence), [], "surname mention counts");
  const artifactOnly = { blocks: [{ text: "The card below carries the figure." }], artifacts: [{ kind: "table", title: "Luka Doncic scoring", columns: [], rows: [] }] };
  assert.deepEqual(auditEntityRecall(question, artifactOnly, evidence), [], "artifact payload mention counts");
});

test("entity recall passes pronoun follow-ups and heuristic-uncertain cases", async () => {
  const { auditEntityRecall, extractQuestionPersonNames } = await import("./dist/verify-answer.js");
  const pronounAnswer = { blocks: [{ text: "He grabs 8.1 rebounds per game." }], artifacts: [] };
  assert.deepEqual(auditEntityRecall("And what about his rebounds?", pronounAnswer, "luka doncic 8.1"), [], "pronoun follow-up never flags");
  assert.deepEqual(extractQuestionPersonNames("And what about his rebounds?"), []);
  const question = "What is Luka Doncic's PPG this season?";
  const dropped = { blocks: [{ text: "Austin Reaves is averaging 22.1 points per game." }], artifacts: [] };
  assert.deepEqual(
    auditEntityRecall(question, dropped, "rows about entirely other players"),
    [],
    "no evidence mention means uncertain extraction, no flag"
  );
});

test("person name extraction skips teams, seasons, months and concept phrases", async () => {
  const { extractQuestionPersonNames } = await import("./dist/verify-answer.js");
  const negatives = [
    "What is the Lakers defensive rating since the All-Star break?",
    "Rank the top 10 scorers in the Western Conference.",
    "Compute the naive inflated MIN leaderboard for 2024-25.",
    "Compare Minnesota and Denver defensive ratings.",
    "What was the score of the NBA Cup final?",
    "How does the Heat offense look in January?",
  ];
  for (const q of negatives)
    assert.deepEqual(extractQuestionPersonNames(q), [], `false entity in: ${q}`);
  const positives = [
    ["Compare Luka Dončić and Austin Reaves in true shooting.", ["Luka Dončić", "Austin Reaves"]],
    ["Is LeBron's usage rate higher than league average?", ["LeBron"]],
    ["How many points does Doncic average per game?", ["Doncic"]],
  ];
  for (const [q, expected] of positives)
    assert.deepEqual(extractQuestionPersonNames(q), expected, `missed entity in: ${q}`);
});

test("auditAnswerNumbers surfaces dropped players through missing_entities", async () => {
  const { auditAnswerNumbers } = await import("./dist/verify-answer.js");
  const input = { blocks: [{ text: "Austin Reaves is averaging 22.1 points per game this season." }], artifacts: [] };
  const audit = auditAnswerNumbers(input, [], "What is Luka Doncic's PPG this season?", "select ppg from silver_player_season where player_name = 'Luka Doncic'");
  assert.ok(audit.missing_entities.some(flag => flag.includes("Luka Doncic")), "missing_entities carries the dropped player");
  const pronounAudit = auditAnswerNumbers(input, [], "And what about his scoring?", "");
  assert.deepEqual(pronounAudit.missing_entities, [], "pronoun follow-up stays clean");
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
  for (const token of ["table", "compare", "chart", "scatter", "timeline", "shot_chart", "memo", "card"]) {
    const skeletons = artifactKindSkeletons([token]);
    assert.ok(skeletons.length === 1, `${token} yields one skeleton`);
    assert.equal(artifactRejectionReason(JSON.parse(skeletons[0])), null, `${token} skeleton passes artifact validation`);
  }
});

test("artifactKindSkeletons ignores non-kind noise tokens and caps at three", async () => {
  const { artifactKindSkeletons } = await import("./dist/verify-answer.js");
  assert.deepEqual(artifactKindSkeletons(["visualization", "payload", "deliverable"]), []);
  assert.ok(artifactKindSkeletons(["table", "compare", "chart", "scatter"]).length === 3);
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
