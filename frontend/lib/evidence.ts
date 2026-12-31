import type { AiMessage } from "./chat";
import { gradeClaim, type GradeInput, type GradedClaim } from "./grades";

interface EvidenceGap {
  kind?: string;
  blocks?: string[];
}

interface OutputStatus {
  requirement_kind?: string;
  requirement_id?: string | null;
  output_id?: string;
  status?: string;
  value?: string;
  unit?: string;
  subject_type?: string;
  subject_id?: string | number | null;
}

interface EvidenceCarry {
  run_id?: string;
  verification?: string;
  verified_claims?: number;
  output_statuses?: OutputStatus[];
  gaps?: EvidenceGap[];
}

interface EvidenceProvenance {
  capability?: string;
  season?: string;
  as_of?: string;
  source_as_of?: string;
  fetched_at?: string;
  observed_at?: string;
}

export interface EvidenceSource {
  key: string;
  index: number;
  subject: string;
  stat: string;
  value: string;
  origin: string;
  grade?: GradedClaim;
  note?: string;
  asOf?: string;
  outputId: string;
  subjectType: string;
  subjectId: string;
}

export function evidenceNote(meta: unknown): string | null {
  if (!isRecord(meta)) return null;
  const record = meta as Record<string, unknown>;
  if (record.evidence_status !== "ineligible") return null;
  if (record.evidence_reason === "live_external_no_warehouse_provenance") {
    const source = record.source;
    const raw = typeof source === "string" ? source : "";
    const name = !raw
      ? "Outside"
      : raw.length <= 4
        ? raw.toUpperCase()
        : raw.charAt(0).toUpperCase() + raw.slice(1);
    return `${name} live data; couldn't be traced to source data.`;
  }
  return "Couldn't be traced to source data.";
}

function strField(table: Record<string, unknown>, field: string): string {
  const raw = table[field];
  return raw === null || raw === undefined ? "" : String(raw);
}

function textField(record: unknown, field: string): string {
  if (!isRecord(record)) return "";
  const raw = (record as Record<string, unknown>)[field];
  return typeof raw === "string" ? raw : "";
}

function numberField(record: unknown, field: string): number | null {
  if (!isRecord(record)) return null;
  const raw = (record as Record<string, unknown>)[field];
  return typeof raw === "number" && Number.isFinite(raw) ? raw : null;
}

function gradeInputOf(table: Record<string, unknown>): GradeInput {
  const provenance = table.provenance;
  const meta = table.meta;
  const method = textField(meta, "method") || undefined;
  const methodKind = textField(meta, "method_kind") || undefined;
  const windowRaw = numberField(meta, "window_n") ?? numberField(meta, "windowN");
  const kindRaw = isRecord(meta) ? (meta as Record<string, unknown>).window_kind : undefined;
  return {
    method,
    methodKind,
    windowN: windowRaw,
    windowKind: kindRaw === "meetings" ? "meetings" : kindRaw === "games" ? "games" : null,
    lineage: textField(provenance, "origin") || undefined,
    season: textField(provenance, "season") || undefined,
  };
}

function asOfOf(table: Record<string, unknown>): string {
  const provenance = table.provenance;
  const meta = table.meta;
  return (
    textField(provenance, "as_of") ||
    textField(meta, "as_of") ||
    textField(meta, "fetched_at") ||
    textField(provenance, "fetched_at")
  );
}

