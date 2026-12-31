export const SOURCE_WORD_LABELS: Record<string, string> = {
  api: "API",
  bbref: "Basketball Reference",
  cba: "CBA",
  elo: "Elo",
  espn: "ESPN",
  mle: "MLE",
  nba: "NBA",
  rapm: "RAPM",
  raptor: "RAPTOR",
  tpe: "TPE",
  wowy: "WOWY",
  wpa: "WPA",
};

const SOURCE_LABELS: Record<string, string> = {
  "basketball_reference": "Basketball Reference",
  "cap_sheet_rows": "cap-sheet ledger",
  "imports-only": "imported sources",
  "configured-runtime": "current warehouse snapshot",
  "configured_runtime": "current warehouse snapshot",
  "netrating": "net rating",
  "nba_api": "NBA statistics feed",
  "orojas119/nba-salary-cap (estimated)": "community NBA salary-cap dataset (estimated)",
  "salary_records": "salary records",
  "silver_bbref_awards": "NBA awards",
  "silver_boxscores": "player game logs",
  "silver_cap_history": "cap history",
  "silver_cap_players": "cap-sheet player rows",
  "silver_cap_room": "cap-room projections",
  "silver_combine": "combine measurements",
  "silver_draft_boards": "draft boards",
  "silver_free_agents": "free-agent inventory",
  "silver_gamelogs": "game logs",
  "silver_hist_draft": "draft history",
  "silver_hist_player_seasons": "historical player seasons",
  "silver_hist_possessions": "historical possessions",
  "silver_hist_shots": "historical shot events",
  "silver_hist_team_seasons": "historical team seasons",
  "silver_impact": "impact ratings",
  "silver_injuries": "injury report",
  "silver_injury_entries": "structured injury entries",
  "silver_lineups": "lineup data",
  "silver_news": "team news",
  "silver_on_off": "on/off splits",
  "silver_player_season": "player season stats",
  "silver_players": "player profiles",
  "silver_playoff_gamelogs": "playoff game logs",
  "silver_preseason_projections": "preseason projections",
  "silver_prospect_stats": "prospect statistics",
  "silver_rapm": "RAPM ratings",
  "silver_rapm_prior": "RAPM priors",
  "silver_raptor_player": "RAPTOR player ratings",
  "silver_rosters": "team rosters",
  "silver_salaries": "salary records",
  "silver_schedule": "league schedule",
  "silver_scoreboard": "scoreboard",
  "silver_shots": "shot events",
  "silver_standings": "standings",
  "silver_stints": "lineup stints",
  "silver_team_games": "team game logs",
  "silver_team_ratings": "team ratings",
  "silver_zone_splits": "shot-zone splits",
  "tracking_feed": "tracking feed",
};

const MACHINE_IDENTIFIER = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b|\/api\/[a-z0-9/_-]+/gi;
const MACHINE_IDENTIFIER_TEST = /\b[a-z][a-z0-9]*(?:_[a-z0-9]+)+\b|\/api\/[a-z0-9/_-]+/i;

function titleCaseFirst(value: string): string {
  return value ? value.charAt(0).toUpperCase() + value.slice(1) : value;
}

export function restoreSeasonLabels(text: string): string {
  return String(text ?? "").replace(/\b((?:19|20)\d{2})[-–— ](\d{2})\b/g, (match, year, tail) =>
    Number(tail) === (Number(year) + 1) % 100 ? `${year}-${tail}` : match);
}

function humanizePath(value: string): string {
  const parts = value.split("/").filter(Boolean).filter((part) => part !== "api");
  return humanizeMachineIdentifier(parts.join(" "));
}

export function humanizeMachineIdentifier(raw: string | null | undefined): string {
  const value = String(raw ?? "").trim();
  if (!value) return "unknown source";
  const exact = SOURCE_LABELS[value.toLowerCase()];
  if (exact) return exact;
  if (value.startsWith("/api/")) return humanizePath(value);
  const withoutSchema = value.replace(/^(?:silver|gold|bronze|raw)_/i, "").replace(/^get_/i, "");
  const words = withoutSchema
    .replace(/[/_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .split(" ")
    .filter(Boolean)
    .map((word) => SOURCE_WORD_LABELS[word.toLowerCase()] ?? word.toLowerCase());
  return restoreSeasonLabels(words.join(" ")) || "unknown source";
}

function serializeItemList(items: string[]): string {
  const parts = items.map((item) => item.trim()).filter(Boolean);
  if (parts.length <= 1) return parts[0] ?? "";
  if (parts.length === 2) return `${parts[0]} and ${parts[1]}`;
  return `${parts.slice(0, -1).join(", ")}, and ${parts[parts.length - 1]}`;
}

export function humanizeSourceName(raw: string | null | undefined): string {
  const value = String(raw ?? "").trim();
  if (value.includes("+")) {
    const parts = value.split("+").map((part) => part.trim()).filter(Boolean);
    if (parts.length > 1 && parts.every((part) => !/\s/.test(part))) {
      return titleCaseFirst(serializeItemList(parts.map((part) => humanizeMachineIdentifier(part))));
    }
  }
  if (hasMachineIdentifier(value) && /\s/.test(value)) return titleCaseFirst(humanizeProvenanceText(value));
  return titleCaseFirst(humanizeMachineIdentifier(value));
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

export function hasMachineIdentifier(value: string | null | undefined): boolean {
  const text = String(value ?? "").toLowerCase();
  return text.startsWith("deterministic-composition provenance:") || MACHINE_IDENTIFIER_TEST.test(text) || Object.keys(SOURCE_LABELS).some((key) => text.includes(key));
}

export function humanizeProvenanceText(value: string | null | undefined): string {
  let text = String(value ?? "");
  const method = "deterministic-composition provenance: ";
  if (text.startsWith(method)) {
    text = text.slice(method.length);
    const leader = /^the first row of the verified get_leaders ([A-Z0-9_]+) board;/.exec(text);
    if (leader) return `First place on the ${leader[1]} leaderboard, using the published value.`;
    if (text === "salary-ledger basis; apron room derived as line minus payroll.") {
      return "Apron room is the apron threshold minus payroll.";
    }
    text = titleCaseFirst(text);
  }
  for (const [raw, label] of Object.entries(SOURCE_LABELS)) {
    if (!raw.includes("/") && !raw.includes("-")) continue;
    text = text.replace(new RegExp(escapeRegExp(raw), "gi"), label);
  }
  return restoreSeasonLabels(text.replace(MACHINE_IDENTIFIER, (token) => humanizeMachineIdentifier(token)));
}

export function humanDate(raw: string | null | undefined): string {
  if (!raw) return "";
  const stamp = new Date(String(raw));
  if (Number.isNaN(stamp.getTime())) return "";
  const timeZone = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? "UTC" : undefined;
  return stamp.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone });
}

export function provenanceLine(table: string | null | undefined, asOf: string | null | undefined): string {
  const fresh = humanDate(asOf);
  return `${table ? humanizeSourceName(table) : "Unknown source"}${fresh ? ` · as of ${fresh}` : ""}`;
}
