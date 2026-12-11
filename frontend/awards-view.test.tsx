import test from "node:test";
import assert from "node:assert/strict";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

const awardsPayload = {
  ok: true,
  season: "2026-27",
  awards: [
    {
      award: "MVP",
      ok: true,
      season: "2026-27",
      candidates: [
        {
          rank: 1,
          player: "Giannis Antetokounmpo",
          team: "MIL",
          score: 1.42,
          drivers: [
            { stat: "team win%", value: 0.78, z: 1.9 },
            { stat: "TS%", value: 0.62, z: 1.1 },
            { stat: "PPG", value: 25.0, z: 0.8 },
          ],
          case_for: "leads the pool in team win% at 78.0",
          case_against: "weakest edge is RPG (10.0 vs pool avg 8.0)",
        },
        {
          rank: 2,
          player: "Current Beta",
          team: "NYK",
          score: 1.11,
          drivers: [
            { stat: "team win%", value: 0.7, z: 1.0 },
            { stat: "TS%", value: 0.6, z: 0.9 },
            { stat: "BLK", value: 11.5, z: 0.6 },
          ],
          case_for: "stays close on team win% at 70.0",
          case_against: "trails the leader on efficiency",
        },
      ],
    },
    {
      award: "DPOY",
      ok: true,
      season: "2026-27",
      candidates: [
        {
          rank: 1,
          player: "Current Gamma",
          team: "BOS",
          score: 1.36,
          drivers: [{ stat: "defensive rating", value: 104.2, z: 2.4 }],
          case_for: "leads the pool in defensive rating at 104.2",
          case_against: "weakest edge is steals (1.1 vs pool avg 1.4)",
        },
        {
          rank: 2,
          player: "Current Delta",
          team: "MIN",
          score: 1.18,
          drivers: [{ stat: "defensive rating", value: 106.8, z: 1.7 }],
          case_for: "stays close on defensive rating at 106.8",
          case_against: "trails the leader on rim protection",
        },
      ],
    },
  ],
};

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