const CAPABILITY_LABELS: Record<string, string> = {
  get_advanced: "Advanced stats",
  get_award_race: "Award races",
  get_award_results: "Award results",
  get_briefing: "Briefing",
  get_cap_ledger: "Cap sheet",
  get_cap_table: "League cap table",
  get_career_arc: "Career arc",
  get_career_totals: "Career totals",
  get_clutch: "Clutch stats",
  get_combine: "Combine",
  get_compare: "Comparison",
  get_competitive_ratings: "Competitive ratings",
  get_comps: "Comparisons",
  get_contract_value: "Contract values",
  get_salary_history: "Salary history",
  get_dataset: "Data engine",
  get_dataset_freshness: "Data freshness",
  get_debate_card: "Debate cards",
  get_defensive_matchups: "Defensive matchups",
  get_draft_board: "Draft board",
  get_draft_model: "Draft model",
  get_elo: "Elo",
  get_elo_standings: "Elo standings",
  get_espn_event_summary: "Game recap",
  get_espn_odds: "Odds",
  get_espn_scores: "Live scores",
  get_finder: "Finder",
  get_four_factors: "Four factors",
  get_game_prediction: "Game predictions",
  get_games_on_date: "Games",
  get_head_to_head: "Head-to-head",
  get_historical_leaders: "All-time leaders",
  get_hustle: "Hustle stats",
  get_hustle_boards: "Hustle boards",
  get_impact_estimate: "Impact estimates",
  get_injuries: "Injuries",
  get_injury_impact: "Injury impact",
  get_last_x: "Recent games",
  get_leaderboard_deltas: "Leaderboard changes",
  get_leaders: "League leaders",
  get_lineup_leaders: "Lineup leaders",
  get_lineup_matchup_matrix: "Lineup matchups",
  get_lineup_stats: "Lineup stats",
  get_lineup_on_off: "Lineup on/off splits",
  get_lineups: "Lineups",
  get_matchup_brief: "Matchup brief",
  get_matchup_preview: "Matchup preview",
  get_matchup_splits: "Matchup splits",
  get_morning_briefing: "Morning briefing",
  get_on_off: "On/off",
  get_percentiles: "Percentiles",
  get_player_evaluation: "Player evaluations",
  get_player_intel: "Player intel",
  get_player_rankings: "Player rankings",
  get_player_ratings: "Player ratings",
  get_player_report: "Player reports",
  get_player_risers: "Player risers",
  get_playoff_intel: "Playoff intel",
  get_playoff_sim: "Playoff simulator",
  get_playoff_team_ratings: "Playoff team ratings",
  get_playoffs: "Playoffs",
  get_playtype_profile: "Play types",
  get_possession_log: "Possession log",
  get_preview: "Preview",
  get_rapm: "RAPM",
  get_rapm_prior: "RAPM priors",
  get_raptor_history: "RAPTOR history",
  get_rarity_events: "Rarity events",
  get_ratings: "Team ratings",
  get_recap: "Recaps",
  get_regression_check: "Regression checks",
  get_rest: "Rest",
  get_rest_advantage: "Rest advantage",
  get_risers: "Risers",
  get_rookie_leaders: "Rookie leaders",
  get_rotation_check: "Rotations",
  get_scout_pack: "Scout pack",
  get_scouting_report: "Scouting reports",
  get_season_averages: "Season averages",
  get_season_series: "Season series",
  get_shot_compare: "Shot comparison",
  get_shot_zones: "Shot zones",
  get_splits: "Player splits",
  get_stint_timeline: "Lineup stints",
  get_team_compare: "Team comparison",
  get_team_four_factors: "Four factors",
  get_team_game_log: "Game log",
  get_team_hub: "Team hub",
  get_team_leaders: "Team leaders",
  get_team_shot_zones: "Shot zones",
  get_team_splits: "Team splits",
  get_team_trajectory: "Trajectory",
  get_today: "Today's games",
  get_tracking_profile: "Tracking stats",
  get_trade_check: "Trade checker",
  get_trade_value: "Trade values",
  get_transactions: "Transactions",
  get_trend: "Trends",
  get_warehouse_freshness: "Data freshness",
  get_watchlist: "Watchlist",
  get_win_prob: "Win probability",
  get_wowy: "With or without you",
  get_wpa_leaders: "WPA leaders",
  get_young_player_usage: "Young player usage",
  get_zone_deltas: "Zone changes",
  qualified_leaders: "League leaders",
  team_ratings: "Team ratings",
  query_warehouse_tool: "SQL query",
  run_python: "Python",
  search_nba: "Search",
};

const STAT_LABELS: Record<string, string> = {
  APG: "assists per game",
  AST: "assists",
  AST_PCT: "assist %",
  BLK: "blocks",
  BPG: "blocks per game",
  DEF_RATING: "defensive rating",
  DREB: "defensive rebounds",
  DRTG: "defensive rating",
  EFG_PCT: "effective field goal %",
  ELO: "Elo",
  FG_PCT: "field goal %",
  FG3_PCT: "three-point %",
  FT_PCT: "free throw %",
  GP: "games",
  GS: "starts",
  L: "losses",
  MIN: "minutes",
  MPG: "minutes per game",
  NET_RATING: "net rating",
  NRTG: "net rating",
  OFF_RATING: "offensive rating",
  OREB: "offensive rebounds",
  ORTG: "offensive rating",
  PACE: "pace",
  PF: "fouls",
  PLAYER_NAME: "",
  PLUS_MINUS: "plus/minus",
  PPG: "points per game",
  PTS: "points",
  REB: "rebounds",
  REB_PCT: "rebound %",
  RPG: "rebounds per game",
  SPG: "steals per game",
  STL: "steals",
  TEAM_NAME: "",
  TOPG: "turnovers per game",
  TOV: "turnovers",
  TS_PCT: "true shooting %",
  USG_PCT: "usage %",
  W: "wins",
  WIN_PCT: "win %",
};

