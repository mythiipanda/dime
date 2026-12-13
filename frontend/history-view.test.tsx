import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

const careerPayload = {
  ok: true,
  rows: [
    { season: "1996-97", end_year: 1997, pts: 28.2, reb: 6.5, ast: 5.9, fg_pct: 0.49, fg3_pct: 0.37, min: 31.9, gp: 80, raptor: 5.1, team_abbreviation: "CHI" },
    { season: "2009-10", end_year: 2010, pts: 0.0, reb: 0.0, ast: 0.0, fg_pct: 0.0, fg3_pct: 0.0, min: 0.1, gp: 1, raptor: null, team_abbreviation: "CHI" },
  ],
  meta: { player_id: 893, player: "Michael Jordan" },
};

const compsPayload = {
  ok: true,
  qualified: true,
  player: { name: "Michael Jordan", id: 893, season: "1996-97", archetype: "high-usage creator" },
  rows: [
    {
      PLAYER: "Kobe Bryant",
      PLAYER_ID: 977,
      TEAM: "LAL",
      season: "2008-09",
      age: 30,
      similarity: 90.9,
      archetype: "high-usage creator",
      shared_archetype: true,
      drivers: [
        { stat: "scoring volume (PTS/36)", target: 31.2, comp: 30.8 },
        { stat: "free-throw efficiency", target: 0.833, comp: 0.856 },
        { stat: "usage rate", target: 0.336, comp: 0.321 },
      ],
    },
  ],
  meta: { features: ["PTS36", "REB36", "AST36"], feature_labels: { PTS36: "scoring volume (PTS/36)", REB36: "rebounding (REB/36)", AST36: "playmaking (AST/36)" } },
};
(compsPayload.player as Record<string, unknown>).z = { PTS36: 2.1, REB36: -0.4, AST36: 1.2 };
(compsPayload.rows[0] as Record<string, unknown>).z = { PTS36: 2.0, REB36: -0.3, AST36: 0.9 };

const unqualifiedPayload = {
  ok: true,
  qualified: false,
  player: { name: "Michael Jordan", id: 893, season: "2009-10" },
  rows: [],
  qualification: { gp: 1, min_pg: 0.1, total_min: 0.1, rule: "gp>=25 and gp*min>=500 total minutes" },
  qualifying_seasons: ["1996-97"],
  meta: { source: "warehouse:silver_hist_player_seasons", season: "2009-10" },
};

function installDomGlobals(dom: JSDOM) {
  if (!dom.window.matchMedia) {
    Object.assign(dom.window, {
      matchMedia: (query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => {},
        removeListener: () => {},
        addEventListener: () => {},
        removeEventListener: () => {},
        dispatchEvent: () => false,
      }),
    });
  }
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    HTMLInputElement: dom.window.HTMLInputElement,
    HTMLFieldSetElement: dom.window.HTMLFieldSetElement,
    HTMLButtonElement: dom.window.HTMLButtonElement,
    HTMLSelectElement: dom.window.HTMLSelectElement,
    HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
    HTMLFormElement: dom.window.HTMLFormElement,
    MutationObserver: dom.window.MutationObserver,
    CustomEvent: dom.window.CustomEvent,
    Event: dom.window.Event,
    matchMedia: dom.window.matchMedia,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    NodeFilter: dom.window.NodeFilter,
    requestAnimationFrame: (cb: FrameRequestCallback) => setTimeout(cb, 0),
    cancelAnimationFrame: (id: number) => clearTimeout(id),
    IS_REACT_ACT_ENVIRONMENT: true,
  });
}

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

function clickSeasonRow(host: ParentNode, season: string) {
  const rows = Array.from(host.querySelectorAll("tr")) as Element[];
  const row = rows.find((r: Element) => (r.textContent ?? "").startsWith(season) && r.className.includes("cursor-pointer"));
  assert.ok(row, `season row ${season} should render in the arc table`);
  assert.equal(row.getAttribute("tabindex"), "0", "the row itself is the single keyboard-operable selection affordance");
  act(() => {
    row.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  });
}

async function chooseSelectOption(host: Element, triggerSelector: string, optionText: string) {
  const trigger = host.querySelector(triggerSelector) as HTMLElement | null;
  assert.ok(trigger, `select trigger ${triggerSelector} renders`);
  act(() => { trigger.click(); });
  await flush();
  const option = Array.from(host.ownerDocument.querySelectorAll('[role="option"]')).find((node) => (node.textContent ?? "").trim() === optionText) as HTMLElement | undefined;
  assert.ok(option, `${optionText} renders in the listbox`);
  act(() => { option.click(); });
  await flush();
}

async function boot(compsFor: (season: string) => unknown, careerFixture: unknown = careerPayload) {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=history" });
  installDomGlobals(dom);
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/history/career")) return Response.json(careerFixture);
    if (url.includes("/history/era-comps")) {
      const season = new URL(url).searchParams.get("season") ?? "";
      return Response.json(compsFor(season));
    }
    if (url.includes("/history/leaders")) return Response.json({ ok: true, rows: [], meta: {} });
    throw new Error(`Unexpected fetch ${url}`);
  };
  const { default: HistoryView } = await import("./components/dime/views/HistoryView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  return { host, root, HistoryView, restore: () => { globalThis.fetch = previousFetch; } };
}

