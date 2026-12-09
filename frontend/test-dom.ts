import { JSDOM } from "jsdom";

export const testDom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost", pretendToBeVisual: true });
const dom = testDom;
Object.assign(globalThis, {
  window: dom.window,
  document: dom.window.document,
  HTMLElement: dom.window.HTMLElement,
  SVGElement: dom.window.SVGElement,
  Element: dom.window.Element,
  Node: dom.window.Node,
  NodeFilter: dom.window.NodeFilter,
  HTMLInputElement: dom.window.HTMLInputElement,
  AbortController: dom.window.AbortController,
  AbortSignal: dom.window.AbortSignal,
  HTMLFieldSetElement: dom.window.HTMLFieldSetElement,
  HTMLButtonElement: dom.window.HTMLButtonElement,
  HTMLSelectElement: dom.window.HTMLSelectElement,
  HTMLTextAreaElement: dom.window.HTMLTextAreaElement,
  HTMLFormElement: dom.window.HTMLFormElement,
  MutationObserver: dom.window.MutationObserver,
  CustomEvent: dom.window.CustomEvent,
  Event: dom.window.Event,
  getComputedStyle: (element: Element) => element.ownerDocument.defaultView!.getComputedStyle(element),
  requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
  cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
});
if (!dom.window.matchMedia) {
  dom.window.matchMedia = (query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }) as MediaQueryList;
  Object.assign(globalThis, { matchMedia: dom.window.matchMedia });
}
if (!(dom.window.Element.prototype as { getAnimations?: unknown }).getAnimations) {
  Object.assign(dom.window.Element.prototype, { getAnimations: () => [] });
}
if (!dom.window.ResizeObserver) {
  const resizeObserver = class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Object.assign(dom.window, { ResizeObserver: resizeObserver });
  Object.assign(globalThis, { ResizeObserver: resizeObserver });
}
