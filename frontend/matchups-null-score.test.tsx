import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

function installDom() {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=matchups" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLButtonElement: dom.window.HTMLButtonElement,
    HTMLAnchorElement: dom.window.HTMLAnchorElement,
    HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
    HTMLSelectElement: dom.window.HTMLSelectElement,
    SVGElement: dom.window.SVGElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    NodeFilter: dom.window.NodeFilter,
    MutationObserver: dom.window.MutationObserver,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    MouseEvent: dom.window.MouseEvent,
    PointerEvent: dom.window.PointerEvent,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame?.bind(dom.window) ?? ((callback: FrameRequestCallback) => setTimeout(() => callback(performance.now()), 0)),
    cancelAnimationFrame: dom.window.cancelAnimationFrame?.bind(dom.window) ?? clearTimeout,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  if (!dom.window.matchMedia) {
    dom.window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => {},
      removeListener: () => {},
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => false,
    })) as unknown as typeof dom.window.matchMedia;
    Object.assign(globalThis, { matchMedia: dom.window.matchMedia });
  }
  if (!dom.window.ResizeObserver) {
    const resizeObserver = class { observe() {} unobserve() {} disconnect() {} };
    Object.assign(dom.window, { ResizeObserver: resizeObserver });
    Object.assign(globalThis, { ResizeObserver: resizeObserver });
  }
  return dom;
}

const nullScoreGame = {
  id: "0022400123",
  away: { abbr: "LAL", name: "Los Angeles Lakers", record: "30-19", net_rating: 2.1, off_rating: 115.2, def_rating: 113.1, pace: 99.4, ts_pct: 58.1, fg3_pct: 36.2, form: ["W", "W", "L", "W", "L"], injuries: [] },
  home: { abbr: "BOS", name: "Boston Celtics", record: "34-15", net_rating: 4.5, off_rating: 118.3, def_rating: 113.8, pace: 98.1, ts_pct: 59.4, fg3_pct: 37.8, form: ["W", "W", "W", "L", "W"], injuries: [] },
  time: "Final",
  network: "ESPN",
  date: "2025-01-23",
  home_score: null,
  away_score: null,
};

function installFetch(scoreRow: Record<string, unknown>) {
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/matchups")) {
      return Response.json({ ok: true, date: "2025-01-23", season: "2024-25", games: [nullScoreGame] });
    }
    if (url.includes("/api/sql/rerun")) {
      return Response.json({
        ok: true,
        rows: { columns: ["GAME_ID", "HOME_TEAM_PTS", "VISITOR_TEAM_PTS"], rows: [scoreRow], ms: 4, capped: false },
      });
    }
    return Response.json({ ok: false, error: "mocked" });
  };
  return previousFetch;
}

async function renderView(dom: JSDOM) {
  const container = dom.window.document.getElementById("root")!;
  const { createElement } = await import("react");
  const { default: MatchupsView } = await import("./components/dime/views/MatchupsView");
  const root = createRoot(container);
  await act(async () => {
    root.render(createElement(MatchupsView));
  });
  for (let i = 0; i < 6; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });
  }
  return { container, root };
}

test("scoreValue treats warehouse nulls as missing, never zero", async () => {
  const { scoreValue } = await import("./components/dime/views/MatchupsView");
  assert.equal(scoreValue(null), null);
  assert.equal(scoreValue(undefined), null);
  assert.equal(scoreValue(""), null);
  assert.equal(scoreValue("abc"), null);
  assert.equal(scoreValue(0), 0);
  assert.equal(scoreValue(118), 118);
  assert.equal(scoreValue("107"), 107);
});

test("matchup masthead never fabricates a 0-0 scoreline from null pts", async () => {
  const dom = installDom();
  const previousFetch = installFetch({ GAME_ID: "0022400123", HOME_TEAM_PTS: null, VISITOR_TEAM_PTS: null });
  try {
    const { container, root } = await renderView(dom);
    const masthead = container.querySelector("[aria-label='Los Angeles Lakers at Boston Celtics']");
    assert.ok(masthead, "masthead renders");
    const text = masthead!.textContent ?? "";
    assert.ok(!text.includes("0–0"), `fabricated 0-0 scoreline must not render, got: ${text}`);
    assert.ok(!/\b0\b/.test(text.replace(/\d+-\d+/g, "").replace("30-19", "").replace("34-15", "")), "no zero score digits");
    assert.ok(text.includes("—"), "missing scores render as dashes");
    assert.ok(text.includes("Final"), "game status still renders");
    await act(async () => root.unmount());
  } finally {
    globalThis.fetch = previousFetch;
  }
});

test("matchup masthead still renders honestly-backfilled real scores", async () => {
  const dom = installDom();
  const previousFetch = installFetch({ GAME_ID: "0022400123", HOME_TEAM_PTS: 118, VISITOR_TEAM_PTS: 107 });
  try {
    const { container, root } = await renderView(dom);
    const masthead = container.querySelector("[aria-label='Los Angeles Lakers at Boston Celtics']");
    assert.ok(masthead, "masthead renders");
    const text = masthead!.textContent ?? "";
    assert.ok(text.includes("107"), "visitor score renders");
    assert.ok(text.includes("118"), "home score renders");
    await act(async () => root.unmount());
  } finally {
    globalThis.fetch = previousFetch;
  }
});