const TEAM_NAMES: Record<string, string> = {
  ATL: "Atlanta",
  BOS: "Boston",
  BKN: "Brooklyn",
  CHA: "Charlotte",
  CHI: "Chicago",
  CLE: "Cleveland",
  DAL: "Dallas",
  DEN: "Denver",
  DET: "Detroit",
  GSW: "Golden State",
  HOU: "Houston",
  IND: "Indiana",
  LAC: "LA Clippers",
  LAL: "LA Lakers",
  MEM: "Memphis",
  MIA: "Miami",
  MIL: "Milwaukee",
  MIN: "Minnesota",
  NOP: "New Orleans",
  NYK: "New York",
  OKC: "Oklahoma City",
  ORL: "Orlando",
  PHI: "Philadelphia",
  PHX: "Phoenix",
  POR: "Portland",
  SAC: "Sacramento",
  SAS: "San Antonio",
  TOR: "Toronto",
  UTA: "Utah",
  WAS: "Washington",
};

const SUPERSCRIPTS = ["¹", "²", "³", "⁴", "⁵", "⁶", "⁷", "⁸", "⁹"];

function plainWords(token: string): string {
  return String(token || "")
    .split(/[_-]+/)
    .map((w) => w.trim())
    .filter(Boolean)
    .join(" ")
    .toLowerCase();
}

function sentenceCase(token: string): string {
  const words = plainWords(token).split(" ");
  if (words.length > 1 && (words[0] === "get" || words[0] === "fetch")) words.shift();
  const joined = words.join(" ");
  return joined ? joined.charAt(0).toUpperCase() + joined.slice(1) : joined;
}

const AWARD_FAILURE_NOTES: Record<string, string> = {
  table_missing: "Award results aren't available right now.",
  no_ballots: "No award ballots on hand for that question.",
  season_uncovered: "No ballots cover that season.",
  award_required: "Tell me which award to look up.",
  unknown_award: "That award isn't published here.",
  warehouse_read_failed: "Award results couldn't be read right now.",
  subject_award_absent: "No ballot row for that pick.",
  award_season_absent: "No ballot for that season.",
  ballot_unranked: "That ballot publishes no ranked field.",
  unknown_view: "That view isn't available.",
  player_required: "That view needs a player name.",
  player_unsupported: "Player names only work in the player view.",
  subject_absent: "That pick isn't on the ballot.",
};

const SALARY_TOOLS = ["get_cap_ledger", "get_trade_check", "get_trade_value", "get_salary_history"];

const SALARY_FAILURE_NOTES: Record<string, string> = {
  salary_column_unmatched: "Salary data doesn't cover that season.",
  unknown_players: "Couldn't match those player names.",
  unknown_player: "Couldn't match those player names.",
};

export function toolFailureNote(reason: unknown, tool?: unknown): string | null {
  if (typeof reason !== "string" || !reason) return null;
  const known = AWARD_FAILURE_NOTES[reason] ?? SALARY_FAILURE_NOTES[reason];
  if (known) return known;
  if (typeof tool === "string" && SALARY_TOOLS.includes(tool)) {
    return "Salary data couldn't be read right now.";
  }
  return null;
}

export function capabilityLabel(capability: string): string {
  const key = String(capability || "");
  if (CAPABILITY_LABELS[key]) return CAPABILITY_LABELS[key];
  const words = sentenceCase(key);
  return words || "Data";
}

export function statLabel(outputId: string): string {
  const key = String(outputId || "").toUpperCase();
  if (key in STAT_LABELS) return STAT_LABELS[key];
  return sentenceCase(key);
}

export function subjectName(type: unknown, id: unknown): string {
  if (id === null || id === undefined || id === "") return "";
  const raw = String(id);
  if (typeof type === "string" && type.toLowerCase() === "team") {
    const upper = raw.toUpperCase();
    return TEAM_NAMES[upper] || raw;
  }
  if (/^\d+$/.test(raw)) return "";
  return raw;
}

