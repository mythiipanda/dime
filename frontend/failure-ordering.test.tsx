import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { AssistantTurn } from "./components/shell/ChatView";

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

test("failure notice frames the answer — renders before the answer text, not as a postscript", () => {
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({ failure: { kind: "timeout", message: "taking longer than the live window" } }) as never}
      prefix="fo-test-"
      thread="t"
      onFollowUp={() => {}}
    />,
  );
  const noticeAt = html.indexOf("This took too long");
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
  assert.match(html, /The answer below is partial/);
});

test("timeout without content keeps the original copy", () => {
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({ text: "", failure: { kind: "timeout", message: "taking longer than the live window" } }) as never}
      prefix="fo-test3-"
      thread="t"
      onFollowUp={() => {}}
    />,
  );
  assert.match(html, /Try a narrower question/);
  assert.equal(html.includes("The answer below is partial"), false);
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
  assert.match(html, /out of quota/);
  assert.equal(html.includes("The answer below is partial"), false);
});
