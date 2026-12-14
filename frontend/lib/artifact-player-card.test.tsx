import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ArtifactPlayerCard from "../components/dime/ArtifactPlayerCard";
import type { PlayerCardArtifactPayload, PlayerCardSectionPayload } from "./dime-stream";

function section(label: string, origin: "warehouse" | "undeclared", capability: string): PlayerCardSectionPayload {
  return { label, sourceRef: "fixture", sourceRow: 0, metrics: [{ column: "floorprint", label: "Floorprint", value: 4.23, unit: "points_per_100_vs_average" }], provenance: { origin, capability, season: "Illustrative season", liveSources: [] } } as PlayerCardSectionPayload;
}

function card(sections: PlayerCardSectionPayload[], provenance: PlayerCardArtifactPayload["provenance"]): PlayerCardArtifactPayload {
  return { kind: "player_card", title: "Fixture card", playerName: "Alex Example", team: "Fixture City", sourceRef: "fixture", sourceRow: 0, nameColumn: "player", teamColumn: "team", provenance, metrics: [{ column: "points", label: "Scoring", value: 24.6, unit: "points/game" }], sections } as PlayerCardArtifactPayload;
}

test("the season shows once — in the header, never in citations or the caveat", () => {
  const html = renderToStaticMarkup(<ArtifactPlayerCard artifact={card([section("Floorprint impact", "warehouse", "Design fixture · no live query")], { origin: "undeclared", capability: "Design fixture", season: "Illustrative season", liveSources: [] })} />);
  assert.equal(html.split("Illustrative season").length - 1, 1, "season renders exactly once");
  assert.match(html, /Values come directly from the cited source rows\. Dime has not independently verified them\./, "the verification caveat survives");
  assert.doesNotMatch(html, /Design fixture\. Values come directly/, "the caveat carries no repeated source copy");
});

test("distinct section origins are labeled, matching origins are not", () => {
  const mixed = renderToStaticMarkup(<ArtifactPlayerCard artifact={card([section("Floorprint impact", "warehouse", "Warehouse fixture")], { origin: "undeclared", capability: "Design fixture", season: "Illustrative season", liveSources: [] })} />);
  assert.ok(mixed.indexOf(">Warehouse<") > mixed.indexOf("Floorprint impact"), "the warehouse-backed section carries its own origin label");
  const shared = renderToStaticMarkup(<ArtifactPlayerCard artifact={card([section("Floorprint impact", "warehouse", "Warehouse fixture")], { origin: "warehouse", capability: "Design fixture", season: "Illustrative season", liveSources: [] })} />);
  assert.ok(shared.indexOf(">Warehouse<") < shared.indexOf("Floorprint impact"), "the only warehouse label is the card-level one");
  assert.equal(shared.split(">Warehouse<").length - 1, 1, "no per-section label when origins match");
});

test("missing provenance renders no origin clutter and keeps the caveat", () => {
  const html = renderToStaticMarkup(<ArtifactPlayerCard artifact={card([], undefined)} />);
  assert.match(html, /Undeclared source/, "the card falls back to the undeclared label");
  assert.match(html, /not independently verified/, "the caveat survives missing provenance");
});

test("shared section citations render once, distinct citations per section", () => {
  const shared = renderToStaticMarkup(<ArtifactPlayerCard artifact={card([section("One", "warehouse", "Same fixture"), section("Two", "warehouse", "Same fixture")], { origin: "warehouse", capability: "Design fixture", season: "Illustrative season", liveSources: [] })} />);
  assert.equal(shared.split("Same fixture").length - 1, 1, "one shared citation line");
  const distinct = renderToStaticMarkup(<ArtifactPlayerCard artifact={card([section("One", "warehouse", "First fixture"), section("Two", "warehouse", "Second fixture")], { origin: "warehouse", capability: "Design fixture", season: "Illustrative season", liveSources: [] })} />);
  assert.match(distinct, /First fixture/);
  assert.match(distinct, /Second fixture/);
});

test("missing parent provenance keeps the warehouse section labeled; two missing origins show one fallback", () => {
  const orphan = renderToStaticMarkup(<ArtifactPlayerCard artifact={card([section("Floorprint impact", "warehouse", "Warehouse fixture")], undefined)} />);
  assert.ok(orphan.indexOf(">Warehouse<") > orphan.indexOf("Floorprint impact"), "the warehouse section stays labeled when the parent has no provenance");
  const bothMissing = renderToStaticMarkup(<ArtifactPlayerCard artifact={card([], undefined)} />);
  assert.equal(bothMissing.split("Undeclared source").length - 1, 1, "only one undeclared fallback renders");
});

test("a section-only citation is not hoisted as shared", () => {
  const stats = { label: "Stats", sourceRef: "fixture", sourceRow: 0, metrics: [{ column: "pts", label: "Points", value: 1, unit: "points/game" }] } as PlayerCardSectionPayload;
  const pace = section("Pace", "warehouse", "Possessions");
  const html = renderToStaticMarkup(<ArtifactPlayerCard artifact={card([stats, pace], { origin: "warehouse", capability: "Design fixture", season: "Illustrative season", liveSources: [] })} />);
  assert.ok(html.indexOf("Possessions") > html.indexOf("Pace"), "the citation renders inside the Pace section, not above Stats");
  const statsEnd = html.indexOf("Pace");
  assert.equal(html.slice(0, statsEnd).includes("Possessions"), false, "no hoisted citation above the sections");
});
