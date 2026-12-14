import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { useOpenThreadMeta } from "./components/shell/open-thread-meta";
import type { ThreadInfo } from "./lib/api";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

function Probe({ thread, threads }: { thread: string; threads: ThreadInfo[] }) {
  const meta = useOpenThreadMeta(thread, threads);
  return <span data-testid="title">{meta?.title ?? "New conversation"}</span>;
}

type Deferred = { resolve: (value: Response) => void; reject: (error: Error) => void };

function mockFetch(detailBody: unknown) {
  const urls: string[] = [];
  const pending: Deferred[] = [];
  const previous = globalThis.fetch;
  globalThis.fetch = async (input) => {
    const url = String(input);
    urls.push(url);
    if (url.includes("/runs")) throw new Error("runs endpoint must not drive thread metadata");
    return await new Promise<Response>((resolve, reject) => pending.push({ resolve, reject }));
  };
  return {
    urls,
    pending,
    resolveDetail() {
      for (const deferred of pending.splice(0)) deferred.resolve(Response.json(detailBody));
    },
    restore() {
      for (const deferred of pending.splice(0)) deferred.reject(new Error("teardown"));
      globalThis.fetch = previous;
    },
  };
}

const DETAIL = { ok: true, thread: { id: "t-arch", title: "Boston second apron constraints", updated: "2026-12-12T10:00:00Z", turns: 4, archived: true, archived_at: "2026-12-12T11:00:00Z" } };

async function flush() {
  await act(async () => { await new Promise(resolve => setTimeout(resolve, 10)); });
}

test("open thread metadata loads the saved title keyed by thread id when the detail response arrives before the list", async () => {
  const mock = mockFetch(DETAIL);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<React.StrictMode><Probe thread="t-arch" threads={[]} /></React.StrictMode>));
    assert.ok(mock.pending.length > 0, "the per-thread lookup fires without waiting for the list");
    mock.resolveDetail();
    await flush();
    assert.equal(host.querySelector('[data-testid="title"]')?.textContent, "Boston second apron constraints");
    await act(async () => root.render(<React.StrictMode><Probe thread="t-arch" threads={[]} /></React.StrictMode>));
    await flush();
    assert.equal(host.querySelector('[data-testid="title"]')?.textContent, "Boston second apron constraints", "the list returning afterwards never reverts the saved title");
    assert.ok(mock.urls.every(url => !url.includes("/runs")), "metadata never falls back to run-derived titles");
    assert.ok(mock.urls.some(url => /\/api\/threads\/t-arch\?/.test(url)), "the lookup is keyed by thread id");
  } finally {
    mock.restore();
    await act(async () => root.unmount());
    host.remove();
  }
});

test("open thread metadata survives the list returning before the detail response", async () => {
  const mock = mockFetch(DETAIL);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<React.StrictMode><Probe thread="t-arch" threads={[]} /></React.StrictMode>));
    await act(async () => root.render(<React.StrictMode><Probe thread="t-arch" threads={[
      { id: "t-other", title: "Unrelated conversation", updated: "2026-12-12T09:00:00Z", turns: 2 },
    ]} /></React.StrictMode>));
    await flush();
    assert.equal(host.querySelector('[data-testid="title"]')?.textContent, "New conversation", "no title is fabricated while the detail response is pending");
    mock.resolveDetail();
    await flush();
    assert.equal(host.querySelector('[data-testid="title"]')?.textContent, "Boston second apron constraints", "the saved title lands even when the list resolved first");
  } finally {
    mock.restore();
    await act(async () => root.unmount());
    host.remove();
  }
});

test("an active list row for the thread supplies metadata without waiting on the detail lookup", async () => {
  const mock = mockFetch(DETAIL);
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => root.render(<Probe thread="t-arch" threads={[
      { id: "t-arch", title: "Boston second apron constraints", updated: "2026-12-12T10:00:00Z", turns: 4 },
    ]} />));
    await flush();
    assert.equal(host.querySelector('[data-testid="title"]')?.textContent, "Boston second apron constraints");
  } finally {
    mock.restore();
    await act(async () => root.unmount());
    host.remove();
  }
});
