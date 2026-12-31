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
  assert.match(html, /The analysis ran past the time limit/, "what happened renders as one honest sentence");
  assert.equal((html.match(/Try again/g) ?? []).length, 1, "one retry action, not repeated copy and furniture");
  assert.match(html, /Technical details/, "diagnostics behind a single disclosure");
  const activityAt = html.indexOf("2 data lookups, 1 failed, 47 s");
  assert.ok(activityAt > html.indexOf("Technical details"), "tool telemetry is demoted into technical details");
  const blockAt = html.indexOf("turn-issue");
  const noiseNoteAt = html.indexOf("payload-noise-note");
  assert.equal(noiseNoteAt, -1, "payload noise note is folded into the failure block, not stacked");
  assert.ok(blockAt > -1, "composed block renders");
  assert.equal((html.match(/class="turn-issue\s/g) ?? []).length, 1, "one structured failure block");
});

test("failure consequence mentions hidden output only when noise was suppressed", () => {
  const noisy = renderToStaticMarkup(
    <AssistantTurn
      message={message({ failure: { kind: "timeout", message: "x" }, payloadNoise: true }) as never}
      prefix="fc-n-" thread="t" onFollowUp={() => {}} onRetry={() => {}}
    />,
  );
  assert.match(noisy, /arrived in a format Dime couldn&#x27;t display|arrived in a format Dime couldn't display/);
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
  assert.match(html, /Standings failed, 1 other lookup completed/, "mixed results surface the failure headline in one line");
  assert.equal(html.includes("Made 2 data lookups"), false, "narration copy gone");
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

test("completed turns confine duration and lookup count to the collapsed tool row", () => {
  const successTools = [
    { key: "t1", name: "get_ratings", status: "ok" as const },
    { key: "t3", name: "get_standings", status: "ok" as const },
  ];
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({ tools: successTools, durationMs: 47000 }) as never}
      prefix="fc-h2-" thread="t" onFollowUp={() => {}}
    />,
  );
  assert.equal(html.includes("turn-meta"), false, "no process-telemetry header");
  assert.match(html, /2 lookups, 47s/, "count and compact duration on one line");
  assert.equal(html.includes("tool call"), false);
});

test("a contentless noisy turn becomes a composed recovery state", () => {
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({ text: "", payloadNoise: true, tools, durationMs: 47000 }) as never}
      prefix="fc-empty-" thread="t" onFollowUp={() => {}} onRetry={() => {}}
    />,
  );
  assert.match(html, /The model&#x27;s reply arrived in a format Dime couldn&#x27;t display|The model's reply arrived in a format Dime couldn't display/);
  assert.equal(html.includes("The question is still unanswered"), false, "no stacked say-nothing consequence");
  assert.match(html, /Try again/);
  assert.equal((html.match(/Try again/g) ?? []).length, 1, "exactly one primary recovery action");
  for (const prompt of ["Try a narrower version", "Answer in a short paragraph", "Use a simple table if it helps"]) assert.equal(html.includes(prompt), false, "static canned pill is gone — pills must be contextual to the question");
  assert.match(html, /role="alert"/, "contentless recovery is announced as the turn outcome");
  assert.equal(html.includes("payload-noise-note"), false);
  assert.equal(html.includes("Not verified"), false, "empty turns do not stack a meaningless verification postscript");
});

test("a silently empty turn still becomes a recovery state", () => {
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({ text: "" }) as never}
      prefix="fc-blank-" thread="t" onFollowUp={() => {}} onRetry={() => {}}
    />,
  );
  assert.match(html, /Dime finished without producing readable prose or a visual/);
  assert.equal(html.includes("Try a narrower version"), false);
});

test("a stopped empty turn is a quiet note with a secondary retry, not a warning", () => {
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({ text: "", stopped: true }) as never}
      prefix="fc-stop-" thread="t" onFollowUp={() => {}} onRetry={() => {}}
    />,
  );
  assert.match(html, /Response stopped/);
  assert.equal(html.includes("The run stopped before readable prose or a visual completed"), false, "old amber copy retired");
  assert.equal(html.includes('data-tone="warning"'), false, "no warning frame for an intentional stop");
  assert.equal(html.includes('role="alert"'), false, "a stop is not an alert");
  assert.match(html, /Try again/, "a retry is offered");
  assert.equal((html.match(/Try again/g) ?? []).length, 1, "exactly one retry control");
});

