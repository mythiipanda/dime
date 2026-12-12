import { BACKEND } from "./chat";
import { FOUR_FACTOR_KEYS, formatFactorValue } from "./four-factors";
import { mintObject, updateObject, pinShare, listObjects, type ObjectMetadata } from "./objects-client";
import type { ExportDocument } from "./export-document";
import { formatSignedNumber } from "./numeric-semantics";
import { humanDate, humanizeMachineIdentifier } from "./provenance";

export type MatchupDossierPayload = {
  team_a: string;
  team_b: string;
  season: string;
};

export type ScoutSection = {
  source?: string;
  rows?: unknown;
  note?: string;
  as_of?: string;
  ok?: boolean;
  error?: string | null;
};

export type ScoutDossier = {
  ok: boolean;
  season?: string;
  team?: { abbrev?: string };
  opponent?: { abbrev?: string; team_id?: number };
  edge?: string | null;
  sections?: Record<string, ScoutSection>;
  provenance?: {
    origin?: string;
    warehouse_id?: string;
    warehouse_sha256?: string;
    season?: string;
    sources?: { section?: string; table?: string; as_of?: string; note?: string }[];
  };
  error?: string;
};

export type ShotChartZone = {
  zone: string;
  label?: string;
  att: number;
  makes?: number;
  pct: number | null;
  league_pct?: number | null;
  delta_pp?: number | null;
};

export type ShotChartResponse = {
  ok: boolean;
  error?: string;
  note?: string;
  season?: string;
  opponent?: string | null;
  zones?: ShotChartZone[];
  meta?: Record<string, unknown>;
};

export type TeamMatchupSource = {
  team: string;
  scout: ScoutDossier | null;
  scoutError: string | null;
  shots: ShotChartResponse | null;
  shotError: string | null;
};

export type MatchupDossierData = {
  season: string;
  teamA: TeamMatchupSource;
  teamB: TeamMatchupSource;
};

export type FactorSnapshot = {
  offense?: Record<string, number | null>;
  defense?: Record<string, number | null>;
  note?: string;
};

export type ShotZoneProfileRow = {
  zone: string;
  fga: number;
  share: number | null;
  fg_pct: number | null;
};

export type RotationPlayer = Record<string, unknown>;

export type LineupRow = {
  group?: string;
  min?: number | null;
  plus_minus?: number | null;
  w?: number | null;
  l?: number | null;
  sample?: string | null;
};

export function isMatchupDossierPayload(value: unknown): value is MatchupDossierPayload {
  if (!value || typeof value !== "object") return false;
  const payload = value as Record<string, unknown>;
  return typeof payload.team_a === "string" && typeof payload.team_b === "string" && typeof payload.season === "string" && payload.team_a !== payload.team_b;
}

async function readJson(fetchImpl: typeof fetch, url: string) {
  const response = await fetchImpl(url, { cache: "no-store" });
  const body = await response.json().catch(() => null);
  if (!response.ok) {
    const detail = body && typeof body === "object" && typeof (body as { error?: unknown }).error === "string" ? (body as { error: string }).error : `request failed (${response.status})`;
    throw new Error(detail);
  }
  return body;
}

async function loadTeam(team: string, opponent: string, season: string, fetchImpl: typeof fetch, backend: string): Promise<TeamMatchupSource> {
  const scoutUrl = `${backend}/api/scout-dossier?team=${encodeURIComponent(opponent)}&opponent=${encodeURIComponent(team)}&season=${encodeURIComponent(season)}`;
  const shotsUrl = `${backend}/api/shots/chart?team=${encodeURIComponent(team)}&opponent=${encodeURIComponent(opponent)}&season=${encodeURIComponent(season)}`;
  const [scoutResult, shotResult] = await Promise.allSettled([readJson(fetchImpl, scoutUrl), readJson(fetchImpl, shotsUrl)]);
  const scout = scoutResult.status === "fulfilled" ? scoutResult.value as ScoutDossier : null;
  const shots = shotResult.status === "fulfilled" ? shotResult.value as ShotChartResponse : null;
  return {
    team,
    scout: scout && scout.ok !== false ? scout : null,
    scoutError: scoutResult.status === "rejected" ? scoutResult.reason instanceof Error ? scoutResult.reason.message : "scouting dossier unavailable" : scout?.ok === false ? scout.error ?? "scouting dossier unavailable" : null,
    shots: shots && shots.ok !== false ? shots : null,
    shotError: shotResult.status === "rejected" ? shotResult.reason instanceof Error ? shotResult.reason.message : "shot matchup unavailable" : shots?.ok === false ? shots.error ?? "shot matchup unavailable" : null,
  };
}

