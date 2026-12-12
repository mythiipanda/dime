import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import React, { act } from "react";
import { createRoot } from "react-dom/client";
import { ReasoningTrace } from "./components/ds/ReasoningTrace";

async function renderTrace(props: { text: string; streaming: boolean; durationMs?: number }) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(<ReasoningTrace {...props} />));
  return { host, root };
}

async function cleanup(host: HTMLElement, root: ReturnType<typeof createRoot>) {
  await act(async () => root.unmount());
  host.remove();
}

test("absent reasoning renders no chrome", async () => {
  const { host, root } = await renderTrace({ text: "", streaming: true });
  try {
    assert.equal(host.innerHTML, "");
  } finally {
    await cleanup(host, root);
  }
  const done = await renderTrace({ text: "   ", streaming: false });
  try {
    assert.equal(done.host.innerHTML, "");
  } finally {
    await cleanup(done.host, done.root);
  }
});

test("streaming reasoning shows the thinking label and flowing text", async () => {
  const { host, root } = await renderTrace({ text: "checking the warehouse coverage", streaming: true });
  try {
    const text = host.textContent ?? "";
    assert.match(text, /Thinking…/);
    assert.match(text, /checking the warehouse coverage/);
    assert.equal(host.querySelector(".reasoning-trace-summary"), null);
    assert.ok(host.querySelector(".reasoning-trace-stream"));
  } finally {
    await cleanup(host, root);
  }
});

test("completed reasoning collapses to a factual one-line affordance", async () => {
  const { host, root } = await renderTrace({ text: "the trace body", streaming: false, durationMs: 12000 });
  try {
    const button = host.querySelector<HTMLButtonElement>(".reasoning-trace-summary");
    assert.ok(button);
    assert.match(button.textContent ?? "", /^Thought for 12s$/);
    assert.equal(button.getAttribute("aria-expanded"), "false");
    assert.doesNotMatch(button.textContent ?? "", /trace body/);
  } finally {
    await cleanup(host, root);
  }
});

test("completed reasoning without meaningful duration falls back to a plain label", async () => {
  const { host, root } = await renderTrace({ text: "the trace body", streaming: false, durationMs: 200 });
  try {
    const button = host.querySelector<HTMLButtonElement>(".reasoning-trace-summary");
    assert.match(button?.textContent ?? "", /^Reasoning$/);
  } finally {
    await cleanup(host, root);
  }
});

test("expanding the collapsed trace reveals the full reasoning text", async () => {
  const { host, root } = await renderTrace({ text: "the full trace body", streaming: false, durationMs: 3000 });
  try {
    const button = host.querySelector<HTMLButtonElement>(".reasoning-trace-summary");
    assert.ok(button);
    await act(async () => button.click());
    assert.equal(button.getAttribute("aria-expanded"), "true");
    assert.ok(host.querySelector(".reasoning-trace-body"));
    await act(async () => button.click());
    assert.equal(button.getAttribute("aria-expanded"), "false");
  } finally {
    await cleanup(host, root);
  }
});

test("long durations render in minutes and seconds", async () => {
  const { host, root } = await renderTrace({ text: "body", streaming: false, durationMs: 95000 });
  try {
    const button = host.querySelector<HTMLButtonElement>(".reasoning-trace-summary");
    assert.match(button?.textContent ?? "", /^Thought for 1m 35s$/);
  } finally {
    await cleanup(host, root);
  }
});
