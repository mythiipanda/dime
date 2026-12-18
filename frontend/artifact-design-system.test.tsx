import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { JSDOM } from "jsdom";
import ArtifactCompare from "./components/dime/ArtifactCompare";
import ArtifactMemo from "./components/dime/ArtifactMemo";
import ArtifactCapSummary from "./components/dime/ArtifactCapSummary";
import ArtifactTradeVerdict from "./components/dime/ArtifactTradeVerdict";
import ArtifactPlayerCard from "./components/dime/ArtifactPlayerCard";
import { renderPercentileBar } from "./components/dime/ArtifactChart";
import { artifactChartExportSurface } from "./components/dime/ArtifactChartExport";
import { scatterPointFill } from "./components/dime/ArtifactScatter";

test("comparison data bars, tracks, and legend swatches render square", () => {
  const html = renderToStaticMarkup(<ArtifactCompare aName="Alpha" bName="Beta" rows={[{ label: "Plus-minus", a: -4, b: 8, fmt: value => String(value) }]} />);
  assert.match(html, /border-radius:0/, "bar fills override the legacy test-hook radius");
  assert.doesNotMatch(html, /rounded-md bg-field/, "tracks stay square");
  assert.equal((html.match(/rounded-sm/g) ?? []).length, 2, "only the two compatibility-selected bar fills retain the legacy hook; legends do not");
  assert.ok(html.includes("-4</span>") && html.includes(">0</span>") && html.includes("8</span>"), "the signed scale declares endpoints and zero");
});

test("cap and trade artifacts use flat evidence groups rather than nested inset wells", () => {
  const cap = renderToStaticMarkup(<ArtifactCapSummary artifact={{ kind: "cap_summary", title: "Cap", sourceRef: "fixture", team: "PHX", payrollBefore: 100, payrollAfter: 120, capRoom: -10, taxRoom: -20, roomApron1: -30, roomApron2: -40 }} />);
  const trade = renderToStaticMarkup(<ArtifactTradeVerdict artifact={{ kind: "trade_verdict", title: "Trade", sourceRef: "fixture", legal: false, decisiveMargin: { team: "PHX", incoming: 120, allowedIncoming: 100, margin: -20, rule: "salary matching" }, capLines: { cap: 1, tax: 2, apron1: 3, apron2: 4 }, teams: [{ team: "PHX", playersOut: [], playersIn: [] }] }} />);
  for (const html of [cap, trade]) assert.equal(html.includes("bg-inset"), false, html.slice(0, 300));
  assert.match(cap, /grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4/);
  assert.match(trade, /grid grid-cols-2 gap-x-4 gap-y-3/);
});

test("memo downloads use shared small controls with control-sized labels", () => {
  const html = renderToStaticMarkup(<ArtifactMemo artifact={{ kind: "memo", title: "Memo", text: "Evidence", sections: [{ heading: "Offense", body: "Evidence" }] }} />);
  assert.equal((html.match(/ds-button-sm/g) ?? []).length, 2);
  assert.ok(html.includes(">Markdown</span>"), "Markdown uses sentence-case control copy");
  assert.ok(html.includes(">PDF</span>"), "PDF remains uppercase");
  assert.doesNotMatch(html, /text-meta underline/, "download affordances are not raw underlined text buttons");
});

test("percentile bars and tracks have no data-radius", () => {
  const element = renderPercentileBar({
    x: 100,
    y: 10,
    width: 200,
    height: 30,
    payload: { label: "Scoring", series0: 50, series0Raw: 50, series0Exact: "20 pts" },
    background: { x: 100, y: 10, width: 400, height: 30 },
  } as never, [], "series0");
  const html = renderToStaticMarkup(element);
  assert.equal(html.includes(" rx="), false, html.slice(0, 300));
});

test("scatter tone encoding honors explicit accent, ink, and muted roles", () => {
  assert.equal(scatterPointFill("accent", false), "var(--accent-ink)");
  assert.equal(scatterPointFill("ink", false), "var(--ink)");
  assert.equal(scatterPointFill("muted", true), "var(--ink)");
  assert.equal(scatterPointFill("muted", false), "var(--ink-3)");
});

test("artifact actions use shared button primitives rather than local raw buttons", () => {
  const dir = new URL("./components/dime/", import.meta.url);
  for (const file of readdirSync(dir).filter(name => /^Artifact.*\.tsx$/.test(name))) {
    const source = readFileSync(new URL(file, dir), "utf8");
    assert.doesNotMatch(source, /<button[\s>]/, file);
  }
});

test("chart PNG export selects the plot surface rather than a legend swatch", () => {
  const dom = new JSDOM(`<figure><svg width="12" height="10"></svg><svg class="recharts-surface" width="300" height="200"></svg></figure>`);
  const figure = dom.window.document.querySelector("figure");
  const surface = artifactChartExportSurface(figure as HTMLElement);
  assert.equal(surface?.classList.contains("recharts-surface"), true);
  dom.window.close();
});

test("chart and scatter text and tooltips use design-system type and radius tokens", () => {
  for (const file of ["./components/dime/ArtifactChart.tsx", "./components/dime/ArtifactScatter.tsx", "./components/dime/ArtifactTimeline.tsx", "./components/dime/ArtifactShotChart.tsx"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.match(source, /chartFontSize\s*=\s*"var\(--type-meta\)"/, file);
    assert.doesNotMatch(source, /fontSize[:=]\{?(11|12)\}?/, file);
  }
  for (const file of ["./components/dime/ArtifactChart.tsx", "./components/dime/ArtifactScatter.tsx"]) {
    const source = readFileSync(new URL(file, import.meta.url), "utf8");
    assert.match(source, /borderRadius:\s*"var\(--radius-card\)"/, file);
    assert.match(source, /boxShadow:\s*"var\(--shadow-overlay\)"/, file);
  }
});

test("card metric values use tabular UI data type rather than display type", () => {
  const html = renderToStaticMarkup(<ArtifactPlayerCard artifact={{ kind: "player_card", title: "Card", sourceRef: "fixture", sourceRow: 0, nameColumn: "player", playerName: "Fixture Player", metrics: [{ column: "pts", label: "Points", value: 24.6, unit: "points" }] }} />);
  const value = html.match(/<dd class="([^"]*tabular-nums[^"]*)">24\.6<\/dd>/);
  assert.ok(value, html);
  assert.equal(value[1].includes("font-head"), false);
});

test("card sections continue the artifact heading hierarchy", () => {
  const html = renderToStaticMarkup(<ArtifactPlayerCard artifact={{ kind: "player_card", title: "Card", sourceRef: "fixture", sourceRow: 0, nameColumn: "player", playerName: "Fixture Player", metrics: [], sections: [{ label: "Shooting", sourceRef: "fixture", sourceRow: 0, metrics: [{ column: "pts", label: "Points", value: 24.6, unit: "points" }] }] }} />);
  assert.ok(html.includes("<h4"), "the player name is a subsection of the artifact shell title");
  assert.ok(html.includes("<h5"), "evidence sections nest beneath the player heading");
});
