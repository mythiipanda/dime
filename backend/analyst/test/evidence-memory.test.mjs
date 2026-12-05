import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ProductStore } from "../dist/product-store.js";
import { extractEvidenceMemory, formatEvidenceMemory, MEMORY_ROWS_PER_RUN } from "../dist/memory.js";
import { createAnalyst } from "../dist/analyst.js";

function makeStore() {
    const dir = mkdtempSync(join(tmpdir(), "evidence-memory-"));
    return new ProductStore(join(dir, "state.db"), dir);
}

function entry(overrides = {}) {
    return {
        entity: "Shai Gilgeous-Alexander",
        season: "2024-25",
        metric: "points per game",
        claim: "Shai Gilgeous-Alexander: points per game = 31.4",
        source_refs: ["src-1"],
        run_id: "run-" + "a".repeat(32),
        thread_id: "thread-old",
        created_at: new Date().toISOString(),
        ...overrides
    };
}

test("extractEvidenceMemory extracts structured rows from resolved player cards", () => {
    const rows = extractEvidenceMemory({
        question: "How was Shai Gilgeous-Alexander in 2024-25?",
        run_id: "run-" + "1".repeat(32),
        thread_id: "thread-a",
        created_at: "2026-01-01T00:00:00.000Z",
        submission: {
            blocks: [{ text: "Shai scored 31.4 points per game." }],
            artifacts: [{
                kind: "player_card",
                title: "Shai season",
                playerName: "Shai Gilgeous-Alexander",
                team: "Oklahoma City Thunder",
                sourceRef: "src-card",
                metrics: [
                    { column: "pts", label: "points per game", value: 31.4, unit: "points" },
                    { column: "ts", label: "true shooting", value: 0.635, unit: "TS%" }
                ],
                provenance: { season: "2024-25" }
            }]
        }
    });
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0], {
        entity: "Shai Gilgeous-Alexander",
        season: "2024-25",
        metric: "points per game",
        claim: "Shai Gilgeous-Alexander: points per game = 31.4 points",
        source_refs: ["src-card"],
        run_id: "run-" + "1".repeat(32),
        thread_id: "thread-a",
        created_at: "2026-01-01T00:00:00.000Z"
    });
});

test("extractEvidenceMemory reads compare, cap summary, and table artifact shapes deterministically", () => {
    const rows = extractEvidenceMemory({
        question: "Compare the players in 2024-25",
        run_id: "run-" + "5".repeat(32),
        thread_id: "thread-a",
        submission: {
            blocks: [{ text: "comparison" }],
            artifacts: [
                { kind: "compare", title: "compare", aName: "Alpha Player", bName: "Beta Player", rows: [{ label: "points", a: 20, b: 18 }], sources: [{ ref: "src-compare" }] },
                { kind: "cap_summary", title: "cap", team: "Boston Celtics", season: "2024-25", payrollAfter: 180000000, capRoom: 4000000, sourceRef: "src-cap" },
                { kind: "chart", title: "scoring trend", yLabel: "points per game", xLabels: ["2023-24", "2024-25"], series: [{ name: "Alpha Player", values: [18, 20] }], sources: [{ ref: "src-chart" }] },
                { kind: "table", title: "leaders", columns: [{ key: "player", label: "Player" }, { key: "reb", label: "rebounds", numeric: true }], rows: [["Gamma Player", 11]], sources: [{ ref: "src-table" }] }
            ]
        }
    });
    assert.ok(rows.some(row => row.entity === "Alpha Player" && row.metric === "points" && row.source_refs[0] === "src-compare"));
    assert.ok(rows.some(row => row.entity === "Boston Celtics" && row.metric === "cap room" && row.claim.includes("$4,000,000")));
    assert.ok(rows.some(row => row.entity === "Alpha Player" && row.metric === "points per game" && row.season === "2024-25" && row.source_refs[0] === "src-chart"));
    assert.ok(rows.some(row => row.entity === "Gamma Player" && row.metric === "rebounds" && row.source_refs[0] === "src-table"));
});

