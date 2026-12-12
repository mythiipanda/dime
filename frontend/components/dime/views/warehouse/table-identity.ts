import type { WarehouseTableSummary } from "@/lib/warehouse";

export const TABLE_DOMAINS: { label: string; keys: string[] }[] = [
  { label: "Player impact", keys: ["advanced", "impact", "leader", "rapm", "raptor_player", "preseason_projection", "player_dimension", "player_season", "hist_player_season"] },
  { label: "Game logs", keys: ["boxscore", "bbref_gamelog", "clutch", "four_factors", "gamelog"] },
  { label: "Shooting & tracking", keys: ["shot", "hustle", "tracking", "playtype", "defense", "zone_split"] },
  { label: "Lineups & possessions", keys: ["lineup", "on_off", "onoff", "wowy", "possession", "pbp"] },
  { label: "Cap & contracts", keys: ["cap", "contract", "free_agent", "exception", "apron", "luxury", "salar", "rookie_extension", "transaction", "stint"] },
  { label: "Draft & prospects", keys: ["draft", "combine", "pick", "prospect"] },
  { label: "Team & league", keys: ["team", "coach", "standing", "schedule", "game", "roster", "franchise", "league", "injur", "award", "playoff", "scoreboard", "news", "official"] },
];

const UPPERCASE_WORDS = new Set(["ast", "blk", "dreb", "fg", "ft", "pbp", "pts", "rapm", "reb", "stl", "ts", "wowy"]);

type TableIdentitySource = Pick<WarehouseTableSummary, "layer" | "name">;

function stripLayerPrefix(table: TableIdentitySource) {
  const prefix = `${table.layer}_`;
  return table.name.startsWith(prefix) ? table.name.slice(prefix.length) : table.name;
}

export function tableDomainIndex(table: TableIdentitySource) {
  const stripped = stripLayerPrefix(table);
  for (let index = 0; index < TABLE_DOMAINS.length; index += 1) {
    if (TABLE_DOMAINS[index].keys.some(key => stripped.includes(key))) return index;
  }
  return -1;
}

export function tableDomainLabel(table: TableIdentitySource) {
  const index = tableDomainIndex(table);
  return index >= 0 ? TABLE_DOMAINS[index].label : "Reference";
}

const BARE_NAME_NOUNS: Record<string, string> = {
  advanced: "Advanced metrics",
};

export function tableDisplayName(table: TableIdentitySource) {
  const stripped = stripLayerPrefix(table);
  const override = BARE_NAME_NOUNS[stripped.toLowerCase()];
  if (override) return override;
  const words = stripped.split("_").filter(Boolean).map(word => word === "prev" ? "previous" : word);
  if (!words.length) return table.name;
  const previous = words[words.length - 1] === "previous" ? words.pop() : null;
  const label = words.map((word, index) => {
    if (UPPERCASE_WORDS.has(word)) return word.toUpperCase();
    if (word === "bbref") return "BBRef";
    return index === 0 ? `${word.charAt(0).toUpperCase()}${word.slice(1)}` : word;
  }).join(" ");
  return previous ? `Previous ${label}`.trim() : label;
}

export function layerLabel(layer: string) {
  return layer === "gold" ? "Derived" : "Core";
}
