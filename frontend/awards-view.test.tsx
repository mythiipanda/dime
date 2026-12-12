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
    assert.match(text, /WIN%[\s\S]{0,8}78\.0%/);
    assert.match(text, /TS%[\s\S]{0,8}62\.0%/);
    assert.doesNotMatch(text, /best in pool/, "raw backend pool phrasing does not leak into each row");
    assert.doesNotMatch(text, /nearest pool average/, "a non-weakness renders no case-against fragment at all");
    assert.doesNotMatch(text, /weakest edge/, "raw weakest-edge shorthand does not leak into the case narrative");
    assert.match(text, /Player/, "the identity column does not promise a case that may be intentionally deduplicated");
    assert.doesNotMatch(text, /Player & case/, "the fixed evidence matrix does not overpromise an always-visible case");
    assert.doesNotMatch(text, /Pool scale \+1\.0σ is one standard deviation/, "the methods footnote is deleted in favor of one sigma-unit explainer");
    assert.doesNotMatch(text, /Evidence statistics show standard deviations from the pool average/, "the methodology stays behind its info affordance instead of sitting in the footer");
    assert.doesNotMatch(text, /\+1\.9σ/, "pool-relative evidence uses a visual magnitude cue rather than repeating sigma numerals");
    assert.equal((host.textContent?.match(/σ/g) ?? []).length, 4, "sigma numerals belong to projection index values; the shared scale is explained once in the info popover");
    assert.doesNotMatch(text, /−3σ to \+3σ/, "the meter range lives inside the methodology popover rather than a persistent strip");
    assert.equal(host.querySelector('[aria-label="Evidence"]'), null, "the evidence cluster carries no per-column scale furniture");
    assert.equal(host.querySelectorAll("[data-zero-tick]").length, 1, "one labeled zero-centered axis carries the shared driver scale in the header");
    assert.match(text, /−3[\s\S]{0,40}\+3/, "the driver axis labels its signed endpoints");
    assert.equal(host.querySelectorAll('[role="meter"]').length, 6, "each visible driver carries a visual pool-distance meter");
    const leaderUnits = host.querySelector('[aria-label="Giannis Antetokounmpo projection leader"]');
    assert.ok(leaderUnits, "the leader row is present before unit assertions");
    const leaderText = leaderUnits?.textContent ?? "";
    assert.ok(
      leaderText.indexOf("WIN%") < leaderText.indexOf("TS%") && leaderText.indexOf("TS%") < leaderText.indexOf("PPG"),
      "driver units render strongest first in payload order",
    );
    assert.equal((leaderText.match(/PPG/g) ?? []).length, 1, "each driver stat labels its own compact unit exactly once");
    assert.doesNotMatch(text, /z\+1\.4|z \+1\.4/, "raw z-score shorthand does not leak into the interface");
    assert.doesNotMatch(text, /10\.0 · pool average 8\.0/, "the mechanical weakest-edge template no longer repeats down every row");
    assert.doesNotMatch(text, /\+104\.2/, "defensive rating is a level, not a signed net-rating style delta");
    assert.doesNotMatch(text, /Case against/);
    assert.doesNotMatch(text, /0\.78\s*team win%/);
    assert.match(text, /2025-26[\s\S]{0,60}Shai Gilgeous-Alexander[\s\S]{0,40}93\.9% share/, "winner history renders as structured season rows");
    assert.match(text, /2024-25[\s\S]{0,60}Shai Gilgeous-Alexander[\s\S]{0,40}91\.3% share/, "each winning season keeps its own row");
    assert.match(text, /Award history from Basketball Reference/, "the provenance credit names what it covers");
    assert.match(text, /Recent winners/);
    const playerLine = host.querySelector<HTMLElement>("[title='Current Beta · NYK']");
    assert.ok(playerLine);
    assert.equal(playerLine.classList.contains("truncate"), false);
    const playerName = [...playerLine.querySelectorAll("span")].find((node) => node.textContent === "Current Beta");
    assert.equal(playerName?.classList.contains("truncate"), false, "player names stay untruncated while horizontal room exists");
    const askButton = [...host.querySelectorAll("button")].find((node) => node.textContent?.includes("Analyze race"));
    const winnersFooter = host.querySelector('[aria-label="Season and historical award reference"]');
    const selectorShell = host.querySelector('[role="region"][aria-label="Award race selector"]')?.parentElement;
    assert.ok(askButton && selectorShell?.contains(askButton), "the analyze action sits in the race-level header beside the active award selector");
    assert.equal(winnersFooter?.contains(askButton), false, "the winners provenance no longer doubles as an action shelf");
    assert.equal(winnersFooter?.className.includes("justify-end"), false, "the provenance footer stays a quiet full-width citation line");
    assert.equal(askButton?.getAttribute("data-variant"), "secondary", "the analyze action carries real button weight rather than footer-microcopy weight");
    assert.equal([...(selectorShell?.querySelectorAll("span") ?? [])].some((node) => node.textContent?.trim() === "2026-27"), false, "the passive season stamp leaves the toolbar action cluster");
    const seasonValue = [...host.querySelectorAll("span")].find((node) => node.textContent?.trim() === "2026-27");
    assert.ok(seasonValue?.className.includes("tabular-nums"), "the season value keeps numeric alignment in the provenance line");
    assert.ok(winnersFooter?.contains(seasonValue ?? null), "the season context lives in the provenance line rather than the action cluster");
    const leaderRow = host.querySelector<HTMLElement>('[aria-label="Giannis Antetokounmpo projection leader"]');
    assert.ok(leaderRow, "the projection leader anchors the ladder as its first row");
    assert.ok(leaderRow.textContent?.includes("Giannis Antetokounmpo"));
    assert.ok(leaderRow.querySelector(".font-head"), "the leader row carries display emphasis inline");
    const evidenceGrid = leaderRow.children[4] as HTMLElement | undefined;
    assert.ok(evidenceGrid?.className.includes("lg:grid-cols-3"), "desktop driver evidence uses three stable column tracks");
    assert.ok(evidenceGrid?.className.includes("repeat(auto-fit"), "narrow driver evidence keeps the same columnar grid instead of width-dependent packing");
    const firstDriverLabel = evidenceGrid?.querySelector("span span");
    assert.ok(firstDriverLabel?.className.includes("w-[3.25rem]"), "driver labels share one fixed measure across rows");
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
    assert.doesNotMatch(leaderRow.textContent ?? "", /Relative weakness/, "the leader row drops the templated weakness fragment that read as generated slop");
    const meter = host.querySelector<HTMLElement>('[role="meter"]');
    assert.ok(meter?.parentElement?.className.includes("flex-1"), "evidence meters share their fixed column geometry while filling the composed evidence band");
    assert.ok(meter?.className.includes("bg-line"), "the meter track carries visible contrast instead of a near-invisible wash");
    assert.ok(meter?.className.includes("h-1.5"), "the meter track is tall enough to read signed direction at a glance");
    const meterSpans = [...(meter?.querySelectorAll("span") ?? [])];
    const centerTick = meterSpans.find((node) => node.className.includes("w-[2px]") && node.className.includes("bg-ink-2"));
    const meterFill = meterSpans.find((node) => node !== centerTick && !node.className.includes("w-[2px]"));
    assert.ok(meterFill, "the z-score fill is present in the track");
    assert.ok(centerTick, "the center tick marking the pool average is visually discernible in the track");
    assert.ok(meterFill && centerTick && meterSpans.indexOf(centerTick) > meterSpans.indexOf(meterFill), "the center tick paints above the fill so the pool-average baseline stays visible");
    assert.ok(meterFill?.className.includes("opacity-55"), "the fill stays quiet so the numeric evidence remains primary");
    assert.ok(chasePack?.textContent?.includes("+1.1σ"), "each chase row states its projection in standard-deviation units at glance-level precision");
    const ladder = host.querySelector('[aria-label="Award race ladder"]');
    assert.equal((ladder?.textContent?.match(/—/g) ?? []).length, 0, "compressed driver units reserve no grid real estate for absent stats, so nothing reads as missing");
    assert.equal(host.querySelector(".h-1\\.5.w-1\\.5.rounded-full.border"), null, "non-driver cells no longer render hollow-circle glyphs");
    assert.ok(!chasePack?.textContent?.includes("trails by"), "chase rows do not repeat arithmetic already encoded by the two index values");
    assert.equal(host.querySelectorAll('[role="img"]').length, 0, "no absence glyphs remain anywhere in the ladder");
    assert.ok(chasePack?.textContent?.includes("11.5"), "every chase driver renders as its own labeled unit regardless of which stats other rows show");
    const runnerUp = [...host.querySelectorAll("span")].find((node) => node.textContent?.includes("Current Beta"));
    assert.equal(runnerUp?.className.includes("font-bold"), false, "only the projection leader uses bold player emphasis");
    const selectorRegion = host.querySelector('[role="region"][aria-label="Award race selector"]');
    assert.ok(selectorRegion, "the horizontal award selector exposes a named scroll region");
    assert.equal(selectorRegion.getAttribute("tabindex"), "0", "the horizontal award selector is keyboard focusable");
    assert.ok(seasonValue && !selectorRegion.contains(seasonValue), "the season context lives outside the tab strip so the strip holds only real choices");
    const raceIndex = host.querySelector('[aria-label="Other award races"]');
    assert.ok(raceIndex, "the cross-award index is present");
    assert.ok(raceIndex.textContent?.includes("Current Gamma"), "the cross-award index fills the remaining viewport with the next contenders");
    assert.equal(raceIndex.parentElement?.className.includes("xl:grid-cols-[minmax(0,1fr)_18rem]"), false, "the cross-award index no longer packs a separate right rail beside a vacant primary column");
    const raceIndexGrid = [...raceIndex.querySelectorAll("div")].find((node) => node.className.includes("grid-cols-1"));
    assert.ok(raceIndexGrid?.className.includes("xl:grid-cols-4"), "the cross-award index rebalances across the full content width below the active race");
    assert.ok(raceIndex?.textContent?.includes("Current Delta"), "the cross-award index includes the runner-up row for each race");
    assert.ok(!raceIndex?.textContent?.includes("leads by"), "the cross-award index drops the mirrored leader margin");
    assert.ok(!raceIndex?.textContent?.includes("trails by"), "the cross-award index does not repeat derivable gap arithmetic");
    assert.doesNotMatch(text, /Bold values are a player's three strongest drivers/, "the ladder no longer narrates its own visual language in a prose legend");
    assert.doesNotMatch(text, /Index is the weighted composite in standard deviations/, "the index key is not stated as instructional prose");
    assert.doesNotMatch(text, /Bars show z-scores: each stat's distance from the pool average in standard deviations/, "the full methodology no longer sits in a persistent prose strip");
    assert.doesNotMatch(text, /center tick = pool average/, "the pinned decoder legend is deleted; the track carries its own scale");
    assert.doesNotMatch(text, /blank = outside the top three/, "blank-cell meaning lives only in the methodology popover");
    assert.doesNotMatch(text, /Bars: z-score vs pool average/, "no persistent instruction strip sits above the ladder");
    assert.ok(![...host.querySelectorAll("span")].some((node) => node.textContent === "WIN%" && node.hasAttribute("title")), "no hover-only title attribute carries the methodology anymore");
    assert.equal(host.querySelector('[aria-label="How award evidence is scaled"]'), null, "the methodology is no longer hidden behind a hover-only icon");
    const infoButton = host.querySelector<HTMLButtonElement>('button[aria-label="About the evidence bars and index"]');
    assert.ok(infoButton, "the full methodology lives behind one small info affordance");
    await act(async () => {
      infoButton.dispatchEvent(new dom.window.MouseEvent("click", { bubbles: true }));
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    const popoverText = dom.window.document.body.textContent ?? "";
    assert.match(popoverText, /how far that stat sits from the pool average, in standard deviations/, "the info affordance reveals the full z-score methodology");
    assert.match(popoverText, /−3σ to \+3σ/, "the meter range is stated inside the methodology popover");
    assert.match(popoverText, /Candidates level at that precision share a rank/, "the methodology discloses the display-precision tie threshold");
    assert.equal(leaderRow.className.split(/\s+/).some((token) => token === "border-l-accent" || token === "border-l-2"), false, "the leader row drops the accent rail that read as tab-selection language");
    assert.equal(leaderRow.className.split(/\s+/).includes("bg-surface"), false, "the leader row drops the persistent selected-looking fill");
    assert.doesNotMatch(leaderRow.textContent ?? "", /\sLeader/, "rank one reads through scale and weight, not a redundant label restating the numeral");
    const leaderScore = [...leaderRow.querySelectorAll("span")].find((node) => node.textContent === "+1.4\u03c3");
    assert.ok(leaderScore?.className.includes("font-head") && leaderScore.className.includes("text-[1.25rem]"), "the leader index carries display scale the chase rows do not");
    const chaseScore = [...(chasePack?.querySelectorAll("span") ?? [])].find((node) => node.textContent === "+1.1\u03c3");
    assert.ok(chaseScore && !chaseScore.className.includes("font-head"), "chase index values keep quiet row scale so the leader reads first");
    assert.ok(leaderRow.className.includes("border-line-strong"), "a stronger rule separates the leader from the chase pack");
    const leaderAvatar = leaderRow.querySelector("img, [aria-hidden='true']");
    assert.ok(!leaderAvatar || !leaderAvatar.getAttribute("style")?.includes("56px"), "the leader avatar no longer inflates beyond the shared row geometry");
    const chaseRowText = chasePack?.textContent ?? "";
    assert.match(chaseRowText, /stays close on team win%/, "every row carries its single case edge in the same anatomy, including unparseable backend noise degraded gracefully");
    const unitValue = [...leaderRow.querySelectorAll("span")].find((node) => node.textContent === "78.0%");
    assert.ok(unitValue?.className.includes("font-semibold"), "the driver value carries glance weight inside its unit");
    const unitLabel = unitValue?.parentElement?.querySelector("span");
    assert.equal(unitLabel?.textContent, "WIN%", "the stat label shares one fixed-width line with its value so the two read as one coupled unit");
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

test("awards ranks from unrounded scores and reserves shared ranks for true ties", async () => {
  const close = await renderAwards(tiedPayload([2.31, 2.34]));
  try {
    const text = close.host.textContent ?? "";
    assert.doesNotMatch(text, /\+2\.31σ|\+2\.34σ/, "hundredths precision never renders, because sub-tenth gaps are not decision-relevant");
    assert.equal((text.match(/\+2\.3σ/g) ?? []).length >= 2, true, "both sides of a display-level tie carry the same rounded index");
    const ladder = close.host.querySelector('[aria-label="Award race ladder"]');
    const closeRanks = [...(ladder?.querySelectorAll("[class*='tabular-nums']") ?? [])]
      .map((node) => node.textContent)
      .filter((value) => value === "1" || value === "2");
    assert.deepEqual(closeRanks.slice(0, 2), ["1", "1"], "scores level at the displayed precision share one rank instead of pretending a hierarchy");
    assert.equal(close.host.querySelectorAll('[aria-label$="projection leader"]').length, 2, "a display-level tie treats both candidates as co-leaders with equal emphasis");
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
    assert.doesNotMatch(text, /\+2\.31σ|\+2\.36σ/, "no hundredths precision appears without a display collision");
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
    assert.deepEqual(ranks.slice(0, 2), ["1", "1"], "a true underlying tie shares one rank");
    assert.equal(level.host.querySelectorAll('[aria-label$="projection leader"]').length, 2, "true co-leaders carry visually equal leader treatment");
  } finally {
    await act(async () => level.root.unmount());
    globalThis.fetch = level.previousFetch;
    level.dom.window.close();
  }
});
