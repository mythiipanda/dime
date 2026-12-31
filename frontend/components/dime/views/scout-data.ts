import { useEffect, useState } from "react";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import { initialTeamParam, NBA_TEAM_ABBRS } from "@/lib/open-in-view";

export type Section = { source?: string; error?: string | null; rows?: unknown; note?: string; as_of?: string };
export type PackTeam = {
  abbrev?: string; record?: string; net_rating?: number | null; net_rank?: number | null;
  off_rating?: number | null; def_rating?: number | null;
  injury_count?: number | null;
  top_lineups?: { PLUS_MINUS?: number | null; MIN?: number | null; SAMPLE_TIER?: string | null }[];
};
export type Dossier = {
  season?: string;
  edge?: string | null; error?: string;
  pack?: { team?: PackTeam; opponent?: PackTeam };
  sections?: Record<string, Section>;
  provenance?: { warehouse_id?: string; sources?: { section?: string; table?: string; as_of?: string; note?: string }[] };
};
export type FormGame = { date: string; matchup: string; wl: string; pts: number | null; opp_pts: number | null };
export type ShotZone = { zone: string; fga: number; share: number; fg_pct: number };
export type LineupRow = { group: string; min: number; plus_minus: number; w: number; l: number; sample: string | null };
export type RotationPlayer = { PLAYER?: unknown; PLAYER_ID?: unknown; MPG?: unknown; PPG?: unknown; DIFF?: unknown; floorprint?: unknown; floorprint_offense?: unknown; floorprint_defense?: unknown; floorprint_box?: unknown; floorprint_lineup?: unknown; lineup_reliability?: unknown; lineup_component_source?: unknown };
type FactorRows = { offense: Record<string, number | null>; defense: Record<string, number | null> };
type FormRows = { last10_record?: string; games?: FormGame[]; avg_pts?: number; avg_opp_pts?: number };
type H2HRows = { record?: string; games?: FormGame[] };
type RotationRows = { tiers?: { core?: RotationPlayer[]; bench?: RotationPlayer[]; fringe?: RotationPlayer[] } };

function validLineupRow(row: LineupRow | undefined): row is LineupRow {
  return Boolean(row) && typeof row?.group === "string" && row.group.trim().length > 0 && Number.isFinite(row.min) && Number.isFinite(row.plus_minus);
}

function validFormGame(game: FormGame | undefined): game is FormGame {
  return Boolean(game) && typeof game?.matchup === "string";
}

function validGames<T extends { games?: FormGame[] } | undefined>(rows: T): T {
  if (!rows) return rows;
  return { ...rows, games: (rows.games ?? []).filter(validFormGame) };
}

export function readScoutModel(data: Dossier) {
  const sections = data.sections ?? {};
  const rotation = sections.rotation?.rows as RotationRows | undefined;
  const tiers = rotation?.tiers;
  return {
    data,
    sections,
    form: validGames(sections.recent_form?.rows as FormRows | undefined),
    factors: sections.four_factors?.rows as FactorRows | undefined,
    zones: ((sections.shot_profile?.rows as ShotZone[] | undefined) ?? []).filter((zone) => zone && typeof zone.zone === "string"),
    lineups: ((sections.top_lineups?.rows as LineupRow[] | undefined) ?? []).filter(validLineupRow),
    rotationPlayers: [...(tiers?.core ?? []), ...(tiers?.bench ?? []), ...(tiers?.fringe ?? [])],
    rotationTiers: {
      core: tiers?.core ?? [],
      bench: tiers?.bench ?? [],
      fringe: tiers?.fringe ?? [],
    },
    injuries: (sections.injuries?.rows as Record<string, unknown>[] | undefined) ?? [],
    h2h: validGames(sections.head_to_head?.rows as H2HRows | undefined),
  };
}

export type ScoutModel = ReturnType<typeof readScoutModel>;

export type ScoutFailure = { message: string; network: boolean; at: number };

export function useScoutDossier() {
  const [team, setTeam] = useState(() => initialTeamParam() ?? "BOS");
  const [opponent, setOpponent] = useState(() => {
    const requested = typeof window !== "undefined" && new URLSearchParams(window.location.search).get("opponent");
    if (requested && requested !== team && NBA_TEAM_ABBRS.includes(requested)) return requested;
    return team === "NYK" ? "BOS" : "NYK";
  });
  const [completed, setCompleted] = useState<{ data: Dossier; team: string; opponent: string } | null>(null);
  const [error, setError] = useState<ScoutFailure | null>(null);
  const [loading, setLoading] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const url = new URL(window.location.href);
    url.searchParams.set("team", team);
    url.searchParams.set("opponent", opponent);
    if (url.href !== window.location.href) window.history.replaceState(window.history.state, "", url);
  }, [team, opponent]);

  useEffect(() => {
    if (!team || !opponent || team === opponent) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    async function load() {
      try {
        const response = await fetch(`${BACKEND}${apiPath(`/scout-dossier?team=${encodeURIComponent(team)}&opponent=${encodeURIComponent(opponent)}`)}`);
        const value = await response.json().catch(() => null) as Dossier | null;
        if (!response.ok) throw new Error(value?.error || "the report service returned an error");
        if (cancelled) return;
        if (value) setCompleted({ data: value, team, opponent });
        else setError({ message: "the report service returned no data", network: false, at: Date.now() });
      } catch (err) {
        if (cancelled) return;
        if (err instanceof TypeError) setError({ message: "the report service could not be reached", network: true, at: Date.now() });
        else setError({ message: err instanceof Error ? err.message : "the report service returned no data", network: false, at: Date.now() });
      }
      if (!cancelled) setLoading(false);
    }
    void load();
    return () => {
      cancelled = true;
    };
  }, [team, opponent, attempt]);

  function changeTeam(nextTeam: string) {
    setTeam(nextTeam);
    if (nextTeam === opponent) setOpponent(team);
  }

  function changeOpponent(nextOpponent: string) {
    setOpponent(nextOpponent);
    if (nextOpponent === team) setTeam(opponent);
  }

  return {
    team,
    opponent,
    data: completed?.data ?? null,
    shownTeam: completed?.team ?? team,
    shownOpponent: completed?.opponent ?? opponent,
    error,
    loading,
    changeTeam,
    changeOpponent,
    retry: () => setAttempt((current) => current + 1),
  };
}
