import "./test-dom";
import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { AssistantTurn } from "./components/shell/ChatView";

(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;

async function renderClient(node: React.ReactElement): Promise<string> {
  const host = document.createElement("div");
  document.body.appendChild(host);
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(node);
      for (let index = 0; index < 30; index += 1) await new Promise(resolve => setTimeout(resolve, 5));
    });
    return host.innerHTML;
  } finally {
    await act(async () => root.unmount());
    host.remove();
  }
}

function message(over: Record<string, unknown>) {
  return {
    role: "assistant" as const,
    text: "The Celtics are deep over the cap and cannot use space.",
    thinking: [],
    tools: [],
    artifacts: [],
    suggestions: [],
    carry: null,
    ...over,
  };
}

test("failure notice frames the answer — renders before the answer text, not as a postscript", async () => {
  const html = await renderClient(
    <AssistantTurn
      message={message({ failure: { kind: "timeout", message: "taking longer than the live window" } }) as never}
      prefix="fo-test-"
      thread="t"
      onFollowUp={() => {}}
    />,
  );
  const noticeAt = html.indexOf("The analysis ran past the time limit");
  const answerAt = html.indexOf("The Celtics are deep over the cap");
  assert.ok(noticeAt > -1, "failure notice renders");
  assert.ok(answerAt > -1, "answer text renders");
  assert.ok(noticeAt < answerAt, `notice (${noticeAt}) must precede the answer (${answerAt}) — a failure after a complete-looking answer reads as postscript`);
});

test("timeout with partial content says the answer below is partial", () => {
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({ failure: { kind: "timeout", message: "taking longer than the live window" } }) as never}
      prefix="fo-test2-"
      thread="t"
      onFollowUp={() => {}}
    />,
  );
  assert.match(html, /the answer below is partial/);
});

test("timeout without content offers a single recovery action", () => {
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({ text: "", failure: { kind: "timeout", message: "taking longer than the live window" } }) as never}
      prefix="fo-test3-"
      thread="t"
      onFollowUp={() => {}}
      onRetry={() => {}}
    />,
  );
  assert.match(html, /The analysis ran past the time limit, so no answer came through\./);
  assert.equal(html.includes("The question is still unanswered"), false, "no stacked restatement of the outcome");
  assert.equal((html.match(/Try again/g) ?? []).length, 1, "exactly one primary recovery action");
  assert.equal(html.includes("Try a narrower version"), false, "no static canned pills");
  assert.equal(html.includes("the answer below is partial"), false);
});

test("non-timeout failures keep their catalog copy regardless of content", () => {
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({ failure: { kind: "quota", message: "quota" } }) as never}
      prefix="fo-test4-"
      thread="t"
      onFollowUp={() => {}}
    />,
  );
  assert.match(html, /hit its usage limit/);
  assert.equal(html.includes("the answer below is partial"), false);
});
