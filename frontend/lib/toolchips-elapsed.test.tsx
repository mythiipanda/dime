import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { ToolChips } from "../components/ds/ToolChips";

const tools = [{ key: "k1", name: "sql_exec", label: "Queried warehouse", status: "running" as const }];

test("elapsed clock renders while busy with startedAt", () => {
  const html = renderToStaticMarkup(createElement(ToolChips, { tools, busy: true, startedAt: Date.now() - 5000 }));
  assert.ok(html.includes("tool-chips-elapsed"), "elapsed element present");
});

test("no elapsed element without startedAt or when not busy", () => {
  const off = renderToStaticMarkup(createElement(ToolChips, { tools, busy: true }));
  assert.ok(!off.includes("tool-chips-elapsed"));
});

test("expectation hint appears only once the run passes 60 seconds", () => {
  const young = renderToStaticMarkup(createElement(ToolChips, { tools, busy: true, startedAt: Date.now() - 30000 }));
  assert.ok(!young.includes("tool-chips-hint"), "no hint at 30s");
  const old = renderToStaticMarkup(createElement(ToolChips, { tools, busy: true, startedAt: Date.now() - 61000 }));
  assert.ok(old.includes("Deep questions can take a few minutes."), "hint copy at 61s");
});

test("hint never renders for completed turns", () => {
  const done = renderToStaticMarkup(createElement(ToolChips, { tools, busy: false, startedAt: Date.now() - 61000 }));
  assert.ok(!done.includes("tool-chips-hint"));
});
