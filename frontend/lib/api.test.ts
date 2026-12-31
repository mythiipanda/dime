


import { test } from "node:test";
import assert from "node:assert/strict";
import { apiPath, ChatRequest, getModels, getThreads, postChatStream } from "./api";
import { loadChatRuns } from "./chat-persistence";

test("Check connection bypasses a cached offline catalog and coalesces concurrent requests", async t => {
  let online = false;
  const transport = t.mock.method(globalThis, "fetch", async () => Response.json({
    models: [{ id: "custom:local", available: online }], available: {},
  }));
  assert.equal((await getModels()).models[0].available, false);
  online = true;
  assert.equal((await getModels()).models[0].available, false);
  const [retry, other] = await Promise.all([getModels({ refresh: true }), getModels()]);
  assert.equal(retry.models[0].available, true);
  assert.equal(other, retry);
  assert.equal(await getModels(), retry);
  assert.equal(transport.mock.callCount(), 2);
});

test("points at the v2 router", () => {
  assert.equal(apiPath("/today"), "/api/today");
  assert.equal(apiPath("/watchlist"), "/api/watchlist");
  assert.equal(apiPath("/sql/rerun"), "/api/sql/rerun");
  assert.equal(apiPath("/datasets/freshness"), "/api/datasets/freshness");
  assert.equal(apiPath("/debate-card/file?name=x"), "/api/debate-card/file?name=x");
});

test("preserves query strings through the mapping", () => {
  assert.equal(
    apiPath("/today?season=2025-26"),
    "/api/today?season=2025-26",
  );
  assert.equal(
    apiPath("/threads/abc/runs?client=xyz"),
    "/api/threads/abc/runs?client=xyz",
  );
});





import {
  appendCachedRun,
  getRuns,
  loadCachedRuns,
  rememberCachedThread,
  renameThread,
  type RunInfo,
} from "./api";

function installLocalStorage() {
  const store = new Map<string, string>();
  const shim = {
    getItem: (k: string) => (store.has(k) ? store.get(k)! : null),
    setItem: (k: string, v: string) => { store.set(k, String(v)); },
    removeItem: (k: string) => { store.delete(k); },
    clear: () => store.clear(),
  };
  (globalThis as Record<string, unknown>).localStorage = shim;
  return store;
}

test("Stop before stream headers cancels exactly once using the original owner and turn", async t => {
  const storage = installLocalStorage();
  storage.set("dime_client", "anon:original");
  const globals = globalThis as Record<string, unknown>;
  const previous = globals.window;
  globals.window = { localStorage, location: { search: "" } };
  t.after(() => { if (previous) globals.window = previous; else delete globals.window; });
  let sendHeaders!: (value: Response) => void;
  const headers = new Promise<Response>(resolve => { sendHeaders = resolve; });
  const cancels: { path: string; body: unknown }[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/chat/stream")) return headers;
    cancels.push({ path: new URL(url, "http://localhost").pathname, body: JSON.parse(String(init.body)) });
    return Response.json({ ok: true });
  });
  const request = new ChatRequest();
  const chat = postChatStream("Compare contracts", null, streamHandlers().handlers, request, "salary");
  storage.set("dime_client", "anon:replacement");
  const stop = Promise.all([request.stop(), request.stop()]);
  assert.equal(request.signal.aborted, false);
  assert.equal(cancels.length, 0);
  sendHeaders(new Response("event: graph_end\ndata: {}\n\n", {
    headers: { "content-type": "text/event-stream", "x-dime-run-id": "run:17" },
  }));
  assert.deepEqual(await stop, [true, true]);
  assert.deepEqual(cancels, [{ path: "/api/v2/runs/run%3A17/cancel", body: { client: "anon:original", thread: "salary" } }]);
  assert.equal(request.signal.aborted, true);
  await chat;
});

test("an unconfirmed stop leaves the stream attached and a disconnect sends no cancellation", async t => {
  const transport = t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 404 }));
  const request = new ChatRequest();
  request.bind(Promise.resolve(new Response(null, { headers: { "x-dime-run-id": "abc" } })), "client", "thread");
  assert.equal(await request.stop(), false);
  assert.equal(request.signal.aborted, false);
  assert.equal(transport.mock.callCount(), 1);
  request.disconnect();
  assert.equal(request.signal.aborted, true);
  assert.equal(transport.mock.callCount(), 1);
});