export function gapMessage(kind: string): string {
  const key = String(kind || "");
  switch (key) {
    case "missing_evidence":
      return "No data covered this.";
    case "source_conflict":
      return "Sources disagreed on this.";
    case "unsupported_claim":
      return "The data did not back this.";
    case "execution_failure":
      return "The lookup failed.";
    case "synthesis_incomplete":
      return "This did not reach the answer.";
    case "judge_unavailable":
      return "Dime could not double-check this.";
    case "run_timeout":
      return "The run ran out of time.";
    case "":
      return "No reason given.";
    default:
      return sentenceCase(key) + ".";
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function allTables(ai: AiMessage): unknown[] {
  const out: unknown[] = [];
  const nodes = ai.nodes || {};
  for (const node of Object.values(nodes)) {
    if (!node || !Array.isArray(node.tables)) continue;
    out.push(...node.tables);
  }
  return out;
}

function originText(provenance: unknown): string {
  if (!isRecord(provenance)) return "";
  const p = provenance as EvidenceProvenance;
  const parts: string[] = [];
  if (p.capability) parts.push(capabilityLabel(String(p.capability)));
  if (p.season) parts.push(String(p.season) + " season");
  return parts.join(", ");
}

function statText(outputId: string, unit: unknown): string {
  if (typeof unit === "string" && unit && unit !== "unitless") return plainWords(unit);
  return statLabel(outputId);
}

function displayStat(outputId: string, unit: unknown, table: Record<string, unknown>): string {
  const name = table.display_name;
  if (typeof name === "string" && name.trim()) return name.trim();
  return statText(outputId, unit);
}

function displaySubject(table: Record<string, unknown>): string {
  const name = table.subject_display_name;
  if (typeof name === "string" && name.trim()) return name.trim();
  const resolved = subjectName(table.subject_type, table.subject_id);
  if (resolved) return resolved;
  const raw = table.subject_id;
  return raw === null || raw === undefined ? "" : String(raw);
}

function tableSource(table: unknown, index: number): EvidenceSource | null {
  if (!isRecord(table)) return null;
  const t = table as Record<string, unknown>;
  if (isRecord(t.provenance) || typeof t.output_id === "string") {
    const outputId = typeof t.output_id === "string" ? t.output_id : "";
    const rawValue = t.value !== undefined ? t.value : t.input_value;
    const value = rawValue === null || rawValue === undefined ? "" : String(rawValue);
    const asOf = asOfOf(t);
    return {
      key: "claim-" + index,
      index,
      subject: displaySubject(t),
      stat: displayStat(outputId, t.unit, t),
      value,
      origin: originText(t.provenance),
      outputId,
      subjectType: strField(t, "subject_type"),
      subjectId: strField(t, "subject_id"),
      grade: gradeClaim(gradeInputOf(t)),
      ...(asOf ? { asOf } : null),
    };
  }
  if (typeof t.tool === "string") {
    const note = evidenceNote(t.meta);
    return {
      key: "tool-" + index,
      index,
      subject: "",
      stat: capabilityLabel(t.tool),
      value: "",
      origin: originText(t.meta),
      ...(note ? { note } : null),
      outputId: "",
      subjectType: "",
      subjectId: "",
    };
  }
  return null;
}

export function contextPills(ai: AiMessage): string[] {
  const seasons = new Map<string, number>();
  const caps: string[] = [];
  const seenCaps = new Set<string>();
  for (const table of allTables(ai)) {
    if (!isRecord(table)) continue;
    const provenance = (table as Record<string, unknown>).provenance;
    if (!isRecord(provenance)) continue;
    const season = provenance.season;
    if (typeof season === "string" && season) {
      seasons.set(season, (seasons.get(season) || 0) + 1);
    }
    const capability = provenance.capability;
    if (typeof capability === "string" && capability) {
      const label = capabilityLabel(capability);
      if (!seenCaps.has(label)) {
        seenCaps.add(label);
        caps.push(label);
      }
    }
  }
  const pills: string[] = [];
  let topSeason = "";
  let topCount = 0;
  seasons.forEach((n, s) => {
    if (n > topCount) {
      topCount = n;
      topSeason = s;
    }
  });
  if (topSeason) pills.push(topSeason);
  pills.push(...caps.slice(0, 2));
  return pills;
}

export function evidenceSources(ai: AiMessage): EvidenceSource[] {
  const sources: EvidenceSource[] = [];
  allTables(ai).forEach((table, index) => {
    const source = tableSource(table, index);
    if (source) sources.push({ ...source, index: sources.length });
  });
  return sources;
}

function carryOf(ai: AiMessage): EvidenceCarry {
  return (ai.carry || {}) as EvidenceCarry;
}

function incompleteLabels(ai: AiMessage): string[] {
  const carry = carryOf(ai);
  const statuses = Array.isArray(carry.output_statuses) ? carry.output_statuses : [];
  const labels: string[] = [];
  statuses.forEach((status) => {
    if (!status || status.status === "complete") return;
    const outputId = typeof status.output_id === "string" ? status.output_id : "";
    const label = subjectName(status.subject_type, status.subject_id) || statLabel(outputId);
    labels.push(label || "a stat");
  });
  return labels;
}


function reasonText(ai: AiMessage): string {
  const carry = carryOf(ai);
  const gaps = Array.isArray(carry.gaps) ? carry.gaps : [];
  const raw = gaps.length ? gapMessage(gaps[0].kind || "") : "No reason given.";
  return raw.charAt(0).toLowerCase() + raw.slice(1);
}

export function unverifiedSummary(ai: AiMessage): string | null {
  const sources = evidenceSources(ai);
  const labels = incompleteLabels(ai);
  const carry = carryOf(ai);
  const gaps = Array.isArray(carry.gaps) ? carry.gaps : [];
  const statuses = Array.isArray(carry.output_statuses) ? carry.output_statuses : [];
  const signal = gaps.length > 0 || statuses.length > 0 || sources.length > 0;
  if (!signal) return null;
  if (labels.length === 0) {
    if (gaps.length === 0) return null;
    return "Dime couldn't check this answer; " + reasonText(ai);
  }
  const n = labels.length;
  return n === 1
    ? "1 number couldn't be traced to source data."
    : n + " numbers couldn't be traced to source data.";
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isStatValue(value: unknown): value is string {
  return typeof value === "string" && /^(?:\d{2,}(?:\.\d+)?|\d\.\d+)$/.test(value);
}

function isValueChar(ch: string | undefined): boolean {
  return ch !== undefined && "0123456789.-–".includes(ch);
}

function markValue(out: string, value: string): string {
  let from = 0;
  let result = "";
  for (;;) {
    const at = out.indexOf(value, from);
    if (at < 0) {
      result += out.slice(from);
      break;
    }
    if (isValueChar(out[at - 1]) || isValueChar(out[at + value.length])) {
      result += out.slice(from, at + 1);
      from = at + 1;
      continue;
    }
    result += out.slice(from, at) + value + "[?](#unverified)";
    from = at + value.length;
  }
  return result;
}

export function unverifiedValues(ai: AiMessage, admitted: string[]): string[] {
  const admittedSet = new Set(admitted);
  const carry = carryOf(ai);
  const statuses = Array.isArray(carry.output_statuses) ? carry.output_statuses : [];
  const values: string[] = [];
  statuses.forEach((status) => {
    if (!status || status.status === "complete") return;
    if (isStatValue(status.value) && !admittedSet.has(status.value)) values.push(status.value);
  });
  return [...new Set(values)].sort((a, b) => b.length - a.length);
}

export function withUnverifiedMarkers(text: string, unbacked: string[]): string {
  if (!text || unbacked.length === 0) return text;
  let out = text;
  unbacked.forEach((value) => {
    if (!isStatValue(value)) return;
    out = markValue(out, value);
  });
  return out;
}

export function withCitationMarkers(text: string, sources: EvidenceSource[]): string {
  if (!text || sources.length === 0) return text;
  const byValue = new Map<string, EvidenceSource[]>();
  sources.forEach((source) => {
    if (source.index >= SUPERSCRIPTS.length) return;
    if (!/^(?:\d{2,}(?:\.\d+)?|\d\.\d+)$/.test(source.value)) return;
    const list = byValue.get(source.value) || [];
    list.push(source);
    byValue.set(source.value, list);
  });
  let out = text;
  byValue.forEach((list, value) => {
    if (list.length !== 1) return;
    const rx = new RegExp("(?<![\\d.])" + escapeRegExp(value) + "(?!\\d|\\.\\d)", "g");
    const matches = out.match(rx);
    if (!matches || matches.length !== 1) return;
    const marker = "[" + SUPERSCRIPTS[list[0].index] + "](#cite-" + list[0].index + ")";
    out = out.replace(rx, value + marker);
  });
  return out;
}


export interface PiSource {
  ref: string;
  tool: string;
  label: string;
  rows: Record<string, unknown>[];
  units: Record<string, string>;
  args: Record<string, unknown>;
  data: unknown;
}

export function projectSourceLabel(source: Pick<PiSource, "tool" | "data">): string {
  const { tool, data } = source;
  if (tool !== "query_project_source" || !isRecord(data) || !Array.isArray(data.sources)) return "";
  return data.sources.flatMap(item => {
    if (!isRecord(item) || typeof item.title !== "string" || !item.title.trim()) return [];
    if (typeof item.revision !== "number" || !Number.isSafeInteger(item.revision) || item.revision < 1) return [];
    return [`${item.title.trim()} · v${item.revision}`];
  }).join(", ");
}

export function parsePiSources(raw: unknown): PiSource[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((record): PiSource[] => {
    if (!isRecord(record) || typeof record.ref !== "string" || typeof record.tool !== "string" ||
        !isRecord(record.response) || !Array.isArray(record.response.content)) return [];
    const text = record.response.content.find((item: unknown) => isRecord(item) && item.type === "text");
    if (!isRecord(text) || typeof text.text !== "string") return [];
    try {
      const data: unknown = JSON.parse(text.text);
      const rows = isRecord(data) && Array.isArray(data.rows) ? data.rows.filter(isRecord) : [];
      const meta = isRecord(data) && isRecord(data.meta) ? data.meta : {};
      const tables = Array.isArray(meta.tables) ? meta.tables.filter((table): table is string => typeof table === "string") : [];
      const units: Record<string, string> = {};
      if (isRecord(data) && isRecord(data.declared_column_semantics)) {
        for (const [column, semantics] of Object.entries(data.declared_column_semantics)) {
          if (isRecord(semantics) && typeof semantics.unit === "string") units[column] = semantics.unit;
        }
      }
      return [{ ref: record.ref, tool: record.tool, label: projectSourceLabel({ tool: record.tool, data }) || tables.join(", ") || record.tool, rows, units, args: isRecord(record.args) ? record.args : {}, data }];
    } catch { return [{ ref: record.ref, tool: record.tool, label: record.tool, rows: [], units: {}, args: isRecord(record.args) ? record.args : {}, data: text.text }]; }
  });
}

export interface AnchorSelector {
  ref: string;
  row: number;
  columns: string[];
}

export interface AnswerBlock {
  text: string;
  anchors: AnchorSelector[];
}

export interface AnswerSubmission {
  blocks: AnswerBlock[];
  omitted?: string[];
  followups?: string[];
}

function followUpLabels(text: string): string[] {
  if (!text.startsWith("[") || !text.endsWith("]")) return [text];
  try {
    const decoded: unknown = JSON.parse(text);
    return Array.isArray(decoded) && decoded.every(item => typeof item === "string") ? decoded : [text];
  } catch {
    return [text];
  }
}

export function parseFollowUps(value: unknown): string[] {
  const items = Array.isArray(value) ? value : [value];
  const suggestions = new Set<string>();
  for (const entry of items) {
    if (typeof entry !== "string") continue;
    const text = entry.trim();
    if (!text) continue;
    for (const label of followUpLabels(text)) {
      const suggestion = label.trim();
      if (suggestion) suggestions.add(suggestion);
      if (suggestions.size === 8) return [...suggestions];
    }
  }
  return [...suggestions];
}

export function parseAnswerSubmission(raw: unknown): AnswerSubmission | null {
  if (!isRecord(raw) || !Array.isArray(raw.blocks) || raw.blocks.length === 0) return null;
  const blocks: AnswerBlock[] = [];
  for (const item of raw.blocks) {
    if (!isRecord(item) || typeof item.text !== "string" || !item.text || !Array.isArray(item.anchors)) return null;
    const anchors: AnchorSelector[] = [];
    for (const a of item.anchors) {
      if (
        !isRecord(a) ||
        typeof a.ref !== "string" ||
        !a.ref ||
        typeof a.row !== "number" ||
        !Number.isInteger(a.row) ||
        a.row < 0 ||
        !Array.isArray(a.columns) ||
        a.columns.length === 0 ||
        !a.columns.every((c): c is string => typeof c === "string" && c.length > 0)
      ) {
        return null;
      }
      anchors.push({ ref: a.ref, row: a.row, columns: [...a.columns] });
    }
    blocks.push({ text: item.text, anchors });
  }
  const omitted = Array.isArray(raw.omitted)
    ? raw.omitted.filter((item): item is string => typeof item === "string" && item.length > 0)
    : [];
  const followups = parseFollowUps(raw.followups);
  return {
    blocks,
    ...(omitted.length > 0 ? { omitted } : {}),
    ...(followups.length > 0 ? { followups } : {}),
  };
}
