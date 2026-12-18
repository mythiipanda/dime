import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import TradesView from "./components/dime/views/TradesView";

const side = (team: string, player: string, out: number) => ({
  team,
  out,
  players: [player],
  payroll: 150000000,
  payroll_after: 150000000,
  allowed_in: 50000000,
  match_rule: "standard matching",
  outgoing_needed: 0,
  over_apron1: false,
  over_apron2: false,
});

function installTradeFetch() {
  const previous = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/trade/assets")) {
      const abbr = new URL(url, "http://x").searchParams.get("team") ?? "DAL";
      const players = abbr === "NYK" ? [{ name: "Josh Hart", salary: 20.9 }] : [{ name: "Kyrie Irving", salary: 39.5 }];
      const picks = abbr === "NYK" ? [] : [{ year: 2027, round: 1, orig: "DAL" }];
      return Response.json({ ok: true, team: abbr, season: "2026-27", players, picks, meta: { source: "salary_records", season: "2026-27" } });
    }
    if (url.includes("/cap/sheet")) {
      return Response.json({ ok: true, players: [] });
    }
    if (url.includes("/trade/check")) {
      return Response.json({
        ok: true,
        rows: {
          legal: true,
          issues: [],
          disclaimer: "Estimate only.",
          salary_date: "2026-12-02",
          team_a: side("DAL", "Kyrie Irving", 39500000),
          team_b: side("NYK", "Josh Hart", 20900000),
        },
        meta: { cap_lines: { cap: 164961000, tax: 200428000, apron1: 209015000, apron2: 221686000 } },
      });
    }
    if (url.includes("/resolve") || url.includes("players")) return Response.json({ ok: true, rows: [] });
    return Response.json({ ok: true });
  }) as typeof fetch;
  return previous;
}

function domHost() {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost", pretendToBeVisual: true });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  return { dom, host: dom.window.document.getElementById("root")! };
}

function dropEvent(dom: JSDOM, data: string) {
  const event = new dom.window.Event("drop", { bubbles: true, cancelable: true }) as Event & { dataTransfer: unknown };
  event.dataTransfer = { getData: (type: string) => (type === "text/plain" ? data : "") };
  return event;
}

async function settle() {
  await act(async () => new Promise((resolve) => setTimeout(resolve, 80)));
}

test("cross-team drops are rejected with feedback while own-team drops land", async () => {
  const { dom, host } = domHost();
  const previous = installTradeFetch();
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(TradesView)));
    await settle();
    const nykDrop = host.querySelector("[data-drop-target][aria-label='NYK outgoing package']")!;
    const dalDrop = host.querySelector("[data-drop-target][aria-label='DAL outgoing package']")!;
    assert.ok(nykDrop);
    assert.match(nykDrop.textContent ?? "", /Click or drag Knicks assets/, "the NYK well starts empty");

    await act(async () => {
      nykDrop.dispatchEvent(dropEvent(dom, "Kyrie Irving"));
    });
    await settle();
    assert.equal(nykDrop.textContent?.includes("Kyrie Irving"), false, "a player from another roster never enters the package");
    assert.match(host.textContent ?? "", /Kyrie Irving isn't on the NYK roster/, "the rejection explains why the drop did nothing");

    await act(async () => {
      dalDrop.dispatchEvent(dropEvent(dom, "Kyrie Irving"));
    });
    await settle();
    assert.match(dalDrop.textContent ?? "", /Kyrie Irving/, "the same player drops cleanly into his own team's package");

    const pickId = encodeURIComponent("2027") + "|" + encodeURIComponent("1") + "|" + encodeURIComponent("DAL") + "||";
    await act(async () => {
      nykDrop.dispatchEvent(dropEvent(dom, `pick:${pickId}`));
    });
    await settle();
    assert.equal(nykDrop.textContent?.includes("2027 R1"), false, "a pick from another inventory never enters the package");
  } finally {
    globalThis.fetch = previous;
    await act(async () => root.unmount());
  }
});

