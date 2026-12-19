"use client";

import { useEffect, useRef, useState } from "react";
import { CheckIcon, CopyIcon, ChartBarIcon, TargetIcon, TableIcon, ArrowsLeftRightIcon, ChartScatterIcon, UserIcon, UsersIcon, FileTextIcon, ScalesIcon, WalletIcon, ClockCounterClockwiseIcon, NotebookIcon, type Icon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { Surface } from "@/components/ds/Panel";
import { freshDateLabel } from "@/lib/freshness";
import { hasMachineIdentifier, humanizeProvenanceText, humanizeSourceName } from "@/lib/provenance";
import type { DimeProvenance } from "@/lib/dime-stream";

const SOURCE_LABELS: Record<string, string> = {
  silver_boxscores: "Player game logs",
  silver_schedule: "League schedule",
  silver_lineups: "Lineup data",
  silver_team_ratings: "Team ratings",
  silver_players: "Player profiles",
  tracking_feed: "Tracking feed",
  silver_rapm: "RAPM ratings",
  silver_rapm_prior: "RAPM priors",
  silver_bbref_awards: "NBA awards",
  silver_combine: "Draft combine",
  silver_rosters: "Team rosters",
  silver_stints: "Lineup stints",
  silver_playoff_gamelogs: "Playoff logs",
  silver_gamelogs: "Game logs",
  get_rapm: "RAPM model",
  get_game_prediction: "Game simulation",
  get_wpa_leaders: "WPA leaderboard",
  get_comps: "Player comps",
  get_lineup_stats: "Lineup ratings",
  get_lineup_on_off: "Unit on/off splits",
  get_win_prob: "Win probability",
  get_on_off: "On/off splits",
  get_shot_zones: "Shot zones",
  get_four_factors: "Four factors",
  get_clutch_stats: "Clutch stats",
  get_competitive_ratings: "Competitive ratings",
  get_hustle: "Hustle stats",
  get_injuries: "Injury report",
  get_award_results: "Award voting",
  get_award_race: "Award races",
  get_last_x: "Recent games",
  get_player_report: "Player report",
  get_team_hub: "Team hub",
  get_briefing: "League briefing",
  get_watchlist: "Watchlist",
  get_standings: "Standings",
  get_rest: "Rest splits",
  get_team_trajectory: "Team trajectory",
  get_ratings: "Team ratings",
  get_rookie_leaders: "Rookie leaderboard",
  get_cap_ledger: "Salary cap and apron",
  get_leaders: "Statistical leaders",
  get_lineup_leaders: "Lineup net rating",
  get_playoffs: "Playoff results",
  get_team_leaders: "Team leaders",
  get_team_compare: "Team comparison",
  get_elo_standings: "Elo standings",
  get_draft_board: "Draft board",
  get_combine: "Combine testing",
  get_young_player_usage: "Young player usage",
  get_contract_value: "Contract value",
  get_salary_history: "Salary history",
  get_trade_check: "Trade check",
  get_trade_value: "Trade value",
  get_situational_splits: "Situational splits",
  get_playoff_sim: "Playoff simulation",
  get_playoff_team_ratings: "Playoff ratings",
  get_player_risers: "Player form trends",
  get_standings_deep: "Deep standings",
  get_warehouse_freshness: "Warehouse freshness",
  get_finder: "Historical finder",
  get_draft_model: "Draft model",
  get_leaderboard_deltas: "Leaderboard deltas",
  get_player_ratings: "Player ratings",
  get_risers: "Team risers",
  get_team_four_factors: "Team four factors",
  get_streaks: "Streaks",
  get_playtype_profile: "Synergy Play Types",
  get_defensive_matchups: "Defensive Tracking",
  get_head_to_head: "Head-to-head",
  get_lineup_matchup_matrix: "Lineup matrix",
  get_transactions: "Transactions",
  get_wowy: "WOWY splits",
  get_shot_compare: "Shot compare",
  get_raptor_history: "RAPTOR history",
  get_season_series: "Season series",
  get_team_game_log: "Team game log",
  get_zone_deltas: "Zone deltas",
  search_shots: "Shot search",
  get_stint_timeline: "Stint timeline",
  get_possession_log: "Possession log",
  get_elo: "Elo ratings",
  get_team_shot_zones: "Team shot zones",
  get_historical_leaders: "Historical leaders",
  get_today: "Today slate",
  get_morning_briefing: "Morning briefing",
  get_tracking_profile: "Tracking profile",
  get_rest_advantage: "Rest advantage",
  get_rapm_prior: "RAPM prior",
  search_game_logs: "Game log search",
  get_rarity_events: "Rarity events",
  get_dataset: "Data engine",
  get_dataset_freshness: "Data freshness",
  get_career_arc: "Career arc",
  run_python: "Custom calculation",
  get_matchup_preview: "Matchup preview",
  get_matchup_splits: "Matchup splits",
  get_regression_check: "Regression check",
  get_scout_pack: "Scout pack",
  get_rotation_check: "Rotation check",
  get_injury_impact: "Injury impact",
  get_matchup_brief: "Matchup brief",
  get_games_on_date: "Games on date",
  get_lineups: "Team lineups",
  get_splits: "Player splits",
  get_recap: "Game recap",
  get_scouting_report: "Scouting report",
};

export const KIND_ICONS: Record<string, Icon> = {
  chart: ChartBarIcon,
  histogram: ChartBarIcon,
  shot_chart: TargetIcon,
  table: TableIcon,
  compare: ArrowsLeftRightIcon,
  scatter: ChartScatterIcon,
  timeline: ClockCounterClockwiseIcon,
  player_card: UserIcon,
  team_card: UsersIcon,
  memo: FileTextIcon,
  trade_verdict: ScalesIcon,
  cap_summary: WalletIcon,
  report_link: FileTextIcon,
  notebook_link: NotebookIcon,
};

function sourceLabel(source?: string) {
  if (!source || source === "source not declared") return null;
  const parts = source.split(/\s*[·,]\s+/).map((part) => part.trim()).filter(Boolean);
  for (const part of parts) {
    const known = SOURCE_LABELS[part] ?? SOURCE_LABELS[part.toLowerCase()];
    if (known) return known;
  }
  for (const part of parts) {
    if (hasMachineIdentifier(part)) return humanizeSourceName(part);
  }
  if (parts[0]?.toLowerCase() === "dime warehouse") return "Dime warehouse";
  return humanizeProvenanceText(source.trim());
}

function provenanceValues(provenance: DimeProvenance, key: "asOf" | "warehouseId"): string[] {
  const read = (entry: DimeProvenance) => {
    const raw = entry as DimeProvenance & { warehouse_id?: string };
    return key === "asOf" ? entry.asOf ?? entry.as_of : entry.warehouseId ?? raw.warehouse_id;
  };
  const values = new Set<string>();
  const direct = read(provenance)?.trim();
  if (direct) values.add(direct);
  for (const evidence of provenance.evidence ?? []) {
    const value = read(evidence.provenance)?.trim();
    if (value) values.add(value);
  }
  return [...values];
}

function warehouseRevisionLabel(value: string): string {
  if (/^multiple warehouse revisions$/i.test(value)) return "multiple revisions";
  if (/^[a-f0-9]{16,}$/i.test(value)) return `r${value.slice(0, 7)}`;
  return value.replace(/^warehouse[:\s]+/i, "");
}

export function artifactFreshness(provenance?: DimeProvenance): { label: string | null; title: string } {
  if (!provenance) return { label: null, title: "The source does not report how fresh this data is" };
  const asOfValues = provenanceValues(provenance, "asOf");
  const warehouseValues = provenanceValues(provenance, "warehouseId");
  const parts: string[] = [];
  const titleParts: string[] = [];
  if (asOfValues.length > 0) {
    const value = asOfValues.length === 1 ? freshDateLabel(asOfValues[0]) ?? asOfValues[0] : "multiple snapshots";
    parts.push(`as of ${value}`);
    titleParts.push(`As of: ${asOfValues.join(", ")}`);
  }
  if (warehouseValues.length > 0) {
    const value = warehouseValues.length === 1 ? warehouseRevisionLabel(warehouseValues[0]) : "multiple revisions";
    parts.push(`warehouse ${value}`);
    titleParts.push(`Warehouse: ${warehouseValues.join(", ")}`);
  }
  if (parts.length === 0) return { label: null, title: "The source does not report how fresh this data is" };
  return { label: parts.join(", "), title: titleParts.join("\n") };
}

export default function ArtifactShell({
  title,
  kind,
  source,
  provenance,
  copyText,
  actions,
  footer,
  children,
}: {
  title: string;
  kind?: string;
  source?: string;
  provenance?: DimeProvenance;
  copyText?: string;
  actions?: React.ReactNode;
  footer?: React.ReactNode;
  delay?: number;
  children: React.ReactNode;
}) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);
  const label = sourceLabel(source);
  const freshness = artifactFreshness(provenance);
  const metadata = [label, freshness.label].filter(Boolean).join(", ");
  const KindIcon = kind ? KIND_ICONS[kind] : undefined;

  const copy = async () => {
    setError(false);
    setCopied(false);
    try {
      await navigator.clipboard.writeText(copyText ?? title);
    } catch {
      setError(true);
      return;
    }
    setCopied(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setCopied(false), 1600);
  };

  return (
    <Surface className="artifact-shell-flat group relative min-w-0 overflow-hidden">
      <header className="flex flex-wrap items-start justify-between gap-2 px-3 py-2.5">
        <div className="min-w-0 flex-1 max-sm:basis-full">
          <h3 className="flex items-center gap-1.5 break-words text-ui font-semibold tracking-tight text-ink">{KindIcon ? <KindIcon size={14} aria-hidden="true" className="shrink-0 text-ink-3" /> : null}{title}</h3>
          {metadata ? <p className="mt-0.5 break-words text-meta text-ink-3" title={freshness.title}>{metadata}</p> : null}
        </div>
        <div className="artifact-actions flex items-center gap-0.5">{actions}<Button size="icon" variant="quiet" aria-label={copied ? "Copied" : copyText ? "Copy data" : "Copy"} title={copied ? "Copied" : copyText ? "Copy data" : "Copy"} onClick={copy}>{copied ? <CheckIcon size={14} aria-hidden="true" /> : <CopyIcon size={14} aria-hidden="true" />}</Button></div>
      </header>
      <div className="min-w-0 pb-1">{children}</div>
      {footer ? <div className="flex justify-end px-3 pb-2">{footer}</div> : null}
      <p role="status" className={error ? "px-3 pb-2 text-meta text-red" : "sr-only"}>{error ? "Could not copy the data. Select it and copy it manually." : copied ? "Data copied." : ""}</p>
    </Surface>
  );
}
