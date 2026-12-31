import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";

function installInputPolyfill(dom: JSDOM) {
  const proto = dom.window.HTMLElement.prototype as unknown as { attachEvent?: () => void; detachEvent?: () => void };
  if (!proto.attachEvent) {
    proto.attachEvent = () => {};
    proto.detachEvent = () => {};
  }
}

test("command palette resolves players asynchronously and keyboard-selects the active entity", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=chat", pretendToBeVisual: true });
  installInputPolyfill(dom);
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), MutationObserver: dom.window.MutationObserver, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent, KeyboardEvent: dom.window.KeyboardEvent, MouseEvent: dom.window.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: dom.window.navigator });
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  const { default: DimeCommandPalette } = await import("./components/site/DimeCommandPalette");
  const previous = globalThis.fetch;
  globalThis.fetch = async input => {
    const query = new URL(String(input), "http://localhost").searchParams.get("q");
    const player = query === "horford" ? { id: 201143, full_name: "Al Horford" } : { id: 1628369, full_name: "Jayson Tatum" };
    return Response.json({ rows: { players: [player], teams: [] } });
  };
  const root = createRoot(dom.window.document.getElementById("root")!);
  let picked: { kind: string; name: string } | null = null;
  let closed = false;
  try {
    await act(async () => root.render(<DimeCommandPalette open entries={[]} onClose={() => { closed = true; }} onEntity={(kind, hit) => { picked = { kind, name: hit.name }; }} />));
    const input = dom.window.document.querySelector("input")!;
    assert.equal(input.getAttribute("aria-label"), "Search players, teams, views, and actions");
    const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
    const search = (query: string) => act(async () => {
      input.focus();
      setValue.call(input, query);
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      input.dispatchEvent(new dom.window.KeyboardEvent("keyup", { key: query.at(-1), bubbles: true }));
    });
    await search("horford");
    await act(async () => new Promise(resolve => setTimeout(resolve, 180)));
    assert.match(dom.window.document.body.textContent!, /Al Horford/);
    await search("tatum");
    assert.doesNotMatch(dom.window.document.body.textContent!, /Al Horford/, "an earlier search cannot be opened while typing");
    await act(async () => new Promise(resolve => setTimeout(resolve, 180)));
    assert.match(dom.window.document.body.textContent!, /Jayson Tatum/);
    assert.match(dom.window.document.body.textContent!, /History/);
    await act(async () => input.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    assert.deepEqual(picked, { kind: "player", name: "Jayson Tatum" });
    assert.equal(closed, true);
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
    dom.window.close();
  }
});

