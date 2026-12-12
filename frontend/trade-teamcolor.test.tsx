import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import TradesView from "./components/dime/views/TradesView";

test("picked roster rows tint with team hue not blue accent", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const previous = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.includes("/trade/assets")) {
      const abbr = new URL(url, "http://x").searchParams.get("team") ?? (url.includes("NYK") ? "NYK" : "DAL");
      const players = abbr === "NYK" ? [{ name: "Josh Hart", salary: 20.9 }] : [{ name: "Kyrie Irving", salary: 39.5 }];
      return Response.json({ ok: true, team: abbr, season: "2026-27", players, picks: [], meta: { source: "salary_records", season: "2026-27" } });
    }
    if (url.includes("/resolve") || url.includes("players")) return Response.json({ ok: true, rows: [] });
    return Response.json({ ok: false }, { status: 422 });
  }) as typeof fetch;
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  await act(async () => root.render(React.createElement(TradesView)));
  await act(async () => new Promise(r => setTimeout(r, 100)));
  const headers = [...host.querySelectorAll("[data-team-header]")];
  assert.equal(headers.length, 2);
  assert.equal(headers[0]!.getAttribute("style") ?? "", "", "the first column header carries no flood tint or edge stripe");
  assert.equal(headers[1]!.getAttribute("style") ?? "", "", "the second column header carries no flood tint or edge stripe");
  const dots = headers.map((header) => header.querySelector("span[aria-hidden='true'][style]"));
  assert.match(dots[0]?.getAttribute("style") ?? "", /00538C|0, 83, 140/i, "the first column identity dot carries its team color");
  assert.match(dots[1]?.getAttribute("style") ?? "", /F58426|245, 132, 38/i, "the second column identity dot carries its distinct team color");
  const hart = [...host.querySelectorAll("button")].find(b => b.textContent?.includes("Josh Hart"))!;
  await act(async () => hart.click());
  await act(async () => new Promise(r => setTimeout(r, 50)));
  const style = hart.getAttribute("style") ?? "";
  assert.match(style, /F58426|245, 132, 38/i, `NYK picked row should tint orange, got: ${style}`);
  assert.doesNotMatch(hart.className, /bg-accent-tint/);
  const kyrie = [...host.querySelectorAll("button")].find(b => b.textContent?.includes("Kyrie Irving"))!;
  await act(async () => kyrie.click());
  await act(async () => new Promise(r => setTimeout(r, 50)));
  assert.match(kyrie.getAttribute("style") ?? "", /00538C|0, 83, 140/i);
  await act(async () => root.unmount());
  globalThis.fetch = previous;
  dom.window.close();
});
