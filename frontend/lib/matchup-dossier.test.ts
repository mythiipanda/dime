import test from "node:test";
import assert from "node:assert/strict";
import { buildMatchupExport, factorSnapshot, h2hZoneRows, isMatchupDossierPayload, loadMatchupDossier, rotationPlayers, zoneMatchups, type MatchupDossierData, type TeamMatchupSource } from "./matchup-dossier";

test("matchup dossier payload validation requires two distinct teams", () => {
  assert.equal(isMatchupDossierPayload({ team_a: "BOS", team_b: "LAL", season: "2025-26" }), true);
  assert.equal(isMatchupDossierPayload({ team_a: "BOS", team_b: "BOS", season: "2025-26" }), false);
  assert.equal(isMatchupDossierPayload({ team_a: "BOS", season: "2025-26" }), false);
});

test("matchup loader composes mirrored scout dossiers and direct shot charts", async () => {
  const urls: string[] = [];
  const fetchImpl = async (input: RequestInfo | URL) => {
    const url = String(input);
    urls.push(url);
    if (url.includes("/api/scout-dossier")) {
      return new Response(JSON.stringify({ ok: true, season: "2025-26", team: { abbrev: url.includes("team=LAL") ? "BOS" : "LAL" }, sections: {} }), { status: 200 });
    }
    return new Response(JSON.stringify({ ok: true, zones: [] }), { status: 200 });
  };
  const data = await loadMatchupDossier({ team_a: "BOS", team_b: "LAL", season: "2025-26" }, fetchImpl as typeof fetch, "http://backend.test");
  assert.equal(urls.length, 4);
  assert.equal(urls.filter(url => url.includes("/api/scout-dossier")).length, 2);
  assert.equal(urls.filter(url => url.includes("/api/shots/chart")).length, 2);
  assert.ok(urls.some(url => url.includes("team=BOS&opponent=LAL")));
  assert.ok(urls.some(url => url.includes("team=LAL&opponent=BOS")));
  assert.equal(data.teamA.team, "BOS");
  assert.equal(data.teamB.team, "LAL");
});

test("matchup loader keeps failed sections honest instead of fabricating data", async () => {
  const fetchImpl = async () => new Response(JSON.stringify({ error: "warehouse unavailable" }), { status: 503 });
  const data = await loadMatchupDossier({ team_a: "BOS", team_b: "LAL", season: "2025-26" }, fetchImpl as typeof fetch, "http://backend.test");
  assert.equal(data.teamA.scout, null);
  assert.equal(data.teamA.shots, null);
  assert.match(data.teamA.scoutError ?? "", /warehouse unavailable/);
  assert.match(data.teamB.shotError ?? "", /warehouse unavailable/);
});

test("rotation players compose tiered rotation rows without dropping bench context", () => {
  const source = {
    team: "BOS",
    scout: { ok: true, sections: { rotation: { rows: { tiers: { core: [{ PLAYER: "Jayson Tatum" }], bench: [{ PLAYER: "Payton Pritchard" }], fringe: [] } } } } },
    scoutError: null,
    shots: null,
    shotError: null,
  };
  assert.deepEqual(rotationPlayers(source).map(row => row.PLAYER), ["Jayson Tatum", "Payton Pritchard"]);
});

test("zone mismatches sort by the largest shot-diet difference and preserve missing values", () => {
  const rows = zoneMatchups([
    { zone: "rim", fga: 30, share: 0.3, fg_pct: 0.65 },
    { zone: "three", fga: 45, share: 0.45, fg_pct: 0.38 },
  ], [
    { zone: "rim", fga: 20, share: 0.2, fg_pct: 0.6 },
    { zone: "three", fga: 25, share: 0.25, fg_pct: 0.34 },
    { zone: "midrange", fga: 10, share: 0.1, fg_pct: null },
  ]);
  assert.equal(rows[0].zone, "three");
  assert.equal(rows.find(row => row.zone === "midrange")?.a, null);
  assert.equal(rows.find(row => row.zone === "midrange")?.shareDelta, null);
});

test("head-to-head zones aggregate split court labels into honest attempt shares", () => {
  const rows = h2hZoneRows({
    team: "BOS",
    scout: null,
    scoutError: null,
    shots: { ok: true, zones: [
      { zone: "rim", label: "rim left", att: 4, makes: 3, pct: 75 },
      { zone: "rim", label: "rim right", att: 6, makes: 3, pct: 50 },
    ] },
    shotError: null,
  });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].att, 10);
  assert.equal(rows[0].pct, 60);
});

