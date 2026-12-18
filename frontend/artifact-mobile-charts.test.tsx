import test from "node:test";
import assert from "node:assert/strict";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ArtifactChart, { ellipsizedWrappedLabel, formatArtifactAxisTick, lineDotsVisible, seriesLineDash } from "./components/dime/ArtifactChart";
import ArtifactScatter, { fittedLabelText } from "./components/dime/ArtifactScatter";
import ArtifactShotChart, { planZoneLabels } from "./components/dime/ArtifactShotChart";

test("artifact axis values compact magnitudes without disturbing ordinary values", () => {
  assert.equal(formatArtifactAxisTick(0), "0");
  assert.equal(formatArtifactAxisTick(9999), "9,999");
  assert.equal(formatArtifactAxisTick(500000), "500K");
  assert.equal(formatArtifactAxisTick(13500000), "13.5M");
  assert.equal(formatArtifactAxisTick(-987654321), "-987.7M");
});

test("mobile bar category labels wrap to two lines and disclose truncation", () => {
  const lines = ellipsizedWrappedLabel("Dikembe Mutombo Mpolondo Mukamba Jean-Jacques Wamutombo", 16, 2);
  assert.equal(lines.length, 2);
  assert.ok(lines.every(line => line.length <= 16));
  assert.ok(lines[1].endsWith("…"));
});

test("multi-series line charts cycle enough dash patterns to distinguish dense fixtures", () => {
  assert.notEqual(seriesLineDash(1), seriesLineDash(7));
  assert.equal(seriesLineDash(1), seriesLineDash(5));
  assert.notEqual(seriesLineDash(0), seriesLineDash(1));
});

test("dense line charts suppress point markers unless values are explicitly labelled", () => {
  assert.equal(lineDotsVisible(30, false), false);
  assert.equal(lineDotsVisible(30, undefined), false);
  assert.equal(lineDotsVisible(12, undefined), true);
  assert.equal(lineDotsVisible(30, true), true);
});

test("long scatter labels fit the plot instead of disappearing", () => {
  const fitted = fittedLabelText("Dikembe Mutombo Mpolondo Mukamba Jean-Jacques Wamutombo", 180);
  assert.ok(fitted.length < "Dikembe Mutombo Mpolondo Mukamba Jean-Jacques Wamutombo".length);
  assert.ok(fitted.endsWith("…"));
});

test("shot-zone delta labels yield to overlapping zones and court edges", () => {
  const zones = [
    { x: 0, y: 0, att: 100, pct: 50, delta: 2, cx: 250, cy: 60, family: "rim", side: "C", r: 24 },
    { x: 0, y: 4, att: 90, pct: 48, delta: -2, cx: 250, cy: 95, family: "paint", side: "C", r: 24 },
    { x: 0, y: 16, att: 80, pct: 46, delta: 3, cx: 250, cy: 220, family: "midrange", side: "C", r: 24 },
    { x: -22, y: 24, att: 80, pct: 39, delta: 40, cx: 18, cy: 300, family: "threes", side: "L", r: 18 },
  ] as const;
  const plans = planZoneLabels([...zones]);
  assert.equal(plans.get(0)?.delta, undefined);
  assert.ok(plans.get(2)?.delta, "an isolated zone keeps its delta label");
  assert.equal(plans.get(3)?.delta, undefined, "edge labels do not clip outside the court");
});

test("empty artifact data renders explicit empty states", () => {
  const chart = renderToStaticMarkup(<ArtifactChart title="Empty chart" xLabels={["One"]} series={[{ name: "Empty", values: [null] }]} />);
  assert.ok(chart.includes("No numeric observations are available to plot"));
  const scatter = renderToStaticMarkup(<ArtifactScatter title="Empty scatter" xLabel="Usage" yLabel="Efficiency" points={[]} />);
  assert.ok(scatter.includes("No plotted points are available"));
  const shot = renderToStaticMarkup(<ArtifactShotChart zones={[]} />);
  assert.ok(shot.includes("No shot zones are available"));
});