test("live answers and restored chats request the same cited evidence without unrelated tool results", async t => {
  installLocalStorage();
  const sources = [{ ref: "cited", tool: "query_project_source", response: { content: [{ type: "text", text: '{"rows":[{"Salary":420}]}' }] } }];
  const queries: string[] = [];
  const previous = "previous";
  const final = { text: "$420.", carry: { run_id: "live-one", source_refs: [previous, "cited"] } };
  t.mock.method(globalThis, "fetch", async (input: string) => {
    const url = new URL(input, "http://localhost");
    if (url.pathname.endsWith("/stream")) return new Response(
      `event: final_answer\ndata: ${JSON.stringify(final)}\n\nevent: graph_end\ndata: {}\n\n`,
      { headers: { "content-type": "text/event-stream" } },
    );
    if (url.pathname.endsWith("/runs")) return Response.json({ runs: [{
      id: "archived-one", question: "What's the salary?", answer: "$420.", tables: [], suggestions: [], created_at: new Date().toISOString(),
    }] });
    if (url.pathname.endsWith("/sources")) {
      queries.push([url.pathname, url.searchParams.get("scope"), url.searchParams.get("thread")].join(" "));
      return Response.json({ sources });
    }
    throw new Error("Unexpected fetch");
  });
  const answers: unknown[] = [];
  await postChatStream("What's the salary?", null, {
    onEvent: (kind, data) => { if (kind === "final_answer") answers.push(data); },
    onError: assert.fail, onDone: () => {},
  }, undefined, "book-1");
  assert.deepEqual(answers, [{ ...final, carry: { run_id: "live-one", sources, source_refs: ["cited"] } }]);
  const [restored] = await loadChatRuns("book-1");
  assert.deepEqual(restored.snapshot.carry?.sourceRefs, ["cited"]);
  assert.deepEqual(restored.snapshot.carry?.sources?.[0].rows, [{ Salary: 420 }]);
  assert.deepEqual(queries, ["/api/v2/runs/live-one/sources answer book-1", "/api/v2/runs/archived-one/sources answer book-1"]);
});

test("thread loading status distinguishes cached failures from successful empty results", async () => {
  const storage = installLocalStorage();
  const previous = globalThis.fetch;
  const thread = { id: "cached", title: "Cached conversation", updated: "2026-11-19", turns: 1 };
  try {
    globalThis.fetch = async () => Response.json({ threads: [thread] });
    assert.deepEqual(await getThreads({ withStatus: true }), { rows: [thread], error: null, fromCache: false });
    globalThis.fetch = async () => { throw new Error("offline"); };
    assert.deepEqual(await getThreads({ withStatus: true }), { rows: [thread], error: "offline", fromCache: true });
    assert.deepEqual(await getThreads(), [thread]);
    storage.clear();
    globalThis.fetch = async () => new Response("unavailable", { status: 503 });
    const failure = await getThreads({ withStatus: true });
    assert.deepEqual(failure.rows, []); assert.equal(failure.fromCache, true); assert.match(failure.error!, /HTTP 503/);
    globalThis.fetch = async () => Response.json({ threads: [] });
    assert.deepEqual(await getThreads({ withStatus: true }), { rows: [], error: null, fromCache: false });
  } finally { globalThis.fetch = previous; }
});

function run(question: string, created_at: string, id?: string, answer?: string): RunInfo {
  return { id, question, answer: answer ?? `a:${question}`, tables: [], suggestions: [], created_at };
}

test("rememberCachedThread retains locally completed threads for recents fallback", async () => {
  installLocalStorage();
  rememberCachedThread("t-local", "Investigate lineup fit");
  rememberCachedThread("t-local", "Follow up on the cap impact");
  const previous = globalThis.fetch;
  globalThis.fetch = async () => { throw new Error("offline"); };
  try {
    const rows = await getThreads();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, "t-local");
    assert.equal(rows[0].title, "Investigate lineup fit");
    assert.equal(rows[0].turns, 4);
  } finally {
    globalThis.fetch = previous;
  }
});

test("appendCachedRun persists runs oldest-first and dedupes repeats", () => {
  installLocalStorage();
  appendCachedRun("t-1", run("q1", "2026-09-27T20:00:00Z"));
  appendCachedRun("t-1", run("q2", "2026-09-27T20:01:00Z"));
  appendCachedRun("t-1", run("q2", "2026-09-27T20:01:00Z"));
  const cached = loadCachedRuns("t-1");
  assert.deepEqual(cached.map((r) => r.question), ["q1", "q2"]);
});