test("awards renders fraction-scale percentage drivers as percents", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=awards" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    NodeFilter: dom.window.NodeFilter,
    MutationObserver: dom.window.MutationObserver,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    MouseEvent: dom.window.MouseEvent,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/awards")) return Response.json(awardsPayload);
    if (url.includes("/api/warehouse/tables/silver_bbref_awards")) {
      return Response.json({
        ok: true,
        rows: [
          { SEASON: "2025-26", AWARD: "MVP", RANK: 1, PLAYER: "Shai Gilgeous-Alexander", AWARD_SHARE: 0.939, _source: "basketball-reference" },
          { SEASON: "2024-25", AWARD: "MVP", RANK: 1, PLAYER: "Shai Gilgeous-Alexander", AWARD_SHARE: 0.913, _source: "basketball-reference" },
        ],
      });
    }
    throw new Error(`Unexpected fetch ${url}`);
  };
  const { default: AwardsView } = await import("./components/dime/views/AwardsView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  try {
    await act(async () => root.render(<AwardsView onAsk={() => {}} />));
    await flush();
    const text = host.textContent ?? "";
    assert.match(text, /2026-27/);
    assert.match(text, /Team win rate[\s\S]{0,8}78\.0%/);
    assert.match(text, /TS%[\s\S]{0,8}62\.0%/);
    assert.doesNotMatch(text, /best in pool/, "raw backend pool phrasing does not leak into each row");
    assert.doesNotMatch(text, /nearest pool average/, "a non-weakness renders no case-against fragment at all");
    assert.doesNotMatch(text, /weakest edge/, "raw weakest-edge shorthand does not leak into the case narrative");
    assert.match(text, /Player/, "the identity column does not promise a case that may be intentionally deduplicated");
    assert.doesNotMatch(text, /Player & case/, "the fixed evidence matrix does not overpromise an always-visible case");
    assert.doesNotMatch(text, /Pool scale \+1\.0σ is one standard deviation/, "the methods footnote is deleted in favor of one sigma-unit explainer");
    assert.doesNotMatch(text, /Evidence statistics show standard deviations from the pool average/, "the methodology stays behind its info affordance instead of sitting in the footer");
    assert.doesNotMatch(text, /\+1\.9σ/, "pool-relative evidence uses a visual magnitude cue rather than repeating sigma numerals");
    assert.equal((host.textContent?.match(/σ/g) ?? []).length, 6, "sigma numerals are reserved for projection index values and the single shared evidence scale key");
    assert.match(text, /−3σ[\s\S]*pool avg[\s\S]*\+3σ/, "the evidence header carries a compact sigma scale key");
    assert.equal((text.match(/pool avg/g) ?? []).length, 1, "one shared sigma scale keys every evidence column instead of repeating per-column rulers");
    assert.equal(host.querySelectorAll('[role="meter"]').length, 6, "each visible driver carries a visual pool-distance meter");
    assert.doesNotMatch(text, /z\+1\.4|z \+1\.4/, "raw z-score shorthand does not leak into the interface");
    assert.match(text, /10\.0 · pool average 8\.0/, "a weakness outside the fixed evidence columns still surfaces in the case line");
    assert.doesNotMatch(text, /\+104\.2/, "defensive rating is a level, not a signed net-rating style delta");
    assert.doesNotMatch(text, /Case against/);
    assert.doesNotMatch(text, /0\.78\s*team win%/);
    assert.match(text, /Shai Gilgeous-Alexander 2025-26 93\.9% share, 2024-25 91\.3% share/, "consecutive repeat winners collapse into one curated player mention");
    assert.match(text, /Source: Basketball Reference/, "the provenance credit carries its colon");
    assert.match(text, /Recent winners/);
    const playerLine = host.querySelector<HTMLElement>("[title='Current Beta · NYK']");
    assert.ok(playerLine);
    assert.equal(playerLine.classList.contains("truncate"), false);
    const playerName = [...playerLine.querySelectorAll("span")].find((node) => node.textContent === "Current Beta");
    assert.equal(playerName?.classList.contains("truncate"), false, "player names stay untruncated while horizontal room exists");
    const askButton = [...host.querySelectorAll("button")].find((node) => node.textContent?.includes("Analyze race"));
    const winnersFooter = host.querySelector('[aria-label="Historical award reference"]');
    assert.ok(askButton && winnersFooter?.contains(askButton), "the analyze action composes into one footer bar with the winners provenance");
    assert.ok(winnersFooter?.className.includes("justify-end"), "the footer bar anchors its action at the trailing edge");
    assert.equal(askButton?.getAttribute("data-variant"), "secondary", "the analyze action carries real button weight rather than footer-microcopy weight");
    const seasonChip = [...host.querySelectorAll("span")].find((node) => node.textContent?.trim() === "2026-27");
    assert.ok(seasonChip?.className.includes("whitespace-nowrap"), "the season chip never wraps its season label");
    assert.ok(seasonChip?.className.includes("text-meta"), "the season reads as quiet page meta rather than a peer of the bold award tabs");
    const leaderRow = host.querySelector<HTMLElement>('[aria-label="Giannis Antetokounmpo projection leader"]');
    assert.ok(leaderRow, "the projection leader anchors the ladder as its first row");
    assert.ok(leaderRow.textContent?.includes("Giannis Antetokounmpo"));
    assert.ok(leaderRow.querySelector(".font-head"), "the leader row carries display emphasis inline");
    const chasePack = host.querySelector('[aria-label="Chase pack"]');
    assert.ok(chasePack?.textContent?.includes("Current Beta"), "the chase pack is one continuous dense ladder below the leader");
    const runnerUpRow = playerLine.parentElement?.parentElement;
    assert.equal(leaderRow.firstElementChild?.textContent, "1", "the leader row opens the continuous ranking");
    assert.equal(runnerUpRow?.firstElementChild?.textContent, "2", "the chase pack continues the ranking");
    assert.equal(host.querySelector('[aria-label^="Projection scale from"]'), null, "the ladder carries no floating scale annotation");
    assert.ok(leaderRow.textContent?.includes("+1.4σ"), "the leader row states its projection in standard-deviation units at glance-level precision");
    assert.ok(!leaderRow.textContent?.includes("leads by"), "the leader row drops the mirrored leads-by chip the runner-up already carries");
    assert.equal((leaderRow.textContent?.match(/78\.0%/g) ?? []).length, 1, "the leader's pool-best stat lives in its evidence cell without a verbatim repeat underneath");
    assert.doesNotMatch(leaderRow.textContent ?? "", /Pool best/, "the leader row drops the case fragment that duplicates a visible evidence column");
    assert.match(leaderRow.textContent ?? "", /Relative weakness\s*RPG\s*10\.0/, "the leader keeps the non-duplicative counterpoint as its curated case");
    const meter = host.querySelector<HTMLElement>('[role="meter"]');
    assert.ok(meter?.parentElement?.className.includes("lg:w-full"), "evidence meters own their full column width instead of floating as fixed-width micro-tracks");
    const scaleStart = [...host.querySelectorAll("span")].find((node) => node.textContent === "−3σ");
    const scaleShell = scaleStart?.parentElement?.parentElement;
    assert.ok(scaleShell?.className.includes("col-start-4"), "the sigma scale anchors at the first evidence column");
    assert.ok(scaleShell?.className.includes("col-span-4"), "the zero-centered sigma scale spans every evidence column it governs");
    assert.ok(chasePack?.textContent?.includes("+1.1σ"), "each chase row states its projection in standard-deviation units at glance-level precision");
    const ladder = host.querySelector('[aria-label="Award race ladder"]');
    assert.equal((ladder?.textContent?.match(/—/g) ?? []).length, 2, "a statistic outside a player's strongest drivers renders an em-dash, not a void");
    assert.ok(!ladder?.textContent?.includes("–"), "absence reads as a single deliberate em-dash glyph");
    assert.equal(host.querySelector(".h-1\\.5.w-1\\.5.rounded-full.border"), null, "non-driver cells no longer render hollow-circle glyphs");
    assert.ok(!chasePack?.textContent?.includes("trails by"), "chase rows do not repeat arithmetic already encoded by the two index values");
    assert.equal(host.querySelectorAll('[role="img"]').length, 0, "no absence glyphs remain anywhere in the ladder");
    assert.ok(chasePack?.textContent?.includes("11.5"), "a driver shared across the chase pack earns its own evidence column when frequency justifies it");
    const runnerUp = [...host.querySelectorAll("span")].find((node) => node.textContent?.includes("Current Beta"));
    assert.equal(runnerUp?.className.includes("font-bold"), false, "only the projection leader uses bold player emphasis");
    const selectorRegion = host.querySelector('[role="region"][aria-label="Award race selector"]');
    assert.ok(selectorRegion, "the horizontal award selector exposes a named scroll region");
    assert.equal(selectorRegion.getAttribute("tabindex"), "0", "the horizontal award selector is keyboard focusable");
    assert.ok(seasonChip && !selectorRegion.contains(seasonChip), "the season context lives outside the tab strip so the strip holds only real choices");
    const raceIndex = host.querySelector('[aria-label="Other award races"]');
    assert.ok(raceIndex?.textContent?.includes("Current Gamma"), "the cross-award index fills the remaining viewport with the next contenders");
    assert.ok(raceIndex?.textContent?.includes("Current Delta"), "the cross-award index includes the runner-up row for each race");
    assert.ok(!raceIndex?.textContent?.includes("leads by"), "the cross-award index drops the mirrored leader margin");
    assert.ok(!raceIndex?.textContent?.includes("trails by"), "the cross-award index does not repeat derivable gap arithmetic");
    assert.doesNotMatch(text, /Bold values are a player's three strongest drivers/, "the ladder no longer narrates its own visual language in a prose legend");
    assert.doesNotMatch(text, /Index is the weighted composite in standard deviations/, "the index key is not stated as instructional prose");
    assert.match(text, /Bars show z-scores: each stat's distance from the pool average in standard deviations/, "the z-score methodology sits in persistent microcopy instead of a popover");
    assert.match(text, /ties at this precision share a rank/, "the shared-rank rule is stated where the ladder is read");
    assert.equal(host.querySelector('button[aria-label="About the projection index and evidence columns"]'), null, "the methodology no longer hides behind a popover glyph");
    assert.ok(![...host.querySelectorAll("span")].some((node) => node.textContent === "Team win rate" && node.hasAttribute("title")), "no hover-only title attribute carries the methodology anymore");
    assert.equal(host.querySelector('[aria-label="How award evidence is scaled"]'), null, "the methodology is no longer hidden behind a hover-only icon");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});

function tiedPayload(scores: number[]) {
  return {
    ok: true,
    season: "2026-27",
    awards: [
      {
        award: "MVP",
        ok: true,
        season: "2026-27",
        candidates: scores.map((score, index) => ({
          rank: index + 1,
          player: `Candidate ${index + 1}`,
          team: "MIL",
          score,
          drivers: [{ stat: "PPG", value: 25 + index, z: 1 + index * 0.1 }],
          case_for: "",
          case_against: "",
        })),
      },
    ],
  };
}

async function renderAwards(payload: unknown) {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=awards" });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    NodeFilter: dom.window.NodeFilter,
    MutationObserver: dom.window.MutationObserver,
    Event: dom.window.Event,
    CustomEvent: dom.window.CustomEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    MouseEvent: dom.window.MouseEvent,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const previousFetch = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    if (url.includes("/api/awards")) return Response.json(payload);
    if (url.includes("/api/warehouse/tables/silver_bbref_awards")) return Response.json({ ok: true, rows: [] });
    throw new Error(`Unexpected fetch ${url}`);
  };
  const { default: AwardsView } = await import("./components/dime/views/AwardsView");
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  await act(async () => root.render(<AwardsView onAsk={() => {}} />));
  await flush();
  return { host, root, dom, previousFetch };
}

