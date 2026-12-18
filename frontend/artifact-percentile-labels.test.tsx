import test from "node:test";
import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { renderPercentileBar } from "./components/dime/ArtifactChart";

function renderBar(props: { raw: number | null; exact?: string | null; width: number }) {
  const element = renderPercentileBar({
    x: 100,
    y: 10,
    width: props.width,
    height: 30,
    payload: { label: "Scoring", series0: props.raw ?? 0, series0Raw: props.raw, series0Exact: props.exact ?? null },
    background: { x: 100, y: 10, width: 400, height: 30 },
  } as never, [], "series0");
  return renderToStaticMarkup(element);
}

function textFor(html: string, content: string): { y: number; anchor: string | null } {
  const match = html.match(new RegExp(`<text[^>]*>${content}</text>`));
  assert.ok(match, `label ${content} rendered in ${html.slice(0, 400)}`);
  const y = /y="([\d.-]+)"/.exec(match[0]);
  const anchor = /text-anchor="(\w+)"/.exec(match[0]);
  return { y: Number(y?.[1]), anchor: anchor?.[1] ?? null };
}

test("a percentile label that does not fit past the bar end rises above the track instead of striking through it", () => {
  const html = renderBar({ raw: 95, exact: "24.6 pts", width: 380 });
  const centerY = 10 + 30 / 2;
  const label = textFor(html, "24.6 pts");
  assert.equal(label.anchor, "end");
  assert.ok(label.y < centerY - 4, `tucked label y ${label.y} sits clear above the track center ${centerY}`);
});

test("a percentile label with room past the bar end stays centered on the track", () => {
  const html = renderBar({ raw: 20, exact: "7.2 ast", width: 80 });
  const centerY = 10 + 30 / 2;
  const label = textFor(html, "7.2 ast");
  assert.equal(label.anchor, "start");
  assert.equal(label.y, centerY);
});

test("a percentile bar without an explicit value label falls back to the formatted percentile instead of reading Missing", () => {
  const html = renderBar({ raw: 64, width: 256 });
  assert.ok(html.includes(">64</text>"), "present value renders its percentile number");
  assert.ok(!html.includes(">Missing</text>"), "present value never reads Missing");
});

test("a genuinely missing percentile row reads Missing", () => {
  const html = renderBar({ raw: null, width: 0 });
  assert.ok(html.includes(">Missing</text>"));
});