test("loadCachedRuns self-heals a stale newest-first cache", () => {
  const store = installLocalStorage();
  const key = "dime_runs__t-9";
  store.set(key, JSON.stringify([
    run("q2", "2026-09-27T20:01:00Z"),
    run("q1", "2026-09-27T20:00:00Z"),
  ]));
  const cached = loadCachedRuns("t-9");
  assert.deepEqual(cached.map((r) => r.question), ["q1", "q2"]);
});

test("getRuns returns oldest-first when the server sends newest-first", async () => {
  installLocalStorage();
  const seen: string[] = [];
  (globalThis as Record<string, unknown>).fetch = async (url: string) => {
    seen.push(String(url));
    return {
      ok: true,
      json: async () => ({
        runs: [
          run("q2", "2026-09-27T20:01:00Z"),
          run("q1", "2026-09-27T20:00:00Z"),
        ],
      }),
    };
  };
  try {
    const runs = await getRuns("t-2");
    assert.deepEqual(runs.map((r) => r.question), ["q1", "q2"]);

    assert.match(seen[0], /\/threads\/t-2\/runs\?client=/);
    assert.doesNotMatch(seen[0], /\$\{/);

    assert.deepEqual(loadCachedRuns("t-2").map((r) => r.question), ["q1", "q2"]);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("getRuns falls back to the local cache after a deploy wipe", async () => {
  installLocalStorage();
  appendCachedRun("t-3", run("q1", "2026-09-27T20:00:00Z"));
  (globalThis as Record<string, unknown>).fetch = async () => ({
    ok: true,
    json: async () => ({ runs: [] }),
  });
  try {
    const runs = await getRuns("t-3");
    assert.deepEqual(runs.map((r) => r.question), ["q1"]);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("getRuns merges a partial post-wipe server instead of clobbering local runs", async () => {
  
  
  installLocalStorage();
  appendCachedRun("t-4", run("q1", "2026-09-27T20:00:00Z"));
  appendCachedRun("t-4", run("q2", "2026-09-27T20:01:00Z"));
  (globalThis as Record<string, unknown>).fetch = async () => ({
    ok: true,
    json: async () => ({
      runs: [run("q2", "2026-09-27T20:01:00Z")],
    }),
  });
  try {
    const runs = await getRuns("t-4");
    assert.deepEqual(runs.map((r) => r.question), ["q1", "q2"]);
    
    assert.deepEqual(loadCachedRuns("t-4").map((r) => r.question), ["q1", "q2"]);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("getRuns picks up server-only runs this browser never cached", async () => {
  installLocalStorage();
  appendCachedRun("t-5", run("q1", "2026-09-27T20:00:00Z"));
  (globalThis as Record<string, unknown>).fetch = async () => ({
    ok: true,
    json: async () => ({
      runs: [
        run("q3", "2026-09-27T20:02:00Z"),
        run("q2", "2026-09-27T20:01:00Z"),
      ],
    }),
  });
  try {
    const runs = await getRuns("t-5");
    assert.deepEqual(runs.map((r) => r.question), ["q1", "q2", "q3"]);
    assert.deepEqual(loadCachedRuns("t-5").map((r) => r.question), ["q1", "q2", "q3"]);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("getRuns dedupes a server run already in the local cache", async () => {
  installLocalStorage();
  appendCachedRun("t-6", run("q1", "2026-09-27T20:00:00Z"));
  (globalThis as Record<string, unknown>).fetch = async () => ({
    ok: true,
    json: async () => ({ runs: [run("q1", "2026-09-27T20:00:00Z")] }),
  });
  try {
    const runs = await getRuns("t-6");
    assert.deepEqual(runs.map((r) => r.question), ["q1"]);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("getRuns dedupes a server run whose created_at is skewed vs the local copy", async () => {
  
  
  
  installLocalStorage();
  appendCachedRun("t-7", run("q1", "2026-09-27T20:00:12Z"));
  (globalThis as Record<string, unknown>).fetch = async () => ({
    ok: true,
    json: async () => ({ runs: [run("q1", "2026-09-27T20:00:03Z")] }),
  });
  try {
    const runs = await getRuns("t-7");
    assert.deepEqual(runs.map((r) => r.question), ["q1"]);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("getRuns dedupes on run id even when the server timestamp drifts far", async () => {
  installLocalStorage();
  appendCachedRun("t-10", run("q1", "2026-09-27T20:00:00Z", "run-abc"));
  (globalThis as Record<string, unknown>).fetch = async () => ({
    ok: true,
    json: async () => ({ runs: [run("q1", "2026-09-27T20:42:00Z", "run-abc")] }),
  });
  try {
    const runs = await getRuns("t-10");
    assert.deepEqual(runs.map((r) => r.question), ["q1"]);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("getRuns keeps a genuinely repeated question outside the skew window", async () => {
  
  installLocalStorage();
  appendCachedRun("t-11", run("q1", "2026-09-27T20:00:00Z"));
  (globalThis as Record<string, unknown>).fetch = async () => ({
    ok: true,
    json: async () => ({ runs: [run("q1", "2026-09-27T20:30:00Z")] }),
  });
  try {
    const runs = await getRuns("t-11");
    assert.deepEqual(runs.map((r) => r.question), ["q1", "q1"]);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("getRuns keeps identical Q/A asked 5 min apart when ids differ", async () => {
  
  
  
  installLocalStorage();
  appendCachedRun("t-12", run("q1", "2026-09-27T20:00:00Z", "run-first"));
  (globalThis as Record<string, unknown>).fetch = async () => ({
    ok: true,
    json: async () => ({ runs: [run("q1", "2026-09-27T20:05:00Z", "run-second")] }),
  });
  try {
    const runs = await getRuns("t-12");
    assert.deepEqual(runs.map((r) => r.question), ["q1", "q1"]);
    assert.deepEqual(runs.map((r) => r.id), ["run-first", "run-second"]);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("getRuns collapses on id even when content drifted", async () => {
  
  installLocalStorage();
  appendCachedRun("t-13", run("q1", "2026-09-27T20:00:00Z", "run-x"));
  const serverRun = run("q1-changed", "2026-09-27T21:00:00Z", "run-x");
  serverRun.answer = "a:q1 (edited)";
  (globalThis as Record<string, unknown>).fetch = async () => ({
    ok: true,
    json: async () => ({ runs: [serverRun] }),
  });
  try {
    const runs = await getRuns("t-13");
    assert.equal(runs.length, 1);
    assert.equal(runs[0].id, "run-x");
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("getRuns merges a one-sided-id pair when the answers overlap, keeps distinct answers apart", async () => {
  
  
  installLocalStorage();
  appendCachedRun("t-14", run("q1", "2026-09-27T20:00:12Z"));
  (globalThis as Record<string, unknown>).fetch = async () => ({
    ok: true,
    json: async () => ({ runs: [run("q1", "2026-09-27T20:00:03Z", "run-new")] }),
  });
  try {
    const runs = await getRuns("t-14");
    assert.deepEqual(runs.map((r) => r.id), ["run-new"]);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }

  installLocalStorage();
  appendCachedRun("t-14b", run("q1", "2026-09-27T20:00:12Z", undefined, "a:first answer"));
  (globalThis as Record<string, unknown>).fetch = async () => ({
    ok: true,
    json: async () => ({ runs: [run("q1", "2026-09-27T20:00:03Z", "run-new", "a:different answer entirely")] }),
  });
  try {
    const runs = await getRuns("t-14b");
    assert.deepEqual(runs.length, 2);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }

  installLocalStorage();
  appendCachedRun("t-14c", run("q1", "2026-09-27T20:00:12Z", undefined, "partial answer text"));
  (globalThis as Record<string, unknown>).fetch = async () => ({
    ok: true,
    json: async () => ({ runs: [run("q1", "2026-09-27T20:00:03Z", "run-new", "partial answer text with the completion")] }),
  });
  try {
    const runs = await getRuns("t-14c");
    assert.deepEqual(runs.map((r) => r.id), ["run-new"]);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("appendCachedRun keeps a repeat question when the run id is new", () => {
  
  
  
  installLocalStorage();
  appendCachedRun("t-15", run("q1", "2026-09-27T20:00:00Z", "run-one"));
  appendCachedRun("t-15", run("q1", "2026-09-27T20:00:01Z", "run-one"));
  appendCachedRun("t-15", run("q1", "2026-09-27T20:00:02Z", "run-two"));
  const cached = loadCachedRuns("t-15");
  assert.deepEqual(cached.map((r) => r.id), ["run-one", "run-two"]);
});

type SseMock = {
  emit: (event: string) => void;
  end: () => void;
};




function installSseMock(runTimeoutHeader: string | null = null): SseMock {
  const encoder = new TextEncoder();
  const queue: Uint8Array[] = [];
  const pending: ((r: { done: boolean; value?: Uint8Array }) => void)[] = [];
  const rejectors: ((e: Error) => void)[] = [];
  const reader = {
    read(): Promise<{ done: boolean; value?: Uint8Array }> {
      const next = queue.shift();
      if (next) return Promise.resolve({ done: false, value: next });
      return new Promise((resolve, reject) => {
        pending.push(resolve);
        rejectors.push(reject);
      });
    },
  };
  const api: SseMock = {
    emit(event: string) {
      const chunk = encoder.encode(
        `event: ${event}\ndata: ${JSON.stringify({})}\n\n`,
      );
      const resolve = pending.shift();
      if (resolve) {
        rejectors.shift();
        resolve({ done: false, value: chunk });
      } else {
        queue.push(chunk);
      }
    },
    end() {
      let resolve = pending.shift();
      while (resolve) {
        rejectors.shift();
        resolve({ done: true });
        resolve = pending.shift();
      }
    },
  };
  (globalThis as Record<string, unknown>).fetch = async (
    _url: string,
    init?: { signal?: AbortSignal },
  ) => {
    init?.signal?.addEventListener(
      "abort",
      () => {
        const err = new DOMException("The operation was aborted.", "AbortError");
        let reject = rejectors.shift();
        while (reject) {
          reject(err);
          reject = rejectors.shift();
        }
      },
      { once: true },
    );
    return {
      ok: true,
      headers: { get: (name: string) => name === "x-dime-run-timeout-ms" ? runTimeoutHeader : "text/event-stream" },
      body: { getReader: () => reader },
    };
  };
  return api;
}

function streamHandlers() {  const events: string[] = [];
  const errors: string[] = [];
  let done = false;
  return {
    events,
    errors,
    handlers: {
      onEvent: (type: string) => {
        events.push(type);
      },
      onDone: () => {
        done = true;
      },
      onError: (message: string) => {
        errors.push(message);
      },
    },
    wasDone: () => done,
  };
}







async function settle(rounds = 25) {
  for (let i = 0; i < rounds; i++) await Promise.resolve();
}





async function advance(t: { mock: { timers: { tick: (ms: number) => void } } }, ms: number) {
  await settle();
  t.mock.timers.tick(ms);
  await settle();
}

test("watchdog: no bytes for 90s aborts with an idle error", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  installSseMock();
  const s = streamHandlers();
  try {
    const p = postChatStream("q", null, s.handlers);
    await advance(t, 95_000);
    await p;
    assert.deepEqual(s.errors, [
      "No response from the server for 90s. The backend may be down - try again in a moment.",
    ]);
    assert.equal(s.wasDone(), false);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("watchdog: pings-only stream never aborts on progress", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  const sse = installSseMock();
  const s = streamHandlers();
  try {
    const p = postChatStream("q", null, s.handlers);
    
    
    for (let i = 0; i < 13; i++) {
      sse.emit("ping");
      await advance(t, 15_000);
    }
    assert.deepEqual(s.errors, []);

    sse.emit("graph_end");
    await Promise.resolve();
    sse.end();
    await p;
    assert.equal(s.wasDone(), true);
    assert.deepEqual(s.errors, []);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("watchdog: dead connection still aborts on idle after 90s", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  installSseMock();
  const s = streamHandlers();
  try {
    const p = postChatStream("q", null, s.handlers);
    await advance(t, 95_000);
    await p;
    assert.deepEqual(s.errors, [
      "No response from the server for 90s. The backend may be down - try again in a moment.",
    ]);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("watchdog: fallback absolute ceiling fires even with real events flowing", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  const sse = installSseMock();
  const s = streamHandlers();
  try {
    const p = postChatStream("q", null, s.handlers);
    
    
    for (let i = 0; i < 17; i++) {
      sse.emit("message");
      await advance(t, 30_000);
    }
    await p;
    assert.deepEqual(s.errors, [
      "This run is taking longer than the live window, but it continues on the server - reload this thread in a few minutes to see the completed answer.",
    ]);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("watchdog: server-advertised budget shortens the ceiling with grace", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  const sse = installSseMock("60000");
  const s = streamHandlers();
  try {
    const p = postChatStream("q", null, s.handlers);
    sse.emit("message");
    await advance(t, 30_000);
    sse.emit("message");
    await advance(t, 30_000);
    assert.deepEqual(s.errors, []);
    sse.emit("message");
    await advance(t, 20_000);
    await p;
    assert.deepEqual(s.errors, [
      "This run is taking longer than the live window, but it continues on the server - reload this thread in a few minutes to see the completed answer.",
    ]);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("watchdog: server budget above the fallback extends the ceiling", async (t) => {
  t.mock.timers.enable({ apis: ["setInterval", "Date"] });
  const sse = installSseMock("900000");
  const s = streamHandlers();
  try {
    const p = postChatStream("q", null, s.handlers);
    for (let i = 0; i < 17; i++) {
      sse.emit("message");
      await advance(t, 30_000);
    }
    assert.deepEqual(s.errors, []);
    sse.end();
    await p;
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("searchThreads encodes the phrase in the query param", async () => {
  installLocalStorage();
  const seen: string[] = [];
  (globalThis as Record<string, unknown>).fetch = async (url: string) => {
    seen.push(String(url));
    return {
      ok: true,
      json: async () => ({ threads: [{ id: "t-1", title: "Cap sheet questions", updated: "2026-12-01T10:00:00Z", turns: 2 }] }),
    };
  };
  try {
    const { searchThreads } = await import("./api");
    const rows = await searchThreads("stealth taxation window");
    assert.equal(rows?.length, 1);
    assert.match(seen[0], /\/threads\?client=[^&]*&query=stealth%20taxation%20window/);
    const empty = await searchThreads("   ");
    assert.equal(empty, null);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("renameThread patches the owner-scoped title and preserves cached recency", async () => {
  installLocalStorage();
  const first = { id: "t-new", title: "Newest question", updated: "2026-12-12T10:00:00Z", turns: 2 };
  const second = { id: "t-old", title: "Oldest question", updated: "2026-12-01T10:00:00Z", turns: 4 };
  const previous = globalThis.fetch;
  const previousWindow = globalThis.window;
  (globalThis as Record<string, unknown>).window = { localStorage: globalThis.localStorage, crypto: globalThis.crypto };
  const patches: { url: string; body: string }[] = [];
  try {
    globalThis.fetch = async () => Response.json({ threads: [first, second] });
    assert.deepEqual((await getThreads()).map(row => row.id), ["t-new", "t-old"]);
    globalThis.fetch = async (input, init) => {
      patches.push({ url: String(input), body: String(init?.body) });
      return Response.json({ ok: true, title: "Boston apron constraints", thread: { ...second, title: "Boston apron constraints" } });
    };
    const renamed = await renameThread("t-old", "Boston apron constraints");
    assert.equal(renamed.title, "Boston apron constraints");
    assert.equal(patches.length, 1);
    assert.match(patches[0].url, /\/api\/threads\/t-old$/);
    assert.equal(JSON.parse(patches[0].body).title, "Boston apron constraints");
    assert.match(JSON.parse(patches[0].body).client, /^anon:/);
    globalThis.fetch = async () => { throw new Error("offline"); };
    const cached = await getThreads();
    assert.deepEqual(cached.map(row => row.id), ["t-new", "t-old"], "rename never changes recency order");
    assert.equal(cached[1].title, "Boston apron constraints");
    assert.equal(cached[1].updated, second.updated);
  } finally {
    globalThis.fetch = previous;
    if (previousWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else globalThis.window = previousWindow;
  }
});

test("renameThread failures leave the cached title unchanged", async () => {
  installLocalStorage();
  const row = { id: "t-fail", title: "Original title", updated: "2026-12-12T10:00:00Z", turns: 2 };
  const previous = globalThis.fetch;
  try {
    globalThis.fetch = async () => Response.json({ threads: [row] });
    await getThreads();
    globalThis.fetch = async () => Response.json({ detail: "store unavailable" }, { status: 503 });
    await assert.rejects(() => renameThread("t-fail", "Replacement"), /store unavailable/);
    globalThis.fetch = async () => { throw new Error("offline"); };
    assert.equal((await getThreads())[0].title, "Original title");
  } finally {
    globalThis.fetch = previous;
  }
});

test("setThreadArchived patches the owner-scoped archive route and flags the cached row archived and retains it", async () => {
  const store = installLocalStorage();
  const seen: { url: string; method?: string; body?: string }[] = [];
  (globalThis as Record<string, unknown>).fetch = async (url: string, init?: { method?: string; body?: string }) => {
    seen.push({ url: String(url), method: init?.method, body: init?.body });
    return {
      ok: true,
      json: async () => ({ ok: true, archived: true, archived_at: "2026-12-12T00:00:00Z" }),
    };
  };
  try {
    const { rememberCachedThread, setThreadArchived, getThreads } = await import("./api");
    rememberCachedThread("t-arch", "apron question for Boston");
    const result = await setThreadArchived("t-arch", true);
    assert.equal(result.ok, true);
    assert.equal(result.archived, true);
    assert.match(seen[0].url, /\/threads\/t-arch\/archive$/);
    assert.equal(seen[0].method, "PATCH");
    assert.match(String(seen[0].body), /"archived":true/);
    assert.match(String(seen[0].body), /"client":/);
    const cachedRaw = [...store.keys()].filter(key => key.startsWith("dime_threads_"));
    assert.equal(cachedRaw.length, 1);
    const rows = JSON.parse(String(store.get(cachedRaw[0]))) as { id: string; archived?: boolean; archived_at?: string }[];
    const row = rows.find(item => item.id === "t-arch");
    assert.ok(row, "archived thread rows are retained in the offline cache so title and recency survive");
    assert.equal(row?.archived, true, "the retained row is flagged archived so active views filter it out");
    assert.equal(row?.archived_at, "2026-12-12T00:00:00Z");
    void getThreads;
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("getThreads exclude scope does not resurrect cached archived rows", async () => {
  installLocalStorage();
  const active = { id: "t-active", title: "Active conversation", updated: "2026-12-01T10:00:00Z", turns: 2 };
  const archived = { id: "t-hidden", title: "Archived conversation", updated: "2026-12-02T10:00:00Z", turns: 2, archived: true, archived_at: "2026-12-12T10:00:00Z" };
  const seen: string[] = [];
  const previous = globalThis.fetch;
  try {
    globalThis.fetch = async input => {
      seen.push(String(input));
      return Response.json({ threads: [active, archived] });
    };
    await getThreads({ archived: "all" });
    globalThis.fetch = async input => {
      seen.push(String(input));
      return Response.json({ threads: [active] });
    };
    const rows = await getThreads({ archived: "exclude" });
    assert.deepEqual(rows.map(row => row.id), ["t-active"]);
    assert.match(seen[1], /archived=exclude/);
  } finally {
    globalThis.fetch = previous;
  }
});

test("setThreadArchived surfaces server errors", async () => {
  installLocalStorage();
  (globalThis as Record<string, unknown>).fetch = async () => ({
    ok: false,
    status: 404,
    json: async () => ({ ok: false, error: "thread not found" }),
  });
  try {
    const { setThreadArchived } = await import("./api");
    const result = await setThreadArchived("t-missing", true);
    assert.equal(result.ok, false);
    assert.match(String(result.error), /thread not found/);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("searchThreads passes the archived scope and listArchivedThreads hits the only-scope", async () => {
  installLocalStorage();
  const seen: string[] = [];
  (globalThis as Record<string, unknown>).fetch = async (url: string) => {
    seen.push(String(url));
    return {
      ok: true,
      json: async () => ({ threads: [{ id: "t-1", title: "Cap sheet questions", updated: "2026-12-01T10:00:00Z", turns: 2, archived: true }] }),
    };
  };
  try {
    const { searchThreads, listArchivedThreads } = await import("./api");
    const rows = await searchThreads("apron", "only");
    assert.equal(rows?.length, 1);
    assert.match(seen[0], /archived=only/);
    await listArchivedThreads();
    assert.match(seen[1], /archived=only/);
    assert.ok(!seen[1].includes("query="), "listing archived threads does not require a query");
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("archive state survives follow-up run writes and clears only on restore", async () => {
  installLocalStorage();
  rememberCachedThread("t-seq", "Boston second apron constraints");
  const archivedRow = { id: "t-seq", title: "Boston second apron constraints", updated: "2026-12-12T10:00:00Z", turns: 2, archived: true, archived_at: "2026-12-12T11:00:00Z" };
  const restoredRow = { id: "t-seq", title: "Boston second apron constraints", updated: "2026-12-12T10:00:00Z", turns: 2 };
  let archived = true;
  (globalThis as Record<string, unknown>).fetch = async (url: string, init?: { method?: string }) => {
    if (init?.method === "PATCH") {
      const payload = archived
        ? { ok: true, archived: true, archived_at: "2026-12-12T11:00:00Z", thread: archivedRow }
        : { ok: true, archived: false, thread: restoredRow };
      return { ok: true, json: async () => payload };
    }
    throw new Error("offline");
  };
  try {
    const { setThreadArchived, loadThreadArchiveMap } = await import("./api");
    const archiveResult = await setThreadArchived("t-seq", true);
    assert.equal(archiveResult.ok, true);
    assert.equal(loadThreadArchiveMap()["t-seq"], "2026-12-12T11:00:00Z", "archive state is tracked apart from the active cache");

    rememberCachedThread("t-seq", "Follow-up");

    const active = await getThreads();
    assert.equal(active.length, 0, "a follow-up run write never resurrects an archived thread into recents");
    const archivedScope = await getThreads({ archived: "only" });
    assert.equal(archivedScope.length, 1, "the archived thread survives in the archived scope");
    assert.equal(archivedScope[0].title, "Boston second apron constraints", "the saved title survives the follow-up write");
    assert.equal(archivedScope[0].archived, true);

    archived = false;
    const restoreResult = await setThreadArchived("t-seq", false);
    assert.equal(restoreResult.ok, true);
    assert.equal(loadThreadArchiveMap()["t-seq"], undefined, "restore clears the archive state");
    const activeAfter = await getThreads();
    assert.equal(activeAfter.length, 1, "restored threads return to recents");
    assert.equal(activeAfter[0].title, "Boston second apron constraints");
    assert.equal(activeAfter[0].updated, "2026-12-12T10:00:00Z", "restore preserves the original recency");
    assert.equal(activeAfter[0].archived, undefined);
    assert.equal((await getThreads({ archived: "only" })).length, 0, "restored threads leave the archived scope");
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("undoing an archive restore keeps the thread visible across run writes", async () => {
  installLocalStorage();
  rememberCachedThread("t-undo", "Original apron question");
  let archived = true;
  (globalThis as Record<string, unknown>).fetch = async (_url: string, init?: { method?: string }) => {
    if (init?.method === "PATCH") {
      return { ok: true, json: async () => ({ ok: true, archived, archived_at: archived ? "2026-12-12T11:00:00Z" : "", thread: { id: "t-undo", title: "Original apron question", updated: "2026-12-12T10:00:00Z", turns: 2 } }) };
    }
    throw new Error("offline");
  };
  try {
    const { setThreadArchived } = await import("./api");
    await setThreadArchived("t-undo", true);
    archived = false;
    await setThreadArchived("t-undo", false);
    rememberCachedThread("t-undo", "Another follow-up");
    const active = await getThreads();
    assert.equal(active.length, 1, "after an undo the thread stays in recents across later run writes");
    assert.equal(active[0].archived, undefined);
  } finally {
    delete (globalThis as Record<string, unknown>).fetch;
  }
});

test("SQL reruns use the browser owner and preserve source revisions and typed failures", async () => {
  const { rerunSql, SqlExecutionError } = await import("./api");
  const previous = globalThis.fetch;
  const previousWindow = globalThis.window;
  const storage = installLocalStorage();
  storage.set("dime_client", "anon:fixture-analyst");
  (globalThis as Record<string, unknown>).window = { localStorage: globalThis.localStorage, crypto: globalThis.crypto };
  const id = "a".repeat(32);
  const ref = { table: "src_" + id, id, revision: 2, project_id: "p1", title: "Fictional grades", row_count: 2, updated_at: new Date().toISOString() };
  const sql = "select count(*) n from " + ref.table;
  try {
    globalThis.fetch = async (_url, init) => {
      assert.equal(new Headers(init?.headers).get("x-dime-owner"), "anon:fixture-analyst");
      assert.deepEqual(JSON.parse(String(init?.body)), { sql, offset: 0, limit: 25 });
      return Response.json({ ok: true, rows: { columns: ["n"], rows: [{ n: 2 }], sources: [ref] } });
    };
    const result = await rerunSql(sql, { offset: 0, limit: 25 });
    assert.deepEqual(result.sources, [ref]);
    globalThis.fetch = async () => Response.json({ ok: false, error: "Unknown table", error_kind: "validation" }, { status: 422 });
    await assert.rejects(rerunSql(sql), error => error instanceof SqlExecutionError && error.kind === "validation" && error.message === "Unknown table");
  } finally {
    globalThis.fetch = previous;
    if (previousWindow === undefined) delete (globalThis as Record<string, unknown>).window;
    else globalThis.window = previousWindow;
  }
});
test("reopened chats use the captured revision and current tool labels offline", async () => {
  installLocalStorage();
  const previous = globalThis.fetch;
  const cached = {
    ...run("Read my contracts", "2026-09-27T20:00:00Z"),
    snapshot: {
      text: "The contract amount is in the ledger.",
      carry: { sources: [{ label: "query_project_source", tool: "query_project_source",
        data: { sources: [{ title: "Contract ledger", revision: 3 }] } }] },
      tools: [{ name: "query_project_source", status: "ok", label: "Looked up data" }],
    },
  };
  appendCachedRun("ledger-chat", cached);
  try {
    globalThis.fetch = async () => { throw new Error("offline"); };
    const [turn] = await loadChatRuns("ledger-chat");
    assert.equal(turn.snapshot.carry?.sources?.[0]?.label, "Contract ledger · v3");
    assert.equal(turn.snapshot.tools[0]?.label, "Queried project data");
  } finally {
    globalThis.fetch = previous;
  }
});
