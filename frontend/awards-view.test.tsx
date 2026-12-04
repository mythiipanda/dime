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
            { stat: "PPG", value: 24.0, z: 0.7 },
          ],
          case_for: "stays close on team win% at 70.0",
          case_against: "trails the leader on efficiency",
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
    assert.match(text, /78\.0 team win%/);
    assert.match(text, /62\.0 ts%/);
    assert.match(text, /team win% at 78\.0/);
    assert.doesNotMatch(text, /0\.78 team win%/);
    const playerLine = host.querySelector<HTMLElement>("[title='Giannis Antetokounmpo · MIL']");
    assert.ok(playerLine);
    assert.equal(playerLine.classList.contains("truncate"), false);
    const askButton = [...host.querySelectorAll("button")].find((node) => node.textContent?.includes("Ask Dime about this race"));
    const header = askButton?.closest("div");
    assert.ok(header?.className.includes("flex-wrap"), "the narrow header wraps instead of compressing the season chip");
    const seasonChip = [...host.querySelectorAll("span")].find((node) => node.textContent?.trim() === "2026-27");
    assert.ok(seasonChip?.className.includes("whitespace-nowrap"), "the season chip never wraps its season label");
    const leaderRank = [...host.querySelectorAll("span")].find((node) => node.textContent?.trim() === "1");
    assert.ok(leaderRank?.className.includes("text-accent-ink"), "the leader rank uses the higher-contrast accent ink");
    assert.equal(leaderRank?.classList.contains("text-accent"), false, "the leader rank does not use the low-contrast accent text token");
    const runnerUp = [...host.querySelectorAll("span")].find((node) => node.textContent?.includes("Current Beta"));
    assert.equal(runnerUp?.className.includes("font-bold"), false, "only the projection leader uses bold player emphasis");
    const selectorRegion = host.querySelector('[role="region"][aria-label="Award race selector"]');
    assert.ok(selectorRegion, "the horizontal award selector exposes a named scroll region");
    assert.equal(selectorRegion.getAttribute("tabindex"), "0", "the horizontal award selector is keyboard focusable");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previousFetch;
    dom.window.close();
  }
});
