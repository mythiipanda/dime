import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

test("restored comparison seed range invalidates on player edits and removes cleanly on dismiss", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=chat&thread=thread-restore-seed" });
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
  const comparison = {
    kind: "compare",
    summary: "compare Nikola Jokić vs Joel Embiid",
    entities: { players: [{ name: "Nikola Jokić", season: "2025-26" }, { name: "Joel Embiid", season: "2025-26" }] },
  };
  const userLead = "user typing before";
  const seedText = "Compare Nikola Jokić vs Joel Embiid: season lines.";
  const restoredDraft = `${userLead}\n\n${seedText}`;
  const seed = { start: userLead.length + 2, end: userLead.length + 2 + seedText.length, text: seedText };
  assert.equal(restoredDraft.slice(seed.start, seed.end), seedText, "test seed geometry is sound");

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
      thread: "thread-restore-seed",
      replay: null,
      workflowDraft: null,
      setWorkflowDraft: () => {},
      draft: store.draft,
      setDraft: setStoreDraft,
      inputRef,
    });
    api = handoff;
    return React.createElement("div", null,
      React.createElement("span", { className: "chip" }, handoff.context ? handoff.context.summary : "none"),
    );
  }
  const host = dom.window.document.getElementById("root")!;
  const root = createRoot(host);
  const flush = async (ms = 40) => act(async () => { await new Promise(resolve => setTimeout(resolve, ms)); });
  const chipText = () => host.querySelector(".chip")!.textContent;
  try {
    await act(async () => root.render(React.createElement(Harness)));
    await flush();
    assert.equal(chipText(), "none", "no chip before restore");

    await act(async () => api!.restore(comparison, seed, restoredDraft));
    await flush();
    assert.equal(chipText(), "compare Nikola Jokić vs Joel Embiid", "restored chip renders the comparison metadata");

    await act(async () => setStoreDraft(`${restoredDraft} plus defense`));
    await flush();
    assert.equal(chipText(), "compare Nikola Jokić vs Joel Embiid", "typing after the seed keeps the chip");

    await act(async () => setStoreDraft(restoredDraft.replace("Nikola Jokić", "Victor Wembanyama")));
    await flush();
    assert.equal(chipText(), "none", "editing a player inside the seed invalidates the stale metadata");

    await act(async () => api!.restore(comparison, seed, restoredDraft));
    await act(async () => setStoreDraft(restoredDraft));
    await flush();
    assert.equal(chipText(), "compare Nikola Jokić vs Joel Embiid", "chip restored again for the dismiss probe");
    await act(async () => api!.dismiss(store.draft));
    await flush();
    assert.equal(chipText(), "none", "dismiss removes the chip");
    assert.equal(store.draft, userLead, "dismiss removes the comparison seed text and the separator, preserving user typing");
  } finally {
    await act(async () => root.unmount());
  }
});