test("command palette folds diacritics, orders deterministic results, and navigates with plain ctrl+n/p", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=chat", pretendToBeVisual: true });
  installInputPolyfill(dom);
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), MutationObserver: dom.window.MutationObserver, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent, KeyboardEvent: dom.window.KeyboardEvent, MouseEvent: dom.window.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: dom.window.navigator });
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  const { default: DimeCommandPalette } = await import("./components/site/DimeCommandPalette");
  const root = createRoot(dom.window.document.getElementById("root")!);
  try {
    await act(async () => root.render(<DimeCommandPalette open entries={[
      { id: "contains", label: "Recap report", kind: "view", group: "Views", run: () => {} },
      { id: "keyword", label: "Roster math", kind: "view", group: "Views", keywords: ["salary cap roster"], run: () => {} },
      { id: "prefix", label: "Cap Sheet", kind: "view", group: "Views", run: () => {} },
      { id: "exact", label: "Cap", kind: "view", group: "Views", run: () => {} },
      { id: "jokic", label: "Nikola Jokic", kind: "view", group: "Views", run: () => {} },
      { id: "evidence", label: "Evidence review", kind: "view", group: "Views", run: () => {} },
    ]} onClose={() => {}} />));
    const input = dom.window.document.querySelector("input")!;
    assert.equal(input.getAttribute("aria-autocomplete"), "list");
    const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
    const search = async (value: string) => {
      await act(async () => {
        input.focus();
        setValue.call(input, value);
        input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
        input.dispatchEvent(new dom.window.KeyboardEvent("keyup", { key: value.at(-1) ?? "", bubbles: true }));
      });
    };
    const optionLabels = () => [...dom.window.document.querySelectorAll("[role=option]")].map(option => option.querySelector("span")?.textContent);
    await search("Jokić");
    assert.deepEqual(optionLabels(), ["Nikola Jokic"]);
    await search("É");
    assert.equal(optionLabels()[0], "Evidence review");
    await search("cap");
    assert.deepEqual(optionLabels(), ["Cap", "Cap Sheet", "Roster math", "Recap report"]);
    const keydown = async (key: string, init: KeyboardEventInit = {}) => {
      await act(async () => input.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key, bubbles: true, ...init })));
    };
    const options = () => [...dom.window.document.querySelectorAll("[role=option]")];
    const activeIndex = () => options().findIndex(option => option.id === input.getAttribute("aria-activedescendant"));
    assert.equal(activeIndex(), 0);
    await keydown("n", { ctrlKey: true });
    assert.equal(activeIndex(), 1);
    await keydown("n", { ctrlKey: true });
    assert.equal(activeIndex(), 2);
    await keydown("p", { ctrlKey: true });
    assert.equal(activeIndex(), 1);
    await keydown("N", { ctrlKey: true, shiftKey: true });
    assert.equal(activeIndex(), 1);
    await keydown("p", { ctrlKey: true, altKey: true });
    assert.equal(activeIndex(), 1);
    await keydown("n", { ctrlKey: true, metaKey: true });
    assert.equal(activeIndex(), 1);
    assert.equal(dom.window.document.activeElement, input);
    assert.match(dom.window.document.body.textContent!, /Ctrl\+N\/P/);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("command palette lists recent notebooks and keyboard-selects the deep link", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=chat", pretendToBeVisual: true });
  installInputPolyfill(dom);
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), MutationObserver: dom.window.MutationObserver, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent, KeyboardEvent: dom.window.KeyboardEvent, MouseEvent: dom.window.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: dom.window.navigator });
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  const { default: DimeCommandPalette } = await import("./components/site/DimeCommandPalette");
  const root = createRoot(dom.window.document.getElementById("root")!);
  let opened: string | null = null;
  try {
    await act(async () => root.render(<DimeCommandPalette open entries={[]} onClose={() => {}} notebooks={[{ id: "nb-1", title: "Cap space deep dive", updated_at: "2026-12-02T00:00:00Z" }, { id: "nb-2", title: "Rotation study", updated_at: "2026-12-01T00:00:00Z" }]} onOpenNotebook={id => { opened = id; }} />));
    assert.match(dom.window.document.body.textContent!, /Recent notebooks/);
    const options = [...dom.window.document.querySelectorAll("[role=option]")];
    const notebookOption = options.findIndex(option => option.textContent?.includes("Cap space deep dive"));
    assert.ok(notebookOption >= 0, "notebook option rendered");
    const input = dom.window.document.querySelector("input")!;
    await act(async () => {
      input.focus();
      for (let i = 0; i < notebookOption; i++) input.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      input.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    assert.equal(opened, "nb-1");
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("command palette searches notebooks server-side and keyboard-selects a hit", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=chat", pretendToBeVisual: true });
  installInputPolyfill(dom);
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), MutationObserver: dom.window.MutationObserver, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent, KeyboardEvent: dom.window.KeyboardEvent, MouseEvent: dom.window.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: dom.window.navigator });
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  const { default: DimeCommandPalette } = await import("./components/site/DimeCommandPalette");
  const previous = globalThis.fetch;
  const requested: string[] = [];
  globalThis.fetch = async input => {
    const url = String(input);
    requested.push(url);
    assert.match(url, /api\/objects\?kind=notebook&search=cap/);
    return Response.json({ objects: [{ object_id: "nb-server-1", kind: "notebook", title: "Cap ledger audit", created_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-03T00:00:00Z", archived: false }] });
  };
  const root = createRoot(dom.window.document.getElementById("root")!);
  let opened: string | null = null;
  try {
    await act(async () => root.render(<DimeCommandPalette open entries={[]} onClose={() => {}} notebooks={[]} onOpenNotebook={id => { opened = id; }} />));
    const input = dom.window.document.querySelector("input")!;
    const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      input.focus();
      setValue.call(input, "cap");
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      input.dispatchEvent(new dom.window.KeyboardEvent("keyup", { key: "p", bubbles: true }));
    });
    await act(async () => new Promise(resolve => setTimeout(resolve, 220)));
    assert.ok(requested.length >= 1, "server search fired");
    assert.match(dom.window.document.body.textContent!, /Cap ledger audit/);
    assert.match(dom.window.document.body.textContent!, /Notebooks/);
    await act(async () => input.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key: "Enter", bubbles: true })));
    assert.equal(opened, "nb-server-1");
  } finally {
    await act(async () => root.unmount());
    globalThis.fetch = previous;
    dom.window.close();
  }
});

test("command palette preserves Home, End, Escape and the empty state through the primitive", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=chat", pretendToBeVisual: true });
  installInputPolyfill(dom);
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), MutationObserver: dom.window.MutationObserver, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent, KeyboardEvent: dom.window.KeyboardEvent, MouseEvent: dom.window.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: dom.window.navigator });
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  const { default: DimeCommandPalette } = await import("./components/site/DimeCommandPalette");
  const root = createRoot(dom.window.document.getElementById("root")!);
  let closed = false;
  try {
    await act(async () => root.render(<DimeCommandPalette open entries={[
      { id: "one", label: "Cap", kind: "view", group: "Views", run: () => {} },
      { id: "two", label: "Cap Sheet", kind: "view", group: "Views", run: () => {} },
      { id: "three", label: "Roster math", kind: "view", group: "Views", run: () => {} },
    ]} onClose={() => { closed = true; }} />));
    const input = dom.window.document.querySelector("input")!;
    const options = () => [...dom.window.document.querySelectorAll("[role=option]")];
    const activeIndex = () => options().findIndex(option => option.id === input.getAttribute("aria-activedescendant"));
    const keydown = async (key: string) => {
      await act(async () => input.dispatchEvent(new dom.window.KeyboardEvent("keydown", { key, bubbles: true })));
    };
    input.focus();
    await keydown("End");
    assert.equal(activeIndex(), 2);
    await keydown("Home");
    assert.equal(activeIndex(), 0);
    const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      setValue.call(input, "zzzz");
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      input.dispatchEvent(new dom.window.KeyboardEvent("keyup", { key: "z", bubbles: true }));
    });
    await act(async () => new Promise(resolve => setTimeout(resolve, 30)));
    assert.match(dom.window.document.body.textContent!, /No matches/);
    assert.equal(dom.window.document.querySelectorAll("[role=listbox] [role=status]").length, 0, "status text stays outside selectable results");
    assert.doesNotMatch(dom.window.document.body.textContent!, /Try a player/);
    await keydown("Escape");
    assert.equal(closed, true);
  } finally {
    await act(async () => root.unmount());
    dom.window.close();
  }
});