test("awards holds stable one-decimal precision and shares rank when scores collide", async () => {
  const close = await renderAwards(tiedPayload([2.31, 2.34]));
  try {
    const text = close.host.textContent ?? "";
    assert.doesNotMatch(text, /\+2\.31σ|\+2\.34σ/, "a near-collision never escalates the ladder to hundredths precision");
    assert.equal((text.match(/\+2\.3σ/g) ?? []).length, 2, "both sides of the collision hold the same stable display precision");
    const ladder = close.host.querySelector('[aria-label="Award race ladder"]');
    const closeRanks = [...(ladder?.querySelectorAll("[class*='tabular-nums']") ?? [])]
      .map((node) => node.textContent)
      .filter((value) => value === "1" || value === "2");
    assert.deepEqual(closeRanks.slice(0, 2), ["1", "1"], "candidates level at display precision share one rank instead of fake precision");
  } finally {
    await act(async () => close.root.unmount());
    globalThis.fetch = close.previousFetch;
    close.dom.window.close();
  }
  const distinct = await renderAwards(tiedPayload([2.31, 2.36]));
  try {
    const text = distinct.host.textContent ?? "";
    assert.match(text, /\+2\.3σ/, "distinct scores keep their one-decimal index values");
    assert.match(text, /\+2\.4σ/, "a real gap at one decimal remains visible");
  } finally {
    await act(async () => distinct.root.unmount());
    globalThis.fetch = distinct.previousFetch;
    distinct.dom.window.close();
  }
  const level = await renderAwards(tiedPayload([1.5, 1.5]));
  try {
    const ladder = level.host.querySelector('[aria-label="Award race ladder"]');
    const ranks = [...(ladder?.querySelectorAll("[class*='tabular-nums']") ?? [])]
      .map((node) => node.textContent)
      .filter((value) => value === "1" || value === "2");
    assert.deepEqual(ranks.slice(0, 2), ["1", "1"], "candidates level at display precision share one rank instead of an arbitrary ordering");
  } finally {
    await act(async () => level.root.unmount());
    globalThis.fetch = level.previousFetch;
    level.dom.window.close();
  }
});
