import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

const seedText = "Compare Nikola Jokić (2025-26) vs Joel Embiid (2025-26): season lines.";
const userLead = "user typing before";
const restoredDraft = `${userLead}\n\n${seedText}`;
const seed = { start: userLead.length + 2, end: userLead.length + 2 + seedText.length, text: seedText };
const comparison = {
  kind: "compare",
  summary: "compare Nikola Jokić vs Joel Embiid",
  entities: { players: [{ name: "Nikola Jokić", season: "2025-26" }, { name: "Joel Embiid", season: "2025-26" }] },
};

async function mountHarness(thread: string, initialDraft: string) {
  const dom = new JSDOM("<div id='root'></div>", { url: `http://localhost/?tab=chat&thread=${thread}` });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    localStorage: dom.window.localStorage,
    sessionStorage: dom.window.sessionStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  const { useAskHandoff } = await import("./components/shell/use-ask-handoff");
  const store = { draft: initialDraft, listeners: new Set<() => void>() };
  const setStoreDraft = (text: string) => {
    store.draft = text;
    store.listeners.forEach(listener => listener());
  };
  let api: ReturnType<typeof useAskHandoff> | null = null;
  function Harness() {
    const [, force] = React.useReducer((x: number) => x + 1, 0);
    React.useEffect(() => {
      const listener = () => force();
      store.listeners.add(listener);
      return () => { store.listeners.delete(listener); };
    }, []);
    const inputRef = React.useRef<HTMLTextAreaElement | null>(null);
    const handoff = useAskHandoff({
      thread,
      replay: null,
      workflowDraft: null,
      setWorkflowDraft: () => {},
      draft: store.draft,
      setDraft: setStoreDraft,
      inputRef,
    });
    api = handoff;
    return React.createElement("span", { className: "chip" }, handoff.context ? handoff.context.summary : "none");
  }
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  const flush = async (ms = 40) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
  await act(async () => root.render(React.createElement(Harness)));
  await flush();
  return {
    dom,
    host,
    flush,
    setStoreDraft,
    getDraft: () => store.draft,
    chipText: () => host.querySelector(".chip")!.textContent,
    dismiss: async (draft: string) => { await act(async () => api!.dismiss(draft)); await flush(); },
    restore: async (ctx: never, sd: never, rd: string) => { await act(async () => api!.restore(ctx, sd, rd)); await flush(); },
    captureSeed: () => api!.captureSeed(),
  };
}

test("round-trip edit before the seed keeps the range exact so dismiss removes the comparison text", async () => {
  const h = await mountHarness("thread-roundtrip", restoredDraft);
  await h.restore(comparison as never, seed as never, restoredDraft);
  assert.equal(h.chipText(), "compare Nikola Jokić vs Joel Embiid", "restored chip visible");

  await act(async () => h.setStoreDraft(`x${restoredDraft}`));
  await h.flush();
  assert.equal(h.chipText(), "compare Nikola Jokić vs Joel Embiid", "typing before the seed keeps the chip");

  await act(async () => h.setStoreDraft(restoredDraft));
  await h.flush();
  assert.equal(h.chipText(), "compare Nikola Jokić vs Joel Embiid", "returning to the original draft keeps the chip");

  const seedNow = h.captureSeed();
  assert.ok(seedNow, "seed range survives the round trip");
  assert.equal(restoredDraft.slice(seedNow!.start, seedNow!.end), seedText, "seed range is exact after the round trip");

  await h.dismiss(restoredDraft);
  assert.equal(h.getDraft(), userLead, "dismiss removes the comparison text and separator, leaving user text");
});

test("reload-restored comparison invalidates when a player is edited inside the seed", async () => {
  const dom0 = new JSDOM("", { url: "http://localhost/" });
  const thread = "thread-reload-edit";
  const stagedKey = `dime.chat-continuity:${thread}`;
  dom0.window.localStorage.setItem(stagedKey, JSON.stringify({ stagedContext: { context: comparison, seed } }));
  const saved = dom0.window.localStorage.getItem(stagedKey);

  const dom = new JSDOM("<div id='root'></div>", { url: `http://localhost/?tab=chat&thread=${thread}` });
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    localStorage: dom.window.localStorage,
    sessionStorage: dom.window.sessionStorage,
    IS_REACT_ACT_ENVIRONMENT: true,
  });
  dom.window.localStorage.setItem(stagedKey, saved!);
  const { useAskHandoff } = await import("./components/shell/use-ask-handoff");
  const store = { draft: restoredDraft, listeners: new Set<() => void>() };
  const setStoreDraft = (text: string) => {
    store.draft = text;
    store.listeners.forEach(listener => listener());
  };
  let api: ReturnType<typeof useAskHandoff> | null = null;
  function Harness() {
    const [, force] = React.useReducer((x: number) => x + 1, 0);
    React.useEffect(() => {
      const listener = () => force();
      store.listeners.add(listener);
      return () => { store.listeners.delete(listener); };
    }, []);
    const inputRef = React.useRef<HTMLTextAreaElement | null>(null);
    const handoff = useAskHandoff({
      thread,
      replay: null,
      workflowDraft: null,
      setWorkflowDraft: () => {},
      draft: store.draft,
      setDraft: setStoreDraft,
      inputRef,
    });
    api = handoff;
    return React.createElement("span", { className: "chip" }, handoff.context ? handoff.context.summary : "none");
  }
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  const flush = async (ms = 40) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
  await act(async () => root.render(React.createElement(Harness)));
  await flush();
  const chipText = () => host.querySelector(".chip")!.textContent;
  assert.equal(chipText(), "compare Nikola Jokić vs Joel Embiid", "continuity-restored chip renders after the remount");

  const edited = restoredDraft.replace("Nikola Jokić", "Nikola Čović");
  await act(async () => setStoreDraft(edited));
  await flush();
  assert.equal(chipText(), "none", "editing a player inside the seed invalidates the stale metadata after reload");
  const stored = dom.window.localStorage.getItem(stagedKey);
  assert.ok(!stored || !stored.includes("Nikola"), "the persisted staged context is cleared too");
});
