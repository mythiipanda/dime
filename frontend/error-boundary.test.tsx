import "./test-dom";
import assert from "node:assert/strict";
import test from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { JSDOM } from "jsdom";
import { ViewErrorBoundary } from "./components/shell/ViewErrorBoundary";
import { digestOf } from "./components/shell/ErrorSurface";

function setup() {
  const dom = new JSDOM("<div id='root'></div>", { url: "http://localhost" });
  Object.assign(globalThis, { window: dom.window, document: dom.window.document, HTMLElement: dom.window.HTMLElement, Element: dom.window.Element, Node: dom.window.Node, IS_REACT_ACT_ENVIRONMENT: true });
  const host = dom.window.document.getElementById("root")!;
  return { dom, host, root: createRoot(host) };
}

let healthy = false;

function Bomb() {
  if (!healthy) throw new Error("render exploded");
  return <div>healthy view</div>;
}

test("view boundary catches a render crash and recovers on retry", async () => {
  const { dom, host, root } = setup();
  const originalError = console.error;
  console.error = () => {};
  healthy = false;
  try {
    await act(async () => root.render(
      <ViewErrorBoundary resetKey="chat:t1" onHome={() => {}}>
        <Bomb />
      </ViewErrorBoundary>,
    ));
    assert.match(host.textContent ?? "", /This view ran into an error/);
    assert.match(host.textContent ?? "", /rest of the workbench is still running/);
    assert.ok(host.querySelector("[role=alert]"));
    healthy = true;
    const retry = Array.from(host.querySelectorAll("button")).find(button => button.textContent === "Try again")!;
    await act(async () => retry.click());
    assert.match(host.textContent ?? "", /healthy view/);
  } finally {
    console.error = originalError;
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("view boundary resets when navigation changes the reset key", async () => {
  const { dom, host, root } = setup();
  const originalError = console.error;
  console.error = () => {};
  healthy = false;
  try {
    await act(async () => root.render(
      <ViewErrorBoundary resetKey="trades:t1" onHome={() => {}}>
        <Bomb />
      </ViewErrorBoundary>,
    ));
    assert.match(host.textContent ?? "", /This view ran into an error/);
    await act(async () => root.render(
      <ViewErrorBoundary resetKey="compare:t1" onHome={() => {}}>
        <div>navigated view</div>
      </ViewErrorBoundary>,
    ));
    assert.match(host.textContent ?? "", /navigated view/);
  } finally {
    console.error = originalError;
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("view boundary home action fires its recovery callback", async () => {
  const { dom, host, root } = setup();
  const originalError = console.error;
  console.error = () => {};
  healthy = false;
  let homeCalls = 0;
  try {
    await act(async () => root.render(
      <ViewErrorBoundary resetKey="chat:t1" onHome={() => { homeCalls += 1; }}>
        <Bomb />
      </ViewErrorBoundary>,
    ));
    const home = Array.from(host.querySelectorAll("button")).find(button => button.textContent === "Back to chat")!;
    await act(async () => home.click());
    assert.equal(homeCalls, 1);
  } finally {
    console.error = originalError;
    await act(async () => root.unmount());
    dom.window.close();
  }
});

test("digest extraction only surfaces real digests", () => {
  const serverError = new Error("redacted") as Error & { digest?: string };
  serverError.digest = "abc123";
  assert.equal(digestOf(serverError), "abc123");
  assert.equal(digestOf(new Error("client failure")), null);
  assert.equal(digestOf("string failure"), null);
  assert.equal(digestOf(undefined), null);
});