test("extractEvidenceMemory caps rows per run and requires usable source refs", () => {
    const metrics = Array.from({ length: 20 }, (_, index) => ({ column: `m${index}`, label: `metric ${index}`, value: index }));
    const rows = extractEvidenceMemory({
        question: "player question",
        run_id: "run-" + "2".repeat(32),
        thread_id: "thread-a",
        submission: {
            blocks: [{ text: "card" }],
            artifacts: [{ kind: "player_card", title: "card", playerName: "Alpha Player", sourceRef: "src-card", metrics }]
        }
    });
    assert.equal(rows.length, MEMORY_ROWS_PER_RUN);
    const unsourced = extractEvidenceMemory({
        question: "player question",
        run_id: "run-" + "2".repeat(32),
        thread_id: "thread-a",
        submission: { blocks: [{ text: "card" }], artifacts: [{ kind: "player_card", title: "card", playerName: "Alpha Player", metrics }] }
    });
    assert.equal(unsourced.length, 0);
});

test("memoryMatches matches entities by full or short names and respects season scope", () => {
    const store = makeStore();
    const id = { owner: "user-1", thread: "thread-current" };
    store.saveMemory(id, [
        entry(),
        entry({ season: "2023-24", metric: "assists per game", claim: "Shai Gilgeous-Alexander: assists per game = 6.2" }),
        entry({ entity: "Boston Celtics", season: "2024-25", metric: "cap room", claim: "Boston Celtics: cap room = $4,000,000" })
    ]);
    const matches = store.memoryMatches(id, "What did Shai do in 2023-24?");
    assert.equal(matches.length, 1);
    assert.equal(matches[0].metric, "assists per game");
    const shortName = store.memoryMatches(id, "How is Gilgeous-Alexander trending?");
    assert.ok(shortName.length >= 1);
    const team = store.memoryMatches(id, "Can the Celtics add salary?");
    assert.equal(team[0].entity, "Boston Celtics");
    assert.equal(store.memoryMatches(id, "Can BOS add salary?")[0].entity, "Boston Celtics");
    store.saveMemory(id, [entry({ entity: "BOS", metric: "abbreviation metric", claim: "BOS: abbreviation metric = 1" })]);
    assert.ok(store.memoryMatches(id, "What about the Celtics?").some(row => row.entity === "BOS"));
    store.saveMemory(id, [entry({ entity: "Nikola Jokić", metric: "assists", claim: "Nikola Jokić: assists = 9" })]);
    assert.equal(store.memoryMatches(id, "How is Jokic passing?")[0].entity, "Nikola Jokić");
});

test("memoryMatches is owner scoped and enforces the five-row retrieval cap", () => {
    const store = makeStore();
    const id = { owner: "user-1", thread: "thread-current" };
    store.saveMemory(id, Array.from({ length: 7 }, (_, index) => entry({ metric: `metric ${index}`, claim: `claim ${index}` })));
    store.saveMemory({ owner: "user-2", thread: "thread-other" }, [entry({ metric: "other owner", claim: "other owner claim" })]);
    const matches = store.memoryMatches(id, "Tell me about Shai Gilgeous-Alexander");
    assert.equal(matches.length, 5);
    assert.ok(matches.every(row => row.metric !== "other owner"));
    assert.equal(store.memoryMatches({ owner: "user-3", thread: "thread-current" }, "Tell me about Shai Gilgeous-Alexander").length, 0);
});

test("newer rows supersede the same entity metric season and old rows invalidate", () => {
    const store = makeStore();
    const id = { owner: "user-1", thread: "thread-current" };
    store.saveMemory(id, [entry({ claim: "old claim", run_id: "run-" + "3".repeat(32), created_at: new Date(Date.now() - 2000).toISOString() })]);
    store.saveMemory(id, [entry({ claim: "new claim", run_id: "run-" + "4".repeat(32), created_at: new Date().toISOString() })]);
    let matches = store.memoryMatches(id, "Shai Gilgeous-Alexander");
    assert.equal(matches.length, 1);
    assert.equal(matches[0].claim, "new claim");
    const oldDate = new Date(Date.now() - 31 * 24 * 60 * 60 * 1000).toISOString();
    store.saveMemory(id, [entry({ entity: "Old Player", metric: "old metric", claim: "expired claim", created_at: oldDate })]);
    matches = store.memoryMatches(id, "Old Player");
    assert.equal(matches.length, 0);
});

