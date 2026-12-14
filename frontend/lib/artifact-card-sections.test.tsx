import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CardSection } from "../components/dime/ArtifactCardSections";
import type { PlayerCardSectionPayload } from "./dime-stream";

const metrics = [
  { column: "floorprint", label: "Floorprint", value: 4.23, unit: "points_per_100_vs_average" },
  { column: "floorprint_offense", label: "Offense", value: null, unit: "points_per_100_vs_average" },
  { column: "floorprint_defense", label: "Defense", value: 0, unit: "points_per_100_vs_average" },
];

function section(fields?: { column: string; label: string; value: string | null }[]) {
  return { label: "Floorprint impact", sourceRef: "fixture", sourceRow: 0, metrics, fields, provenance: { origin: "warehouse", capability: "Fixture", season: "Illustrative season", liveSources: [] } } as PlayerCardSectionPayload;
}

const cases: [string, { column: string; label: string; value: string | null }[] | undefined][] = [["metrics-only", undefined], ["mixed", [{ column: "lineup_component_source", label: "Lineup input", value: "possession_rapm" }]]];
for (const [name, fields] of cases) {
  test(`missing and zero values never split the shared unit group — ${name} layout`, () => {
    const html = renderToStaticMarkup(<CardSection section={section(fields)} />);
    assert.equal(html.split("Points per 100 possessions vs. average").length - 1, 1, "exactly one hoisted unit heading");
    assert.doesNotMatch(html, /points_per_100_vs_average/, "the raw unit id never renders");
    assert.match(html, />\+4\.2</, "the present metric keeps its signed value");
    assert.match(html, /aria-label="Not available"/, "the null metric renders the missing marker");
    assert.match(html, />0\.0</, "the zero metric renders 0.0 inside the group");
  });
}

test("standalone units humanize under single metrics", () => {
  const html = renderToStaticMarkup(<CardSection section={{ label: "Four factors", sourceRef: "fixture", sourceRow: 0, metrics: [{ column: "ts", label: "True shooting", value: 0.612, unit: "ratio" }], provenance: { origin: "warehouse", capability: "Fixture", season: "Illustrative season", liveSources: [] } } as PlayerCardSectionPayload} />);
  assert.match(html, />Ratio</, "the standalone unit renders humanized");
  assert.doesNotMatch(html, />ratio</, "the raw lowercase id does not render");
});

test("machine-id field values humanize while prose is untouched", () => {
  const html = renderToStaticMarkup(<CardSection section={section([
    { column: "lineup_component_source", label: "Lineup input", value: "possession_rapm" },
    { column: "apron", label: "Apron status", value: "below first apron" },
  ])} />);
  assert.match(html, />Possession RAPM</);
  assert.match(html, />below first apron</);
  assert.doesNotMatch(html, /possession_rapm/);
});

test("fraction values render as percents including zero", () => {
  const html = renderToStaticMarkup(<CardSection section={{ label: "Reliability", sourceRef: "fixture", sourceRow: 0, metrics: [
    { column: "lineup_reliability", label: "Lineup reliability", value: 0.62, unit: "fraction_0_1" },
    { column: "zero_reliability", label: "Zero reliability", value: 0, unit: "fraction_0_1" },
  ], provenance: { origin: "warehouse", capability: "Fixture", season: "Illustrative season", liveSources: [] } } as PlayerCardSectionPayload} />);
  assert.match(html, />62%</);
  assert.match(html, />0%</);
  assert.doesNotMatch(html, /fraction_0_1/);
});