test("each trajectory chart keeps its own honest data domain — no stretched empty seasons", async () => {
  const { host, root, HistoryView, restore } = await boot(() => compsPayload);
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    const figure = host.querySelector('figure[aria-label="RAPTOR impact trajectory"]');
    assert.ok(figure, "impact chart renders when raptor rows exist");
    const region = figure.parentElement?.textContent ?? "";
    assert.doesNotMatch(region, /coverage/, "the axis already states the covered span — no coverage suffix beside the title");
    const text = figure.textContent ?? "";
    assert.doesNotMatch(text, /09-10/, "uncovered seasons must not stretch the impact axis into dead space");
    assert.match(text, /96-97/, "covered seasons remain on the axis");
    const scoringFigure = host.querySelector('figure[aria-label="Scoring trajectory"]');
    assert.ok(scoringFigure, "scoring chart renders");
    const scoringText = scoringFigure.textContent ?? "";
    assert.match(scoringText, /09-10/, "the scoring axis spans its own full honest domain");
    assert.doesNotMatch(scoringText, /Career avg 5\.1/, "scoring panel never carries the impact series — each chart owns exactly its honest domain");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("history comp cards lead with drivers, percent-format efficiency stats", async () => {
  const { host, root, HistoryView, restore } = await boot(() => compsPayload);
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    const careerRegion = host.querySelector('[role="region"][aria-label="Jayson Tatum career season table"]');
    assert.ok(careerRegion, "career table exposes a named scroll region");
    assert.equal(careerRegion.getAttribute("tabindex"), "0", "career table scroll region is keyboard focusable");
    clickSeasonRow(host, "1996-97");
    await flush();
    const text = host.textContent ?? "";
    assert.match(text, /Kobe Bryant/);
    assert.match(text, /90\.9/);
    assert.match(text, /scoring volume/);
    assert.match(text, /31\.2/);
    assert.match(text, /30\.8/);
    assert.match(text, /83\.3%/);
    assert.match(text, /85\.6%/);
    assert.doesNotMatch(text, /0\.833/);
    assert.match(text, /33\.6%/);
    assert.match(text, /high-usage creator/);
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("history unqualified season renders the server-disclosed honest-empty, no comp rows", async () => {
  const { host, root, HistoryView, restore } = await boot(() => unqualifiedPayload);
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    clickSeasonRow(host, "2009-10");
    await flush();
    const text = host.textContent ?? "";
    assert.match(text, /does not qualify for era comparisons/i);
    assert.match(text, /at least 25 games and 500 total minutes/);
    assert.match(text, /1 game and 0 total minutes/);
    assert.doesNotMatch(text, /gp>=25|gp\*min/, "the server rule is translated instead of leaking machine syntax");
    assert.match(text, /Qualifying seasons/);
    assert.match(text, /1996-97/);
    assert.doesNotMatch(text, /Kobe Bryant/);
    assert.ok(!text.includes("No substitute data is shown"), "server-disclosed shortfall must not render the generic error state");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("a qualified-but-empty comp pool renders an honest empty state instead of a dead void", async () => {
  const emptyComps = { ...compsPayload, rows: [] };
  const { host, root, HistoryView, restore } = await boot(() => emptyComps);
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    assert.match(host.textContent ?? "", /No era neighbors in this pool/);
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("history shape chart renders paired z-profile bars for the selected comp", async () => {
  const { host, root, HistoryView, restore } = await boot(() => compsPayload);
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    clickSeasonRow(host, "1996-97");
    await flush();
    const region = host.querySelector("[data-testid='shape-chart']");
    assert.ok(region, "shape chart should render with the comp cards");
    const text = region.textContent ?? "";
    assert.match(text, /scoring volume/);
    assert.match(text, /rebounding/);
    assert.match(text, /playmaking/);
    const bars = region.querySelectorAll("[data-z]");
    assert.ok(bars.length >= 6, "each feature renders a target and a comp bar");
    const target = Array.from(bars).find((b) => b.getAttribute("data-z") === "2.1" && b.getAttribute("data-side") === "target");
    assert.ok(target, "target bar carries its z value");
    const width = (target as HTMLElement).style.width;
    assert.ok(width.endsWith("%"), "bar width is proportional");
    const pct = parseFloat(width);
    assert.ok(pct > 30 && pct <= 50, `z=2.1 clamped-at-3 width should be ~35% of the full track, got ${width}`);
    assert.match(host.textContent ?? "", /Shape vs/);
    const targetBar = Array.from(bars).find((b) => b.getAttribute("data-side") === "target" && b.getAttribute("data-z") === "2.1") as HTMLElement;
    const compBar = Array.from(bars).find((b) => b.getAttribute("data-side") === "comp" && b.getAttribute("data-z") === "2.0") as HTMLElement;
    assert.ok(compBar, "comp bar carries its z value");
    assert.equal(targetBar.style.left, compBar.style.left, "same-sign bars must anchor on the same side of center — overlap is the match");
    assert.equal(targetBar.style.right, compBar.style.right);
    assert.notEqual(targetBar.style.left, "", "positive z anchors left edge at center (extends right)");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("browser back restores the surface from the URL spine", async () => {
  const { host, root, HistoryView, restore } = await boot(() => compsPayload);
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    clickSeasonRow(host, "1996-97");
    await flush();
    const walk = host.querySelector("[data-testid='walk-comp']");
    act(() => { (walk as HTMLElement).click(); });
    await flush();
    assert.match(host.textContent ?? "", /Kobe Bryant 2008-09/);
    const params = new URLSearchParams((globalThis as any).window.location.search);
    params.set("player", "Michael Jordan");
    params.set("season", "1996-97");
    (globalThis as any).window.history.replaceState(null, "", `?${params.toString()}`);
    act(() => {
      (globalThis as any).window.dispatchEvent(new (globalThis as any).window.Event("popstate"));
    });
    await flush();
    assert.match(host.textContent ?? "", /Era-relative neighbors · Michael Jordan/, "popstate recenters the surface on the URL position");
    const compsPicker = host.querySelector("button[aria-label='Select a season to compare eras']");
    assert.match(compsPicker?.textContent ?? "", /1996-97/, "the era-comps picker carries the recentered season");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("walking a comp recenters the surface on that player-season and updates the URL", async () => {
  const { host, root, HistoryView, restore } = await boot(() => compsPayload);
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    clickSeasonRow(host, "1996-97");
    await flush();
    const walk = host.querySelector("[data-testid='walk-comp']");
    assert.ok(walk, "comp cards carry a walk affordance");
    act(() => { (walk as HTMLElement).click(); });
    await flush();
    const text = host.textContent ?? "";
    assert.match(text, /Era-relative neighbors · Kobe Bryant/, "surface recenters on the comp player-season");
    const walkedPicker = host.querySelector("button[aria-label='Select a season to compare eras']");
    assert.match(walkedPicker?.textContent ?? "", /2008-09/, "the era-comps picker carries the walked season");
    const url = (globalThis as any).window.location.href;
    assert.ok(url.includes("player=Kobe"), `URL carries the spine position, got ${url}`);
    assert.ok(url.includes("season=2008-09"), `URL carries the season, got ${url}`);
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("pin mode: pinning a season keeps it as the shape anchor while walking, URL carries the pin", async () => {
  const { host, root, HistoryView, restore } = await boot(() => compsPayload);
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    clickSeasonRow(host, "1996-97");
    await flush();
    const pinBtn = host.querySelector("[data-testid='pin-season']");
    assert.ok(pinBtn, "comps panel carries a pin affordance");
    act(() => { (pinBtn as HTMLElement).click(); });
    await flush();
    assert.match(host.textContent ?? "", /Pinned: Jayson Tatum 1996-97/, "pin chip names the pinned player-season");
    let url = (globalThis as any).window.location.href;
    assert.ok(url.includes("pin_player=Jayson"), `URL carries the pin, got ${url}`);
    assert.ok(url.includes("pin_season=1996-97"));
    const walk = host.querySelector("[data-testid='walk-comp']");
    act(() => { (walk as HTMLElement).click(); });
    await flush();
    assert.match(host.textContent ?? "", /Pinned: Jayson Tatum 1996-97/, "pin survives the walk");
    assert.match(host.textContent ?? "", /Kobe Bryant 2008-09/, "surface recentered");
    const chart = host.querySelector("[data-testid='shape-chart']");
    assert.ok(chart, "shape chart still renders after walking with a pin");
    assert.equal(chart.getAttribute("data-mode"), "pin", "shape chart anchors to the pin once walked away");
    assert.match(host.textContent ?? "", /vs pinned Jayson Tatum/, "pin overlay is labeled honestly");
    const unpin = host.querySelector("[data-testid='unpin']");
    assert.ok(unpin, "pin chip carries an unpin affordance");
    act(() => { (unpin as HTMLElement).click(); });
    await flush();
    assert.doesNotMatch(host.textContent ?? "", /Pinned:/, "unpin clears the anchor");
    url = (globalThis as any).window.location.href;
    assert.ok(!url.includes("pin_player"), "unpin clears the URL pin");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("era-window lens narrows the comp pool and rides the URL", async () => {
  const seen: string[] = [];
  const { host, root, HistoryView, restore } = await boot(() => compsPayload);
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    seen.push(String(input));
    return originalFetch(input);
  };
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    clickSeasonRow(host, "1996-97");
    await flush();
    assert.ok(host.querySelector("[data-testid='window-start']"), "window start control renders");
    assert.ok(host.querySelector("[data-testid='window-end']"), "window end control renders");
    await chooseSelectOption(host, "[data-testid='window-start']", "2003-04");
    await chooseSelectOption(host, "[data-testid='window-end']", "2010-11");
    const compsCalls = seen.filter((u) => u.includes("/history/era-comps"));
    assert.ok(
      compsCalls.some((u) => u.includes("start=2003-04") && u.includes("end=2010-11")),
      `comps refetch carries the window, got ${compsCalls.join(" | ")}`,
    );
    const url = (globalThis as any).window.location.href;
    assert.ok(url.includes("window=2003-04"), `URL carries the window lens, got ${url}`);
    assert.ok(url.includes("2010-11"));
    assert.match(host.querySelector("[data-testid='window-start']")?.textContent ?? "", /2003-04/, "the start control mirrors the chosen window");
  } finally {
    globalThis.fetch = originalFetch;
    await act(async () => root.unmount());
    restore();
  }
});

test("compare handoff: pinned pair writes compare picks and navigates; ask envelope carries the match", async () => {
  const asks: Array<{ text: string; context: unknown }> = [];
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=history" });
  installDomGlobals(dom);
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/history/career")) return Response.json(careerPayload);
    if (url.includes("/history/era-comps")) return Response.json(compsPayload);
    if (url.includes("/history/leaders")) return Response.json({ ok: true, rows: [], meta: {} });
    throw new Error(`Unexpected fetch ${url}`);
  };
  const { default: HistoryView } = await import("./components/dime/views/HistoryView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<HistoryView onAsk={(text: string, context: unknown) => asks.push({ text, context })} />));
    await flush();
    clickSeasonRow(host, "1996-97");
    await flush();
    const askBtn = host.querySelector("[data-testid='ask-match']");
    assert.ok(askBtn, "comps panel carries an ask-about-the-match entry");
    act(() => { (askBtn as HTMLElement).click(); });
    await flush();
    assert.equal(asks.length, 1);
    assert.match(asks[0].text, /match/i);
    const ctx = asks[0].context as { kind?: string; entities?: Record<string, unknown> };
    assert.equal(ctx.kind, "era_comps", "envelope carries the era-comps kind");
    assert.ok(ctx.entities?.player, "envelope carries the target player");
    assert.ok(ctx.entities?.comp, "envelope carries the comp player-season");
    const pinBtn = host.querySelector("[data-testid='pin-season']");
    act(() => { (pinBtn as HTMLElement).click(); });
    await flush();
    assert.ok(!host.querySelector("[data-testid='compare-pair']"), "compare handoff is meaningless before walking away — pin IS the target");
    const walkBtn = host.querySelector("[data-testid='walk-comp']");
    act(() => { (walkBtn as HTMLElement).click(); });
    await flush();
    const compareBtn = host.querySelector("[data-testid='compare-pair']");
    assert.ok(compareBtn, "pin chip carries a compare handoff once walked away");
    act(() => { (compareBtn as HTMLElement).click(); });
    await flush();
    const picks = JSON.parse((globalThis as any).window.localStorage.getItem("dime_compare_v1") ?? "[]");
    assert.equal(picks.length, 2, "compare handoff writes the pair into the compare surface's own state contract");
    assert.ok(picks.every((p: { id?: number; season?: string }) => typeof p.id === "number" && typeof p.season === "string"), "picks carry ids and seasons");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
  }
});


test("career header leads with identity facts — no aggregate KPI tile duplicating the charts", async () => {
  const { host, root, HistoryView, restore } = await boot(() => compsPayload);
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    const text = host.textContent ?? "";
    assert.doesNotMatch(text, /Scoring peak/, "the anchored chart callout already carries the scoring peak");
    assert.doesNotMatch(text, /Impact peak/, "the anchored chart callout already carries the impact peak");
    assert.doesNotMatch(text, /RAPTOR mean/, "no windowed aggregate wears the position of honor — the impact chart carries that story");
    assert.doesNotMatch(text, /Career FG%/, "raw unadjusted shooting is a vanity metric beside era-aware impact — the season log carries exact per-season shooting");
    assert.doesNotMatch(text, /Games played/, "the counting aggregate no longer wears monumental KPI emphasis");
    assert.ok(!host.querySelector(".ds-data-hero"), "no monumental KPI value sits in the masthead");
    assert.ok(!host.querySelector("button[aria-label='About career RAPTOR']"), "no glossary affordance is needed to decode a header stat");
    const header = host.querySelector("header");
    const band = header?.querySelector("div");
    assert.match(band?.className ?? "", /flex/, "the header composes as one flex band");
    assert.doesNotMatch(band?.className ?? "", /xl:grid-cols-12/, "identity and controls no longer scatter across a wide grid");
    assert.ok(band?.textContent?.includes("Michael Jordan"), "the header leads with the player's identity");
    assert.match(header?.textContent ?? "", /2 seasons · 81 games · 1996-97/, "self-explanatory career facts compose the tenure line");
    assert.doesNotMatch(header?.textContent ?? "", /peak RAPTOR season/, "the header carries no second-telling hero stat — the chart annotation owns the peak story");
    const heroImage = header?.querySelector("img");
    assert.equal(heroImage?.getAttribute("loading"), "eager", "the primary identity image loads eagerly");
    assert.doesNotMatch(text, /career high · 96-97/, "the header does not duplicate the chart callout");
    assert.match(text, /Career average 14\.1/, "the career scoring average lives in the scoring chart as a reference mark, where the seasons are visible");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("a one-season career states singular facts once without a self-spanning tenure", async () => {
  const oneSeasonCareer = {
    ...careerPayload,
    rows: [careerPayload.rows[0]],
  };
  const { host, root, HistoryView, restore } = await boot(() => compsPayload, oneSeasonCareer);
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    const header = host.querySelector("header")?.textContent ?? "";
    assert.match(header, /1 season · 80 games · 1996-97/);
    assert.doesNotMatch(header, /1 seasons|80 games · 1996-97 → 1996-97/);
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("era leaderboard defaults to the player's own peak season and follows the selected season", async () => {
  const { host, root, HistoryView, restore } = await boot(() => compsPayload);
  const leaderSeasons: string[] = [];
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/history/leaders")) {
      const params = new URL(url).searchParams;
      leaderSeasons.push(params.get("season") ?? "");
      const percentage = params.get("category") === "ts_pct";
      return Response.json({ ok: true, rows: [{ rank: 1, player_id: 893, player: "Michael Jordan", value: percentage ? 0.625 : 28.2, z: 1.9 }], meta: { source: "warehouse:silver_hist_player_seasons", pool: 200, normalization: "z" } });
    }
    return previousFetch(input);
  };
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    assert.ok(leaderSeasons.includes("1996-97"), `the leaderboard defaults to the player's peak season, got: ${leaderSeasons.join(",")}`);
    const text = host.textContent ?? "";
    assert.match(text, /League-wide context for Michael Jordan\u2019s 1996-97 season|League-wide context for Michael Jordan’s 1996-97 season/, "a one-line tie-in frames the module as part of the subject");
    assert.match(text, /Historical player seasons · 200 players/, "the source line is translated rather than leaking the warehouse identifier");
    assert.doesNotMatch(text, /Warehouse:silver|silver_hist_player_seasons · 200/, "the visible source line carries no machine identifier");
    const seasonTrigger = host.querySelector("button[aria-label='Leaderboard season']");
    assert.match(seasonTrigger?.textContent ?? "", /1996-97/, "the season control reflects the tied default");
    const rows = Array.from(host.querySelectorAll("section div")).filter((node) => node.textContent?.includes("Michael Jordan") && node.textContent?.includes("28.2"));
    assert.ok(rows.some((node) => node.className.includes("bg-accent-tint")), "the subject player's own row is highlighted inside the leaderboard");
    clickSeasonRow(host, "2009-10");
    await flush();
    assert.ok(leaderSeasons.includes("2009-10"), "the leaderboard follows the season selected on the career surface");
    await chooseSelectOption(host, "button[aria-label='Leaderboard season']", "2010-11");
    assert.ok(leaderSeasons.includes("2010-11"), "a manual season choice wins over the tie-in");
    assert.doesNotMatch(host.textContent ?? "", /League-wide context/, "the tie-in line disappears once the user owns the season choice");
    await chooseSelectOption(host, "button[aria-label='Leaderboard category']", "True shooting");
    assert.match(host.textContent ?? "", /62\.5%/, "percentage categories render as percentages rather than raw fractions");
    assert.doesNotMatch(host.textContent ?? "", /0\.625/, "the raw fraction does not leak into the leaderboard");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("season selection is explicit in the trajectory panel and mirrored across chart, picker and rows", async () => {
  const { host, root, HistoryView, restore } = await boot(() => compsPayload);
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    const defaultPicker = host.querySelector("button[aria-label='Select a season to compare eras']");
    assert.ok(defaultPicker, "the peak season is preselected on load — era comparisons frame the arc without a hidden first step");
    assert.match(defaultPicker?.textContent ?? "", /1996-97/, "the default selection is the career peak season, not an arbitrary year");
    assert.ok(defaultPicker?.closest("section#era-comps"), "the picker lives inside the era-comps section it controls");
    const scoring = host.querySelector('figure[aria-label="Scoring trajectory"]');
    assert.ok(scoring, "scoring chart renders");
    const point = scoring.querySelector("g[role='button'][aria-label^='96-97']");
    assert.ok(point, "chart observations expose native pressed-state selection semantics");
    act(() => {
      point.dispatchEvent(new window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    await flush();
    assert.equal(point.getAttribute("aria-pressed"), "true", "keyboard selection on the chart point selects its season");
    const pointRings = Array.from(point.querySelectorAll("circle"));
    const selectedMarker = pointRings[pointRings.length - 1];
    assert.equal(selectedMarker?.getAttribute("r"), "5", "the selected season point carries a stronger marker");
    assert.equal(selectedMarker?.getAttribute("fill"), "var(--accent-ink)", "the selected marker is a solid accent point");
    assert.ok(!host.querySelector("a[href='#era-comps']"), "the trajectory panel carries no jump link — the era-comps section below already owns the season picker");
    assert.doesNotMatch(host.textContent ?? "", /Select a season for era comparisons/, "no helper copy narrates the selection interaction in the panel header");
    const picker = host.querySelector("button[aria-label='Select a season to compare eras']");
    assert.ok(picker, "the picker renders inside the era-comps section once a season is chosen");
    assert.match(picker?.textContent ?? "", /1996-97/, "the picker mirrors the season chosen anywhere else on the surface");
    assert.ok(picker?.closest("section#era-comps"), "the picker is co-located with the era-comps section it controls");
    const selectedRow = Array.from(host.querySelectorAll("tbody tr[aria-current='true']")).find((node) => (node.textContent ?? "").startsWith("1996-97"));
    assert.ok(selectedRow, "the season log row exposes the same selected state");
    const seasonText = selectedRow.querySelector("td span");
    assert.ok(seasonText, "the season renders as text inside the clickable row");
    assert.doesNotMatch((seasonText as HTMLElement).className, /accent-ink|underline/, "the season is plain ink text, not a second link-styled affordance");
    assert.match((selectedRow.querySelector("td") as HTMLElement).className, /border-l-\[var\(--accent-ink\)\]/, "selection is carried by the row's accent edge");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("a single-team career drops the zero-information team column", async () => {
  const { host, root, HistoryView, restore } = await boot(() => compsPayload);
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    const region = host.querySelector('[role="region"][aria-label="Jayson Tatum career season table"]');
    assert.ok(region, "career table exposes a named scroll region");
    const rows = Array.from(region.querySelectorAll("tbody tr"));
    assert.equal(rows.length, 2, "both season rows render");
    for (const row of rows) {
      assert.equal(row.querySelectorAll("td").length, 9, "a single-team career pays no column width for repeated zero-information cells");
    }
    const headers = Array.from(region.querySelectorAll("thead th")).map((node) => node.textContent);
    assert.ok(!headers.includes("Team"), "the team column is gone — the header team pill already carries the single team");
    assert.ok(!region.querySelector("td[rowspan]"), "no rowspan compression hides team values");
    const cols = Array.from(region.querySelectorAll("colgroup col")) as HTMLElement[];
    assert.equal(cols.length, 9, "the column architecture matches the header");
    assert.equal(cols[1].style.width, "", "the numeric columns share the band inside the tightened table instead of leaving wide gutters");
    const wrapper = region.parentElement?.parentElement;
    assert.match(wrapper?.className ?? "", /max-w-\[42rem\]/, "the table region tightens toward its content instead of stretching to the card edge");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("a multi-team career keeps compressed muted team values in every row", async () => {
  const multiTeamCareer = {
    ...careerPayload,
    rows: [
      { ...careerPayload.rows[0], team_abbreviation: "CHI" },
      { ...careerPayload.rows[1], team_abbreviation: "WAS" },
      { season: "2010-11", end_year: 2011, pts: 2.0, reb: 1.0, ast: 1.0, fg_pct: 0.4, fg3_pct: 0.3, min: 8.0, gp: 12, raptor: null, team_abbreviation: "WAS" },
    ],
  };
  const { host, root, HistoryView, restore } = await boot(() => compsPayload, multiTeamCareer);
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    const region = host.querySelector('[role="region"][aria-label="Jayson Tatum career season table"]');
    assert.ok(region, "career table exposes a named scroll region");
    const rows = Array.from(region.querySelectorAll("tbody tr"));
    assert.equal(rows.length, 3, "all season rows render");
    for (const row of rows) {
      assert.equal(row.querySelectorAll("td").length, 10, "a multi-team career keeps its team cell in every row — no compressed hole");
    }
    const teamCell = (row: Element, team: string) => Array.from(row.querySelectorAll("td span.tabular-nums")).find((node) => node.textContent === team);
    assert.ok(teamCell(rows[0], "CHI"), "the first row states its team");
    const continuation = teamCell(rows[2], "WAS") as HTMLElement | undefined;
    assert.ok(continuation, "the continuation row repeats its team value");
    assert.match(continuation?.className ?? "", /text-ink-3/, "the repeated team is muted so the run reads as one deliberate group");
    const cols = Array.from(region.querySelectorAll("colgroup col")) as HTMLElement[];
    assert.equal(cols.length, 10, "the multi-team column architecture matches the header");
    assert.equal(cols[1].style.width, "3.25rem", "the team column is narrow-fixed — it can no longer swallow the horizontal slack");
    assert.equal(cols[2].style.width, "", "the numeric columns share the remaining width instead of leaving a dead gutter");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("trajectory charts share one inline reference-label idiom and each chart carries one title", async () => {
  const { host, root, HistoryView, restore } = await boot(() => compsPayload);
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    const headingText = Array.from(host.querySelectorAll("h3, h4")).map((node) => node.textContent ?? "").join("\n");
    assert.match(headingText, /Career trajectory/, "the chart stack carries one panel-level heading that scopes its export");
    const exportButton = Array.from(host.querySelectorAll("button")).find((button) => (button.textContent ?? "").trim() === "Export PNG");
    assert.ok(exportButton, "the chart stack export renders as a labelled action");
    assert.equal((exportButton as HTMLElement).dataset.variant, "quiet", "export is demoted to a quiet utility action");
    assert.ok(!(exportButton as HTMLElement).querySelector("svg"), "the labelled export carries no redundant icon — the label states the action");
    const scoringFigure = host.querySelector('figure[aria-label="Scoring trajectory"]');
    const scoringHeader = scoringFigure?.parentElement;
    assert.ok(!Array.from(scoringHeader?.querySelectorAll("button") ?? []).some((button) => (button.getAttribute("aria-label") ?? "").includes("Download")), "the scoring subsection no longer carries the mis-scoped download icon");
    const scoring = host.querySelector('figure[aria-label="Scoring trajectory"]');
    assert.ok(scoring, "scoring chart renders");
    const scoringPanel = scoring.parentElement;
    assert.equal(scoringPanel?.querySelectorAll("h3, h4").length, 1, "scoring carries exactly one visible title");
    assert.match(scoringPanel?.querySelector("h3")?.textContent ?? "", /Scoring · points per game/);
    assert.equal(scoring.querySelector("figcaption"), null, "the scoring chart does not carry a floating pseudo-legend");
    const scoringSvg = scoring.querySelector("svg")?.textContent ?? "";
    assert.equal(scoring.querySelector(".recharts-line-curve")?.getAttribute("stroke-width"), "2.25", "the scoring trajectory carries the strongest stroke");
    assert.equal(scoring.querySelector(".recharts-line-curve")?.getAttribute("stroke"), "var(--ink)", "both trajectory series share one neutral ink treatment so accent blue means selection or a keyed peak");
    const scoringDots = [...scoring.querySelectorAll(".recharts-line-dots circle")];
    assert.ok(scoringDots.length > 0, "valid scoring observations render as points");
    assert.ok(!scoringDots.some((node) => node.getAttribute("fill") === "var(--surface)"), "valid scoring observations never render as hollow endpoints");
    assert.match(scoringSvg, /Career average 14\.1/, "career average is labeled at the reference line");
    assert.match(scoringSvg, /Career-high 28\.2/, "career high is anchored at the chart peak");
    assert.equal((scoring.textContent?.match(/Career-high 28\.2/g) ?? []).length, 1, "the scoring peak appears exactly once");
    const raptor = host.querySelector('figure[aria-label="RAPTOR impact trajectory"]');
    assert.ok(raptor, "impact chart renders");
    const raptorPanel = raptor.parentElement;
    assert.equal(raptorPanel?.querySelectorAll("h3, h4").length, 1, "impact carries exactly one visible title");
    assert.equal(raptorPanel?.querySelector("h3")?.textContent?.trim() ?? "", "RAPTOR impact", "the impact title carries no coverage suffix — the axis states the span");
    assert.equal(raptor.querySelector("figcaption"), null, "the impact chart shares the scoring idiom — no dash-glyph legend strip");
    const raptorSvg = raptor.querySelector("svg")?.textContent ?? "";
    assert.match(raptorSvg, /League average/, "the zero reference is labeled inline at the line end");
    const raptorReference = raptor.querySelector(".recharts-reference-line line");
    assert.ok(raptorReference, "the league-average reference renders as a real line inside the plot");
    assert.equal(raptorReference.getAttribute("stroke-dasharray"), "2 4", "the zero reference shares the dashed reference idiom of the scoring twin");
    const raptorAxisY = Number(raptor.querySelector(".recharts-xAxis line.recharts-cartesian-axis-line")?.getAttribute("y1"));
    const raptorReferenceY = Number(raptorReference.getAttribute("y1"));
    assert.ok(Number.isFinite(raptorAxisY) && Number.isFinite(raptorReferenceY), "reference and axis geometry render");
    assert.ok(raptorReferenceY < raptorAxisY - 8, "the zero reference floats visibly inside the fitted plot — never merged into the bottom axis edge");
    const scoringReference = scoring.querySelector(".recharts-reference-line line");
    assert.equal(scoringReference?.getAttribute("stroke-dasharray"), "2 4", "both twins draw references in the same dashed idiom");
    const raptorYTickCount = raptor.querySelectorAll(".recharts-yAxis .recharts-cartesian-axis-tick").length;
    assert.ok(raptorYTickCount >= 3, `the zero baseline keeps its axis tick beside the labeled pair above it — filtering the colliding tick must spare zero, got ${raptorYTickCount}`);
    assert.doesNotMatch(raptorSvg, /discontinued/, "the peak annotation states only the peak fact — provenance never dangles off the callout");
    assert.match(host.textContent ?? "", /RAPTOR \(FiveThirtyEight\): impact per 100 possessions vs league average, discontinued after 2021-22\./, "the metric definition and discontinuation compress into one caption line");
    assert.doesNotMatch(host.textContent ?? "", /estimated total impact in points per 100 possessions/, "the legalistic multi-line methodology footnote is gone");
    assert.doesNotMatch(raptorSvg, /League average 0/, "the reference label does not restate the value the axis and line already show");
    assert.doesNotMatch(raptorSvg, /Career average 5\.1/, "the career mean lives in the hero band, not duplicated in the chart");
    assert.match(raptorSvg, /Peak RAPTOR 5\.1/, "the impact peak names its metric in the point-anchored callout");
    const svgText = (root: Element, text: string) => Array.from(root.querySelectorAll("svg text")).find((node) => node.textContent === text);
    const averageLabel = svgText(scoring, "Career average 14.1");
    assert.equal(averageLabel?.getAttribute("font-weight"), "400", "reference labels stay at metadata weight");
    assert.equal(averageLabel?.getAttribute("fill"), "var(--ink-3)", "reference labels sit below data ink");
    const peakLabel = svgText(scoring, "Career-high 28.2");
    assert.equal(peakLabel?.getAttribute("font-weight"), "400", "peak metadata stays quiet");
    assert.equal(peakLabel?.getAttribute("fill"), "var(--ink-3)", "peak metadata sits below data ink");
    const peakValue = peakLabel?.querySelector("tspan:last-child");
    assert.equal(peakValue?.getAttribute("font-weight"), "400", "the numeric peak value stays at regular weight — precision lives in the tooltip");
    assert.equal(peakValue?.getAttribute("fill"), "var(--ink-2)", "the numeric peak remains below the data line");
    const leagueLabel = svgText(raptor, "League average");
    assert.equal(leagueLabel?.getAttribute("font-weight"), "400", "the league-average reference is metadata, not a headline");
    assert.equal(leagueLabel?.getAttribute("fill"), "var(--ink-3)", "the league-average reference stays subordinate to the series");
    const scoringReferenceX2 = Number(scoringReference?.getAttribute("x2"));
    const averageLabelX = Number(averageLabel?.getAttribute("x"));
    assert.ok(Number.isFinite(scoringReferenceX2) && Number.isFinite(averageLabelX), "reference-line geometry renders for measurement");
    assert.ok(averageLabelX <= scoringReferenceX2, "the career-average label hugs the end of its reference line instead of floating in a detached gutter");
    assert.equal(averageLabel?.getAttribute("text-anchor"), "end", "the reference label ends at the line end — no dead margin gutter reserved for labels");
    const scoringReferenceY = Number(scoringReference?.getAttribute("y1"));
    const averageLabelY = Number(averageLabel?.getAttribute("y"));
    assert.ok(Number.isFinite(scoringReferenceY) && Number.isFinite(averageLabelY), "reference label geometry renders for measurement");
    assert.ok(Math.abs(averageLabelY - scoringReferenceY) >= 10, "the career-average label clears its own reference line instead of sitting on it");
    const leagueReferenceY = Number(raptorReference.getAttribute("y1"));
    const leagueLabelY = Number(leagueLabel?.getAttribute("y"));
    assert.ok(Math.abs(leagueLabelY - leagueReferenceY) >= 10, "the league-average label clears the zero line instead of resting on it");
    for (const chart of [scoring, raptor]) {
      for (const dotGroup of chart.querySelectorAll(".recharts-reference-dot")) {
        const labelled = (dotGroup.textContent ?? "").trim().length > 0;
        const circles = dotGroup.querySelectorAll("circle").length;
        assert.ok(!(labelled && circles > 0), "a labelled peak annotation never stamps a second dot over the data point it describes");
      }
    }
    assert.doesNotMatch(raptorSvg, /through 1996-97/, "the peak callout does not repeat the coverage caveat");
    assert.doesNotMatch(raptorSvg, /Career-high/, "partial RAPTOR coverage never wears the career-high claim");
    assert.doesNotMatch(raptor.textContent ?? "", /League avg 0/, "raw chart-config copy is gone");
    assert.equal(scoring.querySelector("details"), null, "the scoring chart does not carry its own data disclosure");
    assert.equal(raptor.querySelector("details"), null, "the impact chart does not carry its own data disclosure");
    const chartGrid = scoring.parentElement?.parentElement;
    assert.match(chartGrid?.className ?? "", /lg:grid-cols-2/, "the two sparse trajectories share a denser side-by-side desktop arrangement");
    assert.equal(raptor.parentElement?.parentElement, chartGrid, "both trajectories live in the same compact chart grid");
    const heading = Array.from(host.querySelectorAll("h3")).find((node) => node.textContent === "Career trajectory");
    const headingPanel = heading?.parentElement?.parentElement;
    assert.ok(!headingPanel?.querySelector("button[aria-label='Select a season to compare eras']"), "the trajectory panel carries no context-leaking picker — the control lives in the era-comps section it drives");

    const exportInHeader = Array.from(heading?.parentElement?.querySelectorAll("button") ?? []).find((button) => (button.textContent ?? "").trim() === "Export PNG");
    assert.ok(exportInHeader, "export is grouped beside the panel heading that scopes what it exports");
    const chartPanel = scoring.parentElement?.parentElement?.parentElement;
    const dataSummaries = Array.from(chartPanel?.querySelectorAll("summary") ?? []).filter((node) => node.textContent === "Chart data");
    assert.equal(dataSummaries.length, 0, "the redundant chart-data disclosure is gone — the season log below carries exact values");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("career hero keeps chrome quiet — switching lives in the identity cluster, navigation is labeled", async () => {
  const { host, root, HistoryView, restore } = await boot(() => compsPayload);
  try {
    await act(async () => root.render(<HistoryView onAsk={() => {}} />));
    await flush();
    assert.ok(!host.querySelector("#history-player-search"), "no persistent search field crowds the identity masthead");
    assert.equal(host.querySelectorAll("header button[data-variant='primary']").length, 0, "no bright primary chrome outranks the career data");
    const switcher = host.querySelector("button[aria-label='Switch player (currently Michael Jordan)']");
    assert.ok(switcher, "player switching renders as a control");
    assert.match(switcher?.textContent ?? "", /Michael Jordan/, "the player name itself is the switcher trigger — no separate glyph bolted beside it");
    assert.ok(switcher?.className.includes("text-title"), "the switcher trigger wears the display-type player name");
    act(() => {
      (switcher as HTMLElement).click();
    });
    await flush();
    const search = document.querySelector("#history-player-search");
    assert.ok(search, "the switcher opens a proper popover carrying the player combobox");
    assert.equal(search?.getAttribute("aria-label"), "Search players", "the combobox input carries its accessible name");
    act(() => {
      (switcher as HTMLElement).click();
    });
    await flush();
    const askArc = host.querySelector("button[aria-label='Ask about this arc']");
    assert.ok(askArc, "the ask affordance renders as a contextual question rather than a generic AI command");
    assert.equal((askArc as HTMLElement).dataset.variant, "quiet", "the ask affordance is demoted below the data it serves");
    const shotChart = Array.from(host.querySelectorAll("button")).find((button) => button.textContent?.trim().startsWith("Shot chart"));
    assert.ok(shotChart, "shot chart action renders");
    assert.equal((shotChart as HTMLElement).dataset.variant, "secondary", "the only navigational exit wears the solid pill — the one primary action of the cluster");
    assert.ok(!(shotChart as HTMLElement).querySelector("svg"), "the in-app navigation control carries no redundant arrow — the button affordance already communicates clickability");
    assert.ok((askArc as HTMLElement).querySelector("svg"), "the quiet ask affordance is an icon-button inside one consistent cluster system");
    assert.equal((shotChart as HTMLElement).className.includes("h-8"), (askArc as HTMLElement).className.includes("size-8"), "the paired header actions share one size and height policy");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("the hero monogram fallback is a deliberate team-tinted identity tile", async () => {
  const noIdCareer = {
    ...careerPayload,
    meta: { player: "Michael Jordan" },
  };
  const { host, root, HistoryView, restore } = await boot(() => compsPayload, noIdCareer);
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    const header = host.querySelector("header");
    const fallback = header?.querySelector("span[aria-hidden='true']") as HTMLElement | null;
    assert.ok(fallback, "the missing-headshot state renders a monogram tile");
    assert.equal(fallback.textContent, "MJ");
    assert.equal(fallback.style.fontSize, "26px", "the hero monogram carries enough scale to read as intentional identity");
    assert.match(fallback.style.backgroundColor, /color-mix/, "the monogram field carries a subtle team tint");
    assert.match(fallback.style.border, /color-mix/, "the monogram hairline carries the same team material");
    assert.match(fallback.className, /text-ink/, "the monogram uses primary ink rather than dim metadata ink");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});

test("a failed headshot does not trap the next player's image in the monogram state", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=history" });
  installDomGlobals(dom);
  const { Headshot } = await import("./components/dime/views/history-shared");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Headshot id={1} name="First Player" size={72} crop="square" />));
    const firstImage = host.querySelector("img");
    assert.ok(firstImage, "the first identity starts as an image");
    act(() => {
      firstImage.dispatchEvent(new window.Event("error", { bubbles: true }));
    });
    await flush();
    assert.ok(host.querySelector("span[aria-hidden='true']"), "the failed image falls back to the monogram");
    await act(async () => root.render(<Headshot id={2} name="Second Player" size={72} crop="square" />));
    await flush();
    const nextImage = host.querySelector("img");
    assert.ok(nextImage, "a new identity gets a fresh image attempt");
    assert.ok(nextImage.getAttribute("src")?.includes("/2.png"), "the fresh attempt uses the new player id");
  } finally {
    await act(async () => root.unmount());
  }
});

test("a rounded peak tie is disclosed once and anchored independent of selection", async () => {
  const tiedCareer = {
    ok: true,
    rows: [
      { season: "2018-19", end_year: 2019, pts: 24.0, reb: 6.0, ast: 5.0, fg_pct: 0.47, fg3_pct: 0.35, min: 33.0, gp: 76, raptor: 3.1, team_abbreviation: "CHI" },
      { season: "2019-20", end_year: 2020, pts: 26.0, reb: 6.5, ast: 5.5, fg_pct: 0.48, fg3_pct: 0.36, min: 34.0, gp: 74, raptor: 5.48, team_abbreviation: "CHI" },
      { season: "2020-21", end_year: 2021, pts: 25.0, reb: 6.2, ast: 5.2, fg_pct: 0.47, fg3_pct: 0.34, min: 33.5, gp: 70, raptor: 4.2, team_abbreviation: "CHI" },
      { season: "2021-22", end_year: 2022, pts: 27.0, reb: 6.8, ast: 5.8, fg_pct: 0.49, fg3_pct: 0.37, min: 35.0, gp: 72, raptor: 5.52, team_abbreviation: "CHI" },
    ],
    meta: { player_id: 893, player: "Michael Jordan" },
  };
  const { host, root, HistoryView, restore } = await boot(() => compsPayload, tiedCareer);
  try {
    await act(async () => root.render(<HistoryView />));
    await flush();
    const raptor = host.querySelector('figure[aria-label="RAPTOR impact trajectory"]');
    assert.ok(raptor, "impact chart renders");
    assert.match(raptor.textContent ?? "", /Peak RAPTOR 5\.5, tied in 2019-20/, "the peak callout names the season it ties with");
    assert.doesNotMatch(host.textContent ?? "", /Peak RAPTOR tied across two seasons\./, "the tie no longer strands a second footnote line below the charts");
    assert.equal((raptor.textContent?.match(/Peak RAPTOR 5\.5/g) ?? []).length, 1, "the peak callout still renders exactly once");
    const peakCss = raptor.parentElement?.querySelector("style")?.textContent ?? "";
    assert.match(peakCss, /data-point-index="1"/, "the first tied peak carries the data-encoding key marker");
    assert.match(peakCss, /data-point-index="3"/, "the second tied peak carries the same data-encoding key marker");
    assert.match(peakCss, /fill: var\(--surface\)/, "peak markers encode data in quiet ink, not the selection accent");
    assert.doesNotMatch(peakCss, /accent-ink/, "data extrema never wear the user-selection accent");
    const headerText = host.querySelector("header")?.textContent ?? "";
    assert.doesNotMatch(headerText, /peak RAPTOR season/, "the tie is disclosed once at the chart annotation, never restated as a hero stat");
    const peakText = Array.from(raptor.querySelectorAll("svg text")).find((node) => (node.textContent ?? "").includes("Peak RAPTOR 5.5"));
    const anchorBefore = Number(peakText?.getAttribute("x"));
    clickSeasonRow(host, "2018-19");
    await flush();
    const peakTextAfter = Array.from(raptor.querySelectorAll("svg text")).find((node) => (node.textContent ?? "").includes("Peak RAPTOR 5.5"));
    assert.ok(peakTextAfter, "the peak callout survives selection changes");
    assert.equal(Number(peakTextAfter?.getAttribute("x")), anchorBefore, "the peak annotation never migrates onto the selected point");
    const canonicalPoint = raptor.querySelector('.artifact-chart-point[data-point-index="3"] circle[fill]');
    const canonicalCx = Number(canonicalPoint?.getAttribute("cx"));
    assert.ok(Number.isFinite(canonicalCx), "the canonical tied season plots as a point");
    assert.ok(Math.abs(anchorBefore - canonicalCx) < 40, "the peak callout anchors beside the canonical exact peak inside the rounded tie");
  } finally {
    await act(async () => root.unmount());
    restore();
  }
});
