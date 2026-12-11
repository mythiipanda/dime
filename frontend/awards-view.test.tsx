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
            { stat: "team win%", value: 0.78, z: 1.4 },
            { stat: "TS%", value: 0.62, z: 1.1 },
            { stat: "PPG", value: 25.0, z: 0.8 },
            { stat: "RPG", value: 10.0, z: 0.7 },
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
    Element: dom.window.Element,
    Node: dom.window.Node,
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
    assert.match(text, /standard deviations from the pool average/, "the ladder explains the sigma unit once for every viewport");
    assert.match(text, /\+1\.4σ/, "pool-relative evidence uses normalized sigma notation");
    assert.doesNotMatch(text, /z\+1\.4|z \+1\.4/, "raw z-score shorthand does not leak into the interface");
    assert.doesNotMatch(text, /10\.0 · pool average 8\.0/, "the case line does not repeat a weakness already visible as a fixed evidence column");
    assert.doesNotMatch(text, /\+104\.2/, "defensive rating is a level, not a signed net-rating style delta");
    assert.doesNotMatch(text, /Case against/);
    assert.doesNotMatch(text, /0\.78\s*team win%/);
    assert.match(text, /2025-26 Shai Gilgeous-Alexander 93\.9% share/);
    assert.match(text, /2024-25 Shai Gilgeous-Alexander/);
    assert.match(text, /basketball-reference/);
    const playerLine = host.querySelector<HTMLElement>("[title='Current Beta · NYK']");
    assert.ok(playerLine);
    assert.equal(playerLine.classList.contains("truncate"), false);
    const playerName = [...playerLine.querySelectorAll("span")].find((node) => node.textContent === "Current Beta");
    assert.equal(playerName?.classList.contains("truncate"), false, "player names stay untruncated while horizontal room exists");
    const askButton = [...host.querySelectorAll("button")].find((node) => node.textContent?.includes("Ask Dime to break down the"));
    const header = askButton?.closest("div");
    assert.ok(header?.className.includes("flex-wrap"), "the narrow header wraps instead of compressing the season chip");
    const seasonChip = [...host.querySelectorAll("span")].find((node) => node.textContent?.trim() === "2026-27");
    assert.ok(seasonChip?.className.includes("whitespace-nowrap"), "the season chip never wraps its season label");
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
    assert.ok(leaderRow.textContent?.includes("+1.42σ"), "the leader row states its exact projection in standard-deviation units");
    assert.ok(!leaderRow.textContent?.includes("leads by"), "the leader row drops the mirrored leads-by chip the runner-up already carries");
    assert.equal((leaderRow.textContent?.match(/78\.0%/g) ?? []).length, 1, "the case line never repeats a stat already rendered as an evidence column");
    assert.ok(chasePack?.textContent?.includes("+1.11σ"), "each chase row states its exact projection in standard-deviation units");
    const ladder = host.querySelector('[aria-label="Award race ladder"]');
    assert.ok(ladder?.textContent?.includes("—"), "a missing fixed-column statistic renders as absent rather than being substituted");
    assert.ok(!chasePack?.textContent?.includes("11.5"), "a candidate's next-best driver does not migrate into a column with a different meaning");
    assert.ok(chasePack?.textContent?.includes("trails by 0.31σ"), "each chase row labels its exact gap to the leader with its unit");
    const runnerUp = [...host.querySelectorAll("span")].find((node) => node.textContent?.includes("Current Beta"));
    assert.equal(runnerUp?.className.includes("font-bold"), false, "only the projection leader uses bold player emphasis");
    const selectorRegion = host.querySelector('[role="region"][aria-label="Award race selector"]');
    assert.ok(selectorRegion, "the horizontal award selector exposes a named scroll region");
    assert.equal(selectorRegion.getAttribute("tabindex"), "0", "the horizontal award selector is keyboard focusable");
    const raceIndex = host.querySelector('[aria-label="Other award races"]');
    assert.ok(raceIndex?.textContent?.includes("Current Gamma"), "the cross-award index fills the remaining viewport with the next contenders");
    assert.ok(raceIndex?.textContent?.includes("Current Delta"), "the cross-award index includes the runner-up row for each race");
    assert.ok(!raceIndex?.textContent?.includes("leads by"), "the cross-award index drops the mirrored leader margin");
    assert.ok(raceIndex?.textContent?.includes("trails by 0.18σ"), "the cross-award index labels the runner-up gap exactly with its unit");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});