export async function loadMatchupDossier(input: MatchupDossierPayload, fetchImpl: typeof fetch = fetch, backend = BACKEND): Promise<MatchupDossierData> {
  const [teamA, teamB] = await Promise.all([
    loadTeam(input.team_a, input.team_b, input.season, fetchImpl, backend),
    loadTeam(input.team_b, input.team_a, input.season, fetchImpl, backend),
  ]);
  return { season: teamA.scout?.season ?? teamB.scout?.season ?? input.season, teamA, teamB };
}

const FACTOR_PLAUSIBLE_RANGE: Record<string, [number, number]> = {
  efg_pct: [0, 0.75],
  tov_pct: [0, 0.35],
  oreb_pct: [0, 0.55],
  ftr: [0, 0.8],
};

function plausibleFactorValue(key: string, value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  const [low, high] = FACTOR_PLAUSIBLE_RANGE[key] ?? [0, 1];
  return value >= low && value <= high ? value : null;
}

function plausibleFactorSide(side: unknown): Record<string, number | null> | undefined {
  if (!side || typeof side !== "object" || Array.isArray(side)) return undefined;
  return Object.fromEntries(Object.entries(side as Record<string, unknown>).map(([key, value]) => [key, plausibleFactorValue(key, value)]));
}

export function factorSnapshot(source: TeamMatchupSource): FactorSnapshot | null {
  const rows = source.scout?.sections?.four_factors?.rows;
  if (!rows || typeof rows !== "object" || Array.isArray(rows)) return null;
  const snapshot = rows as FactorSnapshot;
  return {
    ...snapshot,
    offense: plausibleFactorSide(snapshot.offense),
    defense: plausibleFactorSide(snapshot.defense),
  };
}

export function shotProfile(source: TeamMatchupSource): ShotZoneProfileRow[] {
  const rows = source.scout?.sections?.shot_profile?.rows;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap(row => {
    if (!row || typeof row !== "object") return [];
    const value = row as Record<string, unknown>;
    if (typeof value.zone !== "string" || typeof value.fga !== "number") return [];
    return [{
      zone: value.zone,
      fga: value.fga,
      share: typeof value.share === "number" ? value.share : null,
      fg_pct: typeof value.fg_pct === "number" ? value.fg_pct : null,
    }];
  });
}

export function rotationPlayers(source: TeamMatchupSource): RotationPlayer[] {
  const rows = source.scout?.sections?.rotation?.rows;
  if (Array.isArray(rows)) return rows.filter((row): row is RotationPlayer => !!row && typeof row === "object");
  if (!rows || typeof rows !== "object") return [];
  const shaped = rows as { players?: unknown; tiers?: { core?: unknown; bench?: unknown; fringe?: unknown } };
  if (Array.isArray(shaped.players)) return shaped.players.filter((row): row is RotationPlayer => !!row && typeof row === "object");
  if (!shaped.tiers) return [];
  return [shaped.tiers.core, shaped.tiers.bench, shaped.tiers.fringe]
    .flatMap(group => Array.isArray(group) ? group : [])
    .filter((row): row is RotationPlayer => !!row && typeof row === "object");
}

export function rotationSummary(source: TeamMatchupSource) {
  const rows = source.scout?.sections?.rotation?.rows;
  if (!rows || typeof rows !== "object" || Array.isArray(rows)) return null;
  return rows as {
    starter_bench_split?: { starter_min_share?: number | null; starter_avg_diff?: number | null; bench_avg_diff?: number | null };
    most_used_unit?: { GROUP_NAME?: string; NET_RATING?: number | null; poss?: number | null } | null;
    thin_flags?: string[];
  };
}

