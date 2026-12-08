import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { VerdictBanner } from "./components/dime/views/trades/VerdictBanner";

test("verdict leads, constraints inline, disclaimer quiet and last", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  const check = {
    state: "ok" as const,
    rows: {
      legal: true,
      issues: [],
      disclaimer: "Estimate only, rules simplified. Skips cash and exceptions. Confirm with a cap specialist.",
      salary_date: "2026-12-02",
      team_a: { team: "DAL", out: 2, players: ["Player A"], payroll: 50000000, allowed_in: 60000000, match_rule: "125%+100k", outgoing_needed: 40000000, over_apron1: false, over_apron2: false },
      team_b: { team: "NYK", out: 1, players: ["Player B"], payroll: 45000000, allowed_in: 55000000, match_rule: "125%+100k", outgoing_needed: 35000000, over_apron1: true, over_apron2: false },
    },
  };
  await act(async () => root.render(React.createElement(VerdictBanner, { check, verdictDrift: null, snapshot: null, currentVerdict: null })));
  const region = host.querySelector("[role='region']")!;
  const verdictEl = [...region.querySelectorAll("div")].find((d) => d.textContent === "Legal trade")!;
  assert.ok(verdictEl, "verdict text present");
  assert.match(verdictEl.className, /text-title/, "verdict renders at title scale");
  assert.match(verdictEl.className, /text-green/, "legal verdict is green");
  const firstRow = verdictEl.parentElement!;
  assert.ok(firstRow.textContent?.includes("NYK over apron 1"), "apron chip shares the verdict row");
  const apronEl = [...firstRow.querySelectorAll("span")].find((el) => el.textContent === "NYK over apron 1")!;
  assert.match(apronEl.className, /text-orange/, "legal apron caveat stays severity-legible");
  assert.doesNotMatch(apronEl.className, /bg-orange-tint/, "legal apron caveat stays below alert emphasis");
  assert.ok(firstRow.textContent?.includes("salaries as of"), "salary date on verdict row");
  const text = region.textContent ?? "";
  assert.ok(text.indexOf("Legal trade") < text.indexOf("Estimate only"), "verdict precedes disclaimer");
  const disclaimerEl = [...region.querySelectorAll("div")].find((d) => d.textContent === "Estimate only, rules simplified. Skips cash and exceptions. Confirm with a cap specialist.")!;
  assert.match(disclaimerEl.className, /text-ink-3/, "disclaimer is quiet ink-3");
  assert.doesNotMatch(disclaimerEl.className, /font-semibold/, "disclaimer carries no emphasis");
  await act(async () => root.unmount());
  dom.window.close();
});

test("unknown legality never renders as a failed trade", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  const side = {
    out: 2,
    players: ["Player A"],
    payroll: null,
    allowed_in: 60000000,
    match_rule: "100% matching",
    outgoing_needed: 40000000,
    over_apron1: true,
    over_apron2: null,
  };
  const check = {
    state: "ok" as const,
    rows: {
      legal: null,
      issues: [],
      possible_issues: ["hard-cap consequences depend on unknown salary amounts"],
      disclaimer: "Estimate only.",
      team_a: { ...side, team: "DAL", players: ["Player A"] },
      team_b: { ...side, team: "NYK", players: ["Player B"] },
    },
  };
  await act(async () => root.render(React.createElement(VerdictBanner, { check, verdictDrift: null, snapshot: null, currentVerdict: null })));
  const region = host.querySelector("[role='region']")!;
  const verdictEl = [...region.querySelectorAll("div")].find((d) => d.textContent === "Legality cannot be fully determined")!;
  assert.ok(verdictEl, "unknown verdict is explicit");
  assert.doesNotMatch(verdictEl.className, /text-red/, "unknown verdict is not failure red");
  assert.equal(region.textContent?.includes("Not legal"), false, "null legality is never coerced to illegal");
  assert.ok(region.textContent?.includes("unknown salary amounts"), "the exactness caveat explains the unknown verdict");
  await act(async () => root.unmount());
  dom.window.close();
});
