import test from "node:test";
import assert from "node:assert/strict";
import { surfaceTeamColor, surfaceTeamColorPair } from "./team-colors";

test("surface team colors preserve franchise hue families", () => {
  assert.match(surfaceTeamColor("BOS") ?? "", /^hsl\(145 /);
  assert.match(surfaceTeamColor("DET") ?? "", /^hsl\(350 /);
  assert.match(surfaceTeamColor("POR") ?? "", /^hsl\(359 /);
  assert.doesNotMatch([surfaceTeamColor("BOS"), surfaceTeamColor("DET"), surfaceTeamColor("POR")].join(" "), /hsl\((187|318) /);
});

test("same-hue matchup colors separate tonally without changing either hue", () => {
  const pair = surfaceTeamColorPair("CHI", "HOU");
  assert.ok(pair.away && pair.home);
  assert.notEqual(pair.away, pair.home);
  assert.match(pair.away!, /^hsl\(345 /);
  assert.match(pair.home!, /^hsl\(345 /);
});