export function lineupRows(source: TeamMatchupSource): LineupRow[] {
  const rows = source.scout?.sections?.top_lineups?.rows;
  return Array.isArray(rows) ? rows.filter((row): row is LineupRow => !!row && typeof row === "object") : [];
}

export function injuryRows(source: TeamMatchupSource): Record<string, unknown>[] {
  const rows = source.scout?.sections?.injuries?.rows;
  return Array.isArray(rows) ? rows.filter((row): row is Record<string, unknown> => !!row && typeof row === "object") : [];
}

export function recentForm(source: TeamMatchupSource) {
  const rows = source.scout?.sections?.recent_form?.rows;
  if (!rows || typeof rows !== "object" || Array.isArray(rows)) return null;
  return rows as { last10_record?: string; avg_pts?: number | null; avg_opp_pts?: number | null };
}

export function zoneMatchups(a: ShotZoneProfileRow[], b: ShotZoneProfileRow[]) {
  const zones = [...new Set([...a.map(row => row.zone), ...b.map(row => row.zone)])];
  return zones.map(zone => {
    const left = a.find(row => row.zone === zone) ?? null;
    const right = b.find(row => row.zone === zone) ?? null;
    const shareDelta = left?.share != null && right?.share != null ? left.share - right.share : null;
    const efficiencyDelta = left?.fg_pct != null && right?.fg_pct != null ? left.fg_pct - right.fg_pct : null;
    return { zone, a: left, b: right, shareDelta, efficiencyDelta };
  }).sort((x, y) => (y.shareDelta == null ? -1 : Math.abs(y.shareDelta)) - (x.shareDelta == null ? -1 : Math.abs(x.shareDelta)));
}

export function h2hZoneRows(source: TeamMatchupSource) {
  const rows = source.shots?.zones ?? [];
  const grouped = new Map<string, { zone: string; att: number; makes: number }>();
  for (const row of rows) {
    const current = grouped.get(row.zone) ?? { zone: row.zone, att: 0, makes: 0 };
    current.att += row.att || 0;
    current.makes += row.makes ?? Math.round((row.pct ?? 0) * (row.att || 0) / 100);
    grouped.set(row.zone, current);
  }
  return [...grouped.values()].map(row => ({ ...row, pct: row.att ? 100 * row.makes / row.att : null })).sort((a, b) => b.att - a.att);
}

export function playerNumber(player: RotationPlayer, keys: string[]): number | null {
  for (const key of keys) {
    const value = player[key];
    if (typeof value === "number" && Number.isFinite(value)) return value;
  }
  return null;
}

export function playerName(player: RotationPlayer): string {
  const value = player.PLAYER ?? player.player ?? player.player_name ?? player.name;
  return typeof value === "string" && value.trim() ? value : "Unknown player";
}

function fmtPct(value: number | null | undefined, fraction = true) {
  if (value == null || !Number.isFinite(value)) return "-";
  return `${(fraction ? value * 100 : value).toFixed(1)}%`;
}

function fmtNumber(value: number | null | undefined, digits = 1) {
  if (value == null || !Number.isFinite(value)) return "-";
  return value.toFixed(digits);
}

function fmtSigned(value: number | null | undefined, digits = 1) {
  if (value == null || !Number.isFinite(value)) return "-";
  return formatSignedNumber(value, digits);
}

