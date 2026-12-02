import type { HomeSnapshot } from "./warehouse";
import { TEAM_ABBR_BY_FULL_NAME } from "./teams";
import { NBA_TEAM_ABBRS } from "./open-in-view";

export type LandingStart = {
  id: string;
  title: string;
  detail: string;
  tab: "matchups" | "cap" | "scout" | "data";
  team?: string;
};

function teamAbbr(value: unknown): string | null {
  const text = String(value ?? "").trim().toUpperCase();
  return (NBA_TEAM_ABBRS as readonly string[]).includes(text) ? text : null;
}

function ratingText(value: number | null): string {
  if (value == null) return "net rating unavailable";
  return `${value > 0 ? "+" : ""}${value.toFixed(1)} net rating`;
}

export function landingStarts(data: HomeSnapshot): LandingStart[] {
  const starts: LandingStart[] = [];
  const games = Array.isArray(data?.schedule?.games) ? data.schedule.games : [];
  const rows = Array.isArray(data?.snapshot?.rows) ? data.snapshot.rows : [];
  const game = games.find(row => teamAbbr(row.HOME_TEAM_ABBREVIATION) && teamAbbr(row.VISITOR_TEAM_ABBREVIATION));
  const away = game ? teamAbbr(game.VISITOR_TEAM_ABBREVIATION) : null;
  const home = game ? teamAbbr(game.HOME_TEAM_ABBREVIATION) : null;
  if (game && away && home) {
    starts.push({
      id: "cached-matchup",
      title: `Scout ${away} at ${home}`,
      detail: `${String(game.GAME_STATUS_TEXT ?? "Cached game")} · ${data.schedule.table}`,
      tab: "matchups",
      team: home,
    });
  }
  const leader = rows.find(row => TEAM_ABBR_BY_FULL_NAME[row.TEAM_NAME]);
  const leaderAbbr = leader ? TEAM_ABBR_BY_FULL_NAME[leader.TEAM_NAME] : null;
  if (leader && leaderAbbr) {
    starts.push({
      id: "cap-audit",
      title: `Audit the ${leader.TEAM_NAME} cap sheet`,
      detail: `${ratingText(leader.NET_RATING)} · ${data.snapshot.table}${data.snapshot.season ? ` · ${data.snapshot.season}` : ""}`,
      tab: "cap",
      team: leaderAbbr,
    });
    if (!starts.some(start => start.tab === "matchups")) {
      starts.push({
        id: "team-dossier",
        title: `Scout the ${leader.TEAM_NAME}`,
        detail: `Warehouse-backed dossier · ${ratingText(leader.NET_RATING)}`,
        tab: "scout",
        team: leaderAbbr,
      });
    }
  }
  starts.push({
    id: "warehouse-evidence",
    title: "Inspect the evidence warehouse",
    detail: "Real tables, coverage, freshness and source rows",
    tab: "data",
  });
  return starts.slice(0, 3);
}
