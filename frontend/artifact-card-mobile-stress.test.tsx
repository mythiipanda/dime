import test from "node:test";
import assert from "node:assert/strict";
import React from "react";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import ArtifactPlayerCard from "./components/dime/ArtifactPlayerCard";
import ArtifactTeamCard from "./components/dime/ArtifactTeamCard";
import type { PlayerCardArtifactPayload, TeamCardArtifactPayload } from "./lib/dime-stream";

function playerCard(metrics: PlayerCardArtifactPayload["metrics"]): PlayerCardArtifactPayload {
  return { kind: "player_card", title: "Fixture card", playerName: "Dikembe Mutombo Mpolondo Mukamba Jean-Jacques Wamutombo", team: "Fixture City", sourceRef: "fixture", sourceRow: 0, nameColumn: "player", metrics };
}

function teamCard(metrics: TeamCardArtifactPayload["metrics"]): TeamCardArtifactPayload {
  return { kind: "team_card", title: "Fixture card", teamName: "Valančiūnas Fixture-O'Neill Long-Name Athletics", sourceRef: "fixture", sourceRow: 0, nameColumn: "team", metrics };
}

test("long player and team identities use content width so source metadata wraps instead of squeezing them", () => {
  const player = renderToStaticMarkup(<ArtifactPlayerCard artifact={playerCard([{ column: "points", label: "Scoring", value: 0, unit: "points/game" }])} />);
  const team = renderToStaticMarkup(<ArtifactTeamCard artifact={teamCard([{ column: "wins", label: "Wins", value: 1, unit: "games" }])} />);
  assert.match(player, /min-w-0 flex-auto/);
  assert.match(team, /min-w-0 flex-auto/);
});

test("machine-declared headline units render humanized instead of leaking snake_case", () => {
  const html = renderToStaticMarkup(<ArtifactPlayerCard artifact={playerCard([{ column: "floorprint", label: "Floorprint", value: 4.23, unit: "points_per_100_vs_average" }])} />);
  assert.match(html, /Points per 100 possessions vs\. average/);
  assert.doesNotMatch(html, /points_per_100_vs_average/);
});

test("team headline units singularize real one-game samples and stay quiet for missing values", () => {
  const html = renderToStaticMarkup(<ArtifactTeamCard artifact={teamCard([
    { column: "games", label: "Sample", value: 1, unit: "games" },
    { column: "impact", label: "Impact", value: null, unit: "points_per_100_vs_average" },
  ])} />);
  assert.match(html, />game</);
  const impact = html.slice(html.indexOf(">Impact</dt>"), html.indexOf(">Impact</dt>") + 500);
  assert.match(impact, /aria-label="Not available"/);
  assert.doesNotMatch(impact, /Points per 100 possessions/);
});

test("inspect source identity labels size to their text instead of wrapping on mobile", () => {
  const player = readFileSync(new URL("./components/dime/ArtifactPlayerCard.tsx", import.meta.url), "utf8");
  const team = readFileSync(new URL("./components/dime/ArtifactTeamCard.tsx", import.meta.url), "utf8");
  assert.match(player, /grid-cols-\[max-content_minmax\(0,1fr\)\]/);
  assert.match(team, /grid-cols-\[max-content_minmax\(0,1fr\)\]/);
});