test("matchup export contains the core dossier sections and provenance", () => {
  const data: MatchupDossierData = {
    season: "2025-26",
    teamA: {
      team: "BOS",
      scout: { ok: true, season: "2025-26", sections: { four_factors: { rows: { offense: { efg_pct: 0.55 }, defense: { efg_pct: 0.52 } } }, rotation: { rows: { players: [{ PLAYER: "Jayson Tatum", MPG: 36, PPG: 27 }] } }, injuries: { rows: [{ player: "Jayson Tatum", status: "Questionable", injury: "knee", detail: "Tatum (knee) is questionable for Friday's game." }] } }, provenance: { sources: [{ section: "rotation", table: "silver_lineups", as_of: "2026-01-01" }] } },
      scoutError: null,
      shots: null,
      shotError: null,
    },
    teamB: { team: "LAL", scout: null, scoutError: "unavailable", shots: null, shotError: null },
  };
  const doc = buildMatchupExport("BOS vs LAL", { team_a: "BOS", team_b: "LAL", season: "2025-26" }, data);
  assert.deepEqual(doc.blocks.map(block => block.heading), ["Four factors", "Lineups and rotation", "Shot-zone profile", "Direct head-to-head zones", "Key players", "Availability", "Sources"]);
  assert.ok((doc.blocks[6].lines ?? []).some(line => line.includes("lineup data") && line.includes("as of Jan 1, 2026")));
  assert.ok((doc.blocks[5].lines ?? []).some(line => line === "BOS: Jayson Tatum (knee) · Questionable"));
  assert.equal((doc.blocks[5].lines ?? []).some(line => line.includes("is questionable") || line.includes("Friday's game")), false);
});

function factorSource(offense: Record<string, number>, defense: Record<string, number>): TeamMatchupSource {
  return {
    team: "BOS",
    scout: { ok: true, sections: { four_factors: { rows: { offense, defense } } } },
    scoutError: null,
    shots: null,
    shotError: null,
  };
}

test("factor snapshot keeps plausible season rates untouched", () => {
  const snapshot = factorSnapshot(factorSource(
    { efg_pct: 0.54, tov_pct: 0.143, oreb_pct: 0.315, ftr: 0.242 },
    { efg_pct: 0.508, tov_pct: 0.168, oreb_pct: 0.261, ftr: 0.268 },
  ));
  assert.equal(snapshot?.offense?.oreb_pct, 0.315);
  assert.equal(snapshot?.defense?.oreb_pct, 0.261);
  assert.equal(snapshot?.offense?.ftr, 0.242);
});

test("factor snapshot treats impossible rebound rates as absent instead of rendering absurdity", () => {
  const snapshot = factorSnapshot(factorSource(
    { efg_pct: 0.54, tov_pct: 0.143, oreb_pct: 0.842, ftr: 0.242 },
    { efg_pct: 0.538, tov_pct: 0.132, oreb_pct: 0.028, ftr: 0.266 },
  ));
  assert.equal(snapshot?.offense?.oreb_pct, null);
  assert.equal(snapshot?.offense?.efg_pct, 0.54);
  assert.equal(snapshot?.defense?.oreb_pct, 0.028);
});

test("matchup export renders free-throw rate as a percentage consistent with the other factors", () => {
  const data: MatchupDossierData = {
    season: "2025-26",
    teamA: {
      team: "BOS",
      scout: { ok: true, season: "2025-26", sections: { four_factors: { rows: { offense: { efg_pct: 0.55, oreb_pct: 0.3, ftr: 0.242 }, defense: { efg_pct: 0.52, oreb_pct: 0.25, ftr: 0.26 } } } } },
      scoutError: null,
      shots: null,
      shotError: null,
    },
    teamB: { team: "LAL", scout: null, scoutError: "unavailable", shots: null, shotError: null },
  };
  const doc = buildMatchupExport("BOS vs LAL", { team_a: "BOS", team_b: "LAL", season: "2025-26" }, data);
  const table = doc.blocks[0].table;
  const ftrRow = table?.rows.find(row => row[0] === "FTr");
  const orebRow = table?.rows.find(row => row[0] === "OREB%");
  assert.equal(ftrRow?.[1], "24.2%");
  assert.equal(orebRow?.[1], "30.0%");
});