export function buildMatchupExport(title: string, payload: MatchupDossierPayload, data: MatchupDossierData): ExportDocument {
  const factorRows = FOUR_FACTOR_KEYS.map(key => {
    const a = factorSnapshot(data.teamA);
    const b = factorSnapshot(data.teamB);
    const factorValue = (source: FactorSnapshot | null, side: "offense" | "defense") => formatFactorValue(source?.[side]?.[key]);
    return [key === "efg_pct" ? "eFG%" : key === "tov_pct" ? "TOV%" : key === "oreb_pct" ? "OREB%" : "FTr", factorValue(a, "offense"), factorValue(b, "offense"), factorValue(a, "defense"), factorValue(b, "defense")];
  });
  const zones = zoneMatchups(shotProfile(data.teamA), shotProfile(data.teamB)).slice(0, 8).map(row => [
    row.zone,
    row.a?.share == null ? "-" : fmtPct(row.a.share),
    row.a?.fg_pct == null ? "-" : fmtPct(row.a.fg_pct),
    row.b?.share == null ? "-" : fmtPct(row.b.share),
    row.b?.fg_pct == null ? "-" : fmtPct(row.b.fg_pct),
  ]);
  const players = [data.teamA, data.teamB].flatMap(source => rotationPlayers(source).slice(0, 5).map(player => [
    source.team,
    playerName(player),
    fmtNumber(playerNumber(player, ["MPG", "mpg"])),
    fmtNumber(playerNumber(player, ["PPG", "ppg"])),
    fmtSigned(playerNumber(player, ["DIFF", "diff"])),
  ]));
  const lineups = [data.teamA, data.teamB].flatMap(source => lineupRows(source).slice(0, 3).map(lineup => [
    source.team,
    typeof lineup.group === "string" ? lineup.group : "-",
    fmtNumber(lineup.min, 0),
    fmtSigned(lineup.plus_minus),
  ]));
  const directZones = [data.teamA, data.teamB].flatMap(source => h2hZoneRows(source).slice(0, 5).map(zone => [source.team, zone.zone.replaceAll("_", " "), String(zone.att), fmtPct(zone.pct, false)]));
  const availability = [data.teamA, data.teamB].flatMap(source => {
    const rows = injuryRows(source).slice(0, 5);
    if (!rows.length) return [`${source.team}: no injury information available`];
    return rows.map(row => {
      const player = row.player ?? row.PLAYER ?? row.name;
      const status = row.status ?? row.STATUS ?? row.note ?? row.injury;
      return `${source.team}: ${typeof player === "string" ? player : "Unknown player"} · ${typeof status === "string" ? status : "status unavailable"}`;
    });
  });
  const provenance = [data.teamA, data.teamB].flatMap(source => (source.scout?.provenance?.sources ?? []).map(row => {
    const section = humanizeMachineIdentifier(row.section ?? "section");
    const table = row.table ? humanizeMachineIdentifier(row.table) : "an unavailable source";
    return `${source.team} ${section}: ${table}${row.as_of ? ` as of ${humanDate(row.as_of)}` : ""}`;
  }));
  return {
    title,
    subtitle: `${payload.team_a} vs ${payload.team_b} · ${data.season}`,
    generated: new Date().toISOString(),
    blocks: [
      { heading: "Four factors", table: { columns: ["Metric", `${payload.team_a} offense`, `${payload.team_b} offense`, `${payload.team_a} defense`, `${payload.team_b} defense`], rows: factorRows } },
      { heading: "Lineups and rotation", table: { columns: ["Team", "Lineup", "Minutes", "Plus/minus"], rows: lineups }, lines: lineups.length ? [] : ["No lineup information is available for either team."] },
      { heading: "Shot-zone profile", table: { columns: ["Zone", `${payload.team_a} share`, `${payload.team_a} FG%`, `${payload.team_b} share`, `${payload.team_b} FG%`], rows: zones } },
      { heading: "Direct head-to-head zones", table: { columns: ["Team", "Zone", "Attempts", "FG%"], rows: directZones }, lines: directZones.length ? [] : ["No direct head-to-head shot-zone evidence is available."] },
      { heading: "Key players", table: { columns: ["Team", "Player", "MPG", "PPG", "On/off diff"], rows: players } },
      { heading: "Availability", lines: availability },
      { heading: "Sources", lines: provenance.length ? provenance : ["Source coverage unavailable for this export."] },
    ],
  };
}

export async function createMatchupDossier(title: string, payload: MatchupDossierPayload) {
  return mintObject("matchup_dossier", title, payload);
}

export async function saveMatchupDossier(objectId: string, title: string, payload: MatchupDossierPayload) {
  return updateObject(objectId, { title, payload });
}

export async function listMatchupDossiers(): Promise<ObjectMetadata[]> {
  const objects = await listObjects("matchup_dossier");
  return objects.filter(object => !object.archived).sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export async function pinMatchupDossierShare(objectId: string) {
  return pinShare(objectId);
}