test("a stopped partial turn keeps the answer visible with the quiet note", () => {
  const partial = "Gilgeous-Alexander averaged 32.7 points per game";
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({ text: partial, stopped: true }) as never}
      prefix="fc-stop-partial-" thread="t" onFollowUp={() => {}} onRetry={() => {}}
    />,
  );
  assert.match(html, /Response stopped\./);
  assert.equal(html.includes("partial answer stays visible"), false, "no positional claim — output may render below the note");
  assert.ok(html.includes("Gilgeous-Alexander averaged 32.7"), "the partial answer content still renders");
  assert.equal(html.includes('data-tone="warning"'), false, "no warning frame");
});

test("a missing source explains how to recover without suggesting a partial answer exists", () => {
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({ text: "", failure: { kind: "no_evidence", message: "No data retrieved" } }) as never}
      prefix="no-evidence-" thread="t" onFollowUp={() => {}} onRetry={() => {}}
    />,
  );
  assert.match(html, /role="alert"/);
  assert.match(html, /verify this answer against a source/);
  assert.match(html, /Choose a source or retry/);
  assert.match(html, /Try again/);
  assert.doesNotMatch(html, /visual couldn|partial answer|answer below/i);
});

test("a genuine failure still renders an actionable alert distinct from a stop", () => {
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({ text: "", failure: { kind: "execution_failure", message: "warehouse timeout" } }) as never}
      prefix="fc-fail-distinct-" thread="t" onFollowUp={() => {}} onRetry={() => {}}
    />,
  );
  assert.match(html, /role="alert"/, "failure stays an alert");
  assert.match(html, /data-tone="error"/, "failure keeps the error tone");
  assert.equal(html.includes("Response stopped"), false, "failure never borrows the stopped copy");
});

test("a failed turn offers edit-the-question as the quiet contextual recovery", () => {
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({ text: "", failure: { kind: "provider_error", message: "x" } }) as never}
      prefix="fc-edit-" thread="t" onFollowUp={() => {}} onRetry={() => {}} onEditQuestion={() => {}}
    />,
  );
  assert.match(html, /Edit the question/);
  assert.match(html, /Try again/);
  assert.equal((html.match(/Try again/g) ?? []).length, 1, "still exactly one primary recovery action");
  const without = renderToStaticMarkup(
    <AssistantTurn
      message={message({ text: "", failure: { kind: "provider_error", message: "x" } }) as never}
      prefix="fc-noedit-" thread="t" onFollowUp={() => {}} onRetry={() => {}}
    />,
  );
  assert.equal(without.includes("Edit the question"), false, "edit recovery only renders when a question can actually be edited");
});

test("partial noise and omissions compose one warning block", () => {
  const html = renderToStaticMarkup(
    <AssistantTurn
      message={message({
        payloadNoise: true,
        carry: { submission: { blocks: [], omitted: ["compare chart could not render"], followups: [] }, verification: "unknown", sources: [], gaps: [], gapsReadable: true, verifiedClaims: null },
      }) as never}
      prefix="fc-partial-" thread="t" onFollowUp={() => {}} onRetry={() => {}}
    />,
  );
  assert.equal((html.match(/class="turn-issue\s/g) ?? []).length, 1, "one structured issue block");
  assert.match(html, /The comparison chart couldn&#x27;t be rendered and part of the answer arrived|The comparison chart couldn't be rendered and part of the answer arrived/);
  assert.match(html, /Technical details/);
  assert.equal(html.includes("payload-noise-note"), false);
  assert.equal(html.includes("Partial answer."), false);
});

test("unverified comparisons explain arithmetic directly from a two-row table", () => {
  const render = (text: string, rows: (number | null)[][]) => renderToStaticMarkup(
    <AssistantTurn
      message={message({
        text,
        artifacts: [{ kind: "table", title: "Season comparison", columns: [{ key: "ast", label: "APG", numeric: true }], rows }],
        carry: {
          submission: { blocks: [], omitted: ["comparison unavailable", "audit disclosure (repair budget exhausted): 2 figure(s) without matching tool evidence"] },
          verification: "unknown", sources: [], gaps: [], gapsReadable: true, verifiedClaims: null,
        },
      }) as never}
      prefix="unverified-" thread="t" onFollowUp={() => {}}
    />,
  );
  const wrong = render("The gap is substantial (≈7.8 APG).", [[10.7], [3.9]]);
  assert.match(wrong, /verify 2 figures against the source data/);
  assert.match(wrong, /6.8 APG \(10.7 − 3.9\)/);
  assert.equal(wrong.includes("same figures are given"), false);
  assert.equal(render("A difference of 1.2 APG.", [[2.5], [3.7]]).includes("table gives"), false);
  assert.equal(render("The gap was 5.1 APG.", [[null], [1.5]]).includes("table gives"), false);
  assert.equal(render("The gap was 5.1 APG.", [[1], [2], [3]]).includes("table gives"), false);
  assert.equal(render("The gap was 5.1 RPG.", [[1.4], [2.7]]).includes("table gives"), false);
});