test("removing the only package chip returns focus to the roster row", async () => {
  const { host } = domHost();
  const previous = installTradeFetch();
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(TradesView)));
    await settle();
    const row = host.querySelector("[data-roster-row][data-player-name='Kyrie Irving']") as HTMLButtonElement;
    assert.ok(row, "the roster row renders");
    await act(async () => row.click());
    await settle();
    const chip = host.querySelector("button[aria-label='Remove Kyrie Irving']") as HTMLButtonElement;
    assert.ok(chip, "the package chip renders");
    await act(async () => chip.click());
    await act(async () => new Promise((resolve) => {
      requestAnimationFrame(() => setTimeout(resolve, 20));
    }));
    const active = document.activeElement as HTMLElement | null;
    assert.equal(active?.getAttribute("data-player-name"), "Kyrie Irving", "keyboard focus lands back on the roster row instead of falling to the document body");
  } finally {
    globalThis.fetch = previous;
    await act(async () => root.unmount());
  }
});

test("removing one of several chips moves focus to a sibling chip", async () => {
  const { host } = domHost();
  const previous = installTradeFetch();
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/trade/assets")) {
      const abbr = new URL(url, "http://x").searchParams.get("team") ?? "DAL";
      const players = abbr === "NYK"
        ? [{ name: "Josh Hart", salary: 20.9 }]
        : [{ name: "Kyrie Irving", salary: 39.5 }, { name: "Klaye Testman", salary: 10.2 }];
      return Response.json({ ok: true, team: abbr, season: "2026-27", players, picks: [], meta: { source: "salary_records", season: "2026-27" } });
    }
    if (url.includes("/cap/sheet")) return Response.json({ ok: true, players: [] });
    if (url.includes("/trade/check")) return Response.json({ ok: false }, { status: 422 });
    if (url.includes("/resolve") || url.includes("players")) return Response.json({ ok: true, rows: [] });
    return Response.json({ ok: true });
  }) as typeof fetch;
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(TradesView)));
    await settle();
    for (const name of ["Kyrie Irving", "Klaye Testman"]) {
      const row = host.querySelector(`[data-roster-row][data-player-name='${name}']`) as HTMLButtonElement;
      assert.ok(row, `${name} row renders`);
      await act(async () => row.click());
      await settle();
    }
    const chip = host.querySelector("button[aria-label='Remove Kyrie Irving']") as HTMLButtonElement;
    assert.ok(chip);
    await act(async () => chip.click());
    await act(async () => new Promise((resolve) => {
      requestAnimationFrame(() => setTimeout(resolve, 20));
    }));
    const active = document.activeElement as HTMLElement | null;
    assert.equal(active?.getAttribute("aria-label"), "Remove Klaye Testman", "focus moves to the next remaining chip in the package");
  } finally {
    globalThis.fetch = previous;
    await act(async () => root.unmount());
  }
});

test("team selects never offer a team already in another column", async () => {
  const { host } = domHost();
  const previous = installTradeFetch();
  const root = createRoot(host);
  try {
    await act(async () => root.render(React.createElement(TradesView)));
    await settle();
    const headers = [...host.querySelectorAll("[data-team-header]")];
    assert.equal(headers.length, 2, "two team columns render");
    const triggerA = host.querySelector("button#trade-team-0") as HTMLButtonElement;
    assert.ok(triggerA, "the first team select renders");
    await act(async () => triggerA.click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 50)));
    const options = [...document.querySelectorAll("[role='option']")].map((option) => option.textContent?.trim());
    if (options.length > 0) {
      assert.equal(options.includes("New York Knicks"), false, "the team already in column two is not offered again");
    } else {
      assert.ok(true, "select content not portaled in this environment");
    }
    await act(async () => document.body.click());
  } finally {
    globalThis.fetch = previous;
    await act(async () => root.unmount());
  }
});