test("formatEvidenceMemory renders compact entity metric season claim lines and empty memory injects nothing", () => {
    const formatted = formatEvidenceMemory([entry()]);
    assert.match(formatted, /^- Shai Gilgeous-Alexander — points per game — 2024-25 — Shai Gilgeous-Alexander: points per game = 31\.4 \(src-1\)$/);
    assert.equal(formatEvidenceMemory([]), undefined);
    const many = Array.from({ length: 6 }, (_, index) => entry({ metric: `metric ${index}` }));
    assert.equal(formatEvidenceMemory(many).split("\n").length, 5);
});

test("an older arriving row does not supersede a newer same-key memory row", () => {
    const store = makeStore();
    const id = { owner: "user-1", thread: "thread-current" };
    const now = Date.now();
    store.saveMemory(id, [entry({ claim: "new claim", created_at: new Date(now).toISOString() })]);
    store.saveMemory(id, [entry({ claim: "stale claim", created_at: new Date(now - 1000).toISOString() })]);
    const matches = store.memoryMatches(id, "Shai Gilgeous-Alexander");
    assert.equal(matches.length, 1);
    assert.equal(matches[0].claim, "new claim");
});

test("analyst persists extracted memory and injects it on a matching later run, with no injection when empty", async () => {
    const root = mkdtempSync(join(tmpdir(), "dime-memory-stream-"));
    const env = {
        ...process.env,
        DIME_CONVERSATION_STORE: join(root, "chat.sqlite"),
        DIME_OBJECT_STORE: join(root, "objects.sqlite"),
        DIME_PI_SOURCES_DIR: join(root, "sources"),
        DIME_PI_PRIVATE_DIR: join(root, "private"),
        DIME_RUN_JOURNAL_DIR: join(root, "journal")
    };
    const starts = [];
    const execution = {
        async *stream(start) {
            starts.push(start);
            if (start.q.includes("first Shai")) {
                yield {
                    type: "answer",
                    text: "Shai scored 31.4 points per game.",
                    submission: {
                        blocks: [{ text: "Shai scored 31.4 points per game.", anchors: [] }],
                        artifacts: [{
                            kind: "player_card",
                            title: "Shai season",
                            playerName: "Shai Gilgeous-Alexander",
                            sourceRef: "src-card",
                            metrics: [{ column: "pts", label: "points per game", value: 31.4, unit: "points" }],
                            provenance: { season: "2024-25" }
                        }]
                    }
                };
            }
            else {
                yield { type: "answer", text: "done", submission: { blocks: [{ text: "done", anchors: [] }] } };
            }
            yield { type: "closed" };
        }
    };
    const analyst = createAnalyst({
        env,
        resolveModel: () => ({ provider: "fixture", model: "fixture", apiKey: "fixture", baseUrl: "http://fixture", contextWindow: 1000, maxTokens: 100 }),
        execution,
        saveChat: async () => {},
        saveRun: async () => {}
    });
    const drain = async q => {
        for await (const event of analyst.stream({ q, thread: "thread-live", client: "user-1" })) {
            void event;
        }
    };
    analyst.store.append({ owner: "user-1", thread: "thread-raw" }, "unrelated prior question", "unrelated prior answer", "run-" + "e".repeat(32));
    await drain("first Shai Gilgeous-Alexander question for 2024-25");
    await drain("What did Shai Gilgeous-Alexander do in 2024-25?");
    assert.match(starts[1].memoryDigest, /Shai Gilgeous-Alexander — points per game — 2024-25/);
    assert.match(starts[1].memoryDigest, /31\.4 points \(src-card\)/);
    assert.doesNotMatch(starts[1].memoryDigest, /unrelated prior question/);
    await drain("What is the weather?");
    assert.equal(starts[2].memoryDigest, undefined);
});
