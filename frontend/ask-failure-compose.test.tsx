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

const tools = [
  { key: "t1", name: "get_ratings", status: "ok" as const },
  { key: "t2", name: "get_standings", status: "fail" as const },
];

test("a failed turn composes one failure block instead of stacked notes", () => {
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({
        failure: { kind: "timeout", message: "taking longer than the live window" },
        payloadNoise: true,
        tools,
        durationMs: 47000,
        carry: { submission: { blocks: [], omitted: ["compare chart could not render"], followups: [] }, verification: "unknown", sources: [], gaps: [], gapsReadable: true, verifiedClaims: null },
      }) as never}
      prefix="fc-test-"
      thread="t"
      onFollowUp={() => {}}
      onRetry={() => {}}
    />,
  );
  assert.match(html, /This took too long/, "severity title renders once");
  assert.ok((html.match(/Try again/g) ?? []).length >= 1, "retry action present inline");
  assert.match(html, /2 data lookups · 1 failed · 47 s/, "telemetry demoted to one quiet meta line");
  assert.match(html, />Details</, "diagnostics behind a single disclosure");
  assert.equal(html.includes("Technical details"), false, "no separate technical-details disclosure outside the block");
  const blockAt = html.indexOf("turn-failure");
  const noiseNoteAt = html.indexOf("payload-noise-note");
  assert.equal(noiseNoteAt, -1, "payload noise note is folded into the failure block, not stacked");
  assert.ok(blockAt > -1, "composed block renders");
});

test("failure consequence mentions hidden output only when noise was suppressed", () => {
  const noisy = renderToStaticMarkup(
    <AssistantTurn
      message={message({ failure: { kind: "timeout", message: "x" }, payloadNoise: true }) as never}
      prefix="fc-n-" thread="t" onFollowUp={() => {}} onRetry={() => {}}
    />,
  );
  assert.match(noisy, /arrived in a format that couldn&#x27;t be displayed|arrived in a format that couldn't be displayed/);
  const clean = renderToStaticMarkup(
    <AssistantTurn
      message={message({ failure: { kind: "timeout", message: "x" } }) as never}
      prefix="fc-c-" thread="t" onFollowUp={() => {}} onRetry={() => {}}
    />,
  );
  assert.equal(clean.includes("couldn't be displayed"), false);
});

test("omission copy claims figures in the answer only when figures are actually present", () => {
  const withFigures = renderToStaticMarkup(
    <AssistantTurn
      message={message({
        text: "Tatum scored 27.1 points per game.",
        carry: { submission: { blocks: [], omitted: ["compare chart failed"], followups: [] }, verification: "unknown", sources: [], gaps: [], gapsReadable: true, verifiedClaims: null },
      }) as never}
      prefix="fc-f1-" thread="t" onFollowUp={() => {}}
    />,
  );
  assert.match(withFigures, /[Tt]he same figures are given in the answer/);
  const noFigures = renderToStaticMarkup(
    <AssistantTurn
      message={message({
        text: "The comparison could not be completed.",
        carry: { submission: { blocks: [], omitted: ["compare chart failed"], followups: [] }, verification: "unknown", sources: [], gaps: [], gapsReadable: true, verifiedClaims: null },
      }) as never}
      prefix="fc-f2-" thread="t" onFollowUp={() => {}}
    />,
  );
  assert.equal(noFigures.includes("figures are given in the answer"), false, "no false fallback claim");
  assert.match(noFigures, /didn(?:&#x27;|')t make it into the answer/, "honest consequence stated");
});

test("tool activity counts lookups, not sources", () => {
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({ tools }) as never}
      prefix="fc-t-" thread="t" onFollowUp={() => {}}
    />,
  );
  assert.match(html, /Made 2 data lookups, 1 failed/);
  assert.equal(html.includes("sources, 1 with errors"), false);
});

test("failed turn header telemetry is not duplicated outside the failure block", () => {
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({ failure: { kind: "quota", message: "quota" }, tools, durationMs: 47000 }) as never}
      prefix="fc-h-" thread="t" onFollowUp={() => {}}
    />,
  );
  assert.equal(html.includes("turn-meta"), false, "no separate turn-meta header stacked on a failure");
});

test("non-failure turns keep the turn meta header", () => {
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({ tools, durationMs: 47000 }) as never}
      prefix="fc-h2-" thread="t" onFollowUp={() => {}}
    />,
  );
  assert.match(html, /turn-meta/);
});
