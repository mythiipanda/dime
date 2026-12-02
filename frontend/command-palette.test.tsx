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
    assert.match(String(input), /resolve\?q=tatum/);
    return Response.json({ rows: { players: [{ id: 1628369, full_name: "Jayson Tatum", is_active: true }], teams: [] } });
  };
  const root = createRoot(dom.window.document.getElementById("root")!);
  let picked: { kind: string; name: string } | null = null;
  let closed = false;
  try {
    await act(async () => root.render(<DimeCommandPalette open entries={[]} onClose={() => { closed = true; }} onEntity={(kind, hit) => { picked = { kind, name: hit.name }; }} />));
    const input = dom.window.document.querySelector("input")!;
    assert.equal(input.getAttribute("aria-label"), "Search players, teams, views, and actions");
    const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      input.focus();
      setValue.call(input, "tatum");
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
      input.dispatchEvent(new dom.window.KeyboardEvent("keyup", { key: "m", bubbles: true }));
    });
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

test("command palette ranks folded keyword hits with grouped labels", async () => {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost/?tab=chat", pretendToBeVisual: true });
  installInputPolyfill(dom);
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, getComputedStyle: dom.window.getComputedStyle.bind(dom.window), MutationObserver: dom.window.MutationObserver, Event: dom.window.Event, CustomEvent: dom.window.CustomEvent, KeyboardEvent: dom.window.KeyboardEvent, MouseEvent: dom.window.MouseEvent, IS_REACT_ACT_ENVIRONMENT: true });
  Object.defineProperty(globalThis, "navigator", { configurable: true, value: dom.window.navigator });
  dom.window.HTMLElement.prototype.scrollIntoView = () => {};
  const { default: DimeCommandPalette } = await import("./components/site/DimeCommandPalette");
  const root = createRoot(dom.window.document.getElementById("root")!);
  try {
    await act(async () => root.render(<DimeCommandPalette open entries={[
      { id: "theme", label: "Toggle theme", kind: "action", detail: "Switch appearance", keywords: ["dark light mode"], run: () => {} },
      { id: "compare", label: "Compare", kind: "view", group: "Views", run: () => {} },
      { id: "cap", label: "Cap Sheet", kind: "view", group: "Views", keywords: ["salary cap roster"], run: () => {} },
    ]} onClose={() => {}} onEntity={() => {}} />));
    const input = dom.window.document.querySelector("input")!;
    assert.equal(input.getAttribute("aria-autocomplete"), "list");
    const setValue = Object.getOwnPropertyDescriptor(dom.window.HTMLInputElement.prototype, "value")!.set!;
    await act(async () => {
      input.focus();
      setValue.call(input, "dark");
      input.dispatchEvent(new dom.window.Event("input", { bubbles: true }));
    });
    const text = dom.window.document.body.textContent!;
    assert.ok(text.indexOf("Actions") > -1, text);
    assert.ok(text.indexOf("Toggle theme") > -1, text);
    assert.match(text, /Ctrl\+N\/P/);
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
