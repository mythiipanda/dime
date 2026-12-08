type FallbackSpec = { table: string; nameCol?: string; teamCol?: string; seasonCol?: string; seasonText?: boolean; seasonDash?: boolean; idCol?: string; orderCol?: string };
export const TOOL_FALLBACK_TABLE: Record<string, FallbackSpec> = {};
{
    const playerSeasons: FallbackSpec = { table: "silver_hist_player_seasons", nameCol: "player_name", teamCol: "team_abbreviation", seasonCol: "season", idCol: "player_id", orderCol: "season" };
    for (const t of ["get_scouting_report", "get_percentiles", "get_comps", "get_player_report", "get_player_evaluation", "get_player_intel", "get_player_ratings", "get_player_rankings", "get_season_averages", "get_career_arc", "get_career_totals", "get_compare", "get_splits", "get_situational_splits", "get_roster_fit", "get_young_player_usage", "get_award_race", "get_award_results", "get_risers", "get_player_risers", "get_leaderboard_deltas", "get_leaders", "get_historical_leaders", "get_rookie_leaders", "get_clutch_stats", "get_clutch", "get_last_x", "get_trend", "get_streaks", "get_head_to_head", "get_competitive_ratings", "get_debate_card", "get_matchup_brief", "get_opponent_scout", "get_scout_pack", "get_finder", "get_wpa_leaders", "get_hustle_boards", "get_team_leaders"])
        TOOL_FALLBACK_TABLE[t] = playerSeasons;
    const teamSeasons: FallbackSpec = { table: "silver_hist_team_seasons", teamCol: "team_name", seasonCol: "season", orderCol: "season" };
    for (const t of ["get_team_compare", "get_team_season_summary", "get_team_hub", "get_standings", "get_standings_deep", "get_team_splits", "get_team_trajectory", "get_team_daily_brief"])
        TOOL_FALLBACK_TABLE[t] = teamSeasons;
    const draftBoard: FallbackSpec = { table: "silver_draft_boards", nameCol: "PLAYER_NAME", seasonCol: "_season", seasonText: true, orderCol: "\"ORDER\"" };
    for (const t of ["get_draft_board", "get_draft_model", "get_prospect", "get_combine"])
        TOOL_FALLBACK_TABLE[t] = draftBoard;
    TOOL_FALLBACK_TABLE["get_draft_capital"] = { table: "silver_future_picks", teamCol: "ORIG_TEAM", seasonCol: "DRAFT_YEAR" };
    TOOL_FALLBACK_TABLE["get_draft_history"] = { table: "silver_hist_draft", nameCol: "PLAYER_NAME", teamCol: "TEAM_ABBREVIATION", seasonCol: "SEASON", idCol: "PERSON_ID" };
    TOOL_FALLBACK_TABLE["get_raptor_history"] = { table: "silver_raptor_player", nameCol: "PLAYER_NAME", seasonCol: "SEASON", seasonDash: true, idCol: "PLAYER_ID", orderCol: "SEASON" };
    const rapm: FallbackSpec = { table: "silver_rapm", nameCol: "name", seasonCol: "_season", seasonDash: true, idCol: "player_id", orderCol: "_season" };
    for (const t of ["get_rapm", "get_rapm_prior", "get_impact_rank", "get_impact_estimate"])
        TOOL_FALLBACK_TABLE[t] = rapm;
}

export const FALLBACK_LIMIT = 25;

function escapeSqlLiteral(value: string): string {
    return value.replace(/'/g, "''");
}

function escapeLikePattern(value: string): string {
    return value.replace(/\\/g, "\\\\").replace(/%/g, "\\%").replace(/_/g, "\\_");
}

function fallbackWhere(spec: FallbackSpec, toolArgs: unknown): string[] {
    const args = (toolArgs && typeof toolArgs === "object" ? toolArgs : {}) as Record<string, unknown>;
    const parts: string[] = [];
    for (const [key, raw] of Object.entries(args)) {
        const k = key.toLowerCase();
        if (typeof raw === "number" && (k === "player_id" || k === "person_id")) {
            if (spec.idCol)
                parts.push(`${spec.idCol} = ${Math.trunc(raw)}`);
            continue;
        }
        if (typeof raw !== "string" || !raw.trim())
            continue;
        const v = escapeLikePattern(escapeSqlLiteral(raw.trim()));
        if (spec.nameCol && /player.*name|^name$|^player$/.test(k))
            parts.push(`${spec.nameCol} ILIKE '%${v}%' ESCAPE '\\'`);
        else if (spec.teamCol && /team(_(abbreviation|name|abbr))?$|^team$/.test(k))
            parts.push(`${spec.teamCol} ILIKE '%${v}%' ESCAPE '\\'`);
        else if (spec.seasonCol && /season|draft_year|^year$/.test(k)) {
            const m = escapeSqlLiteral(raw.trim()).match(/^(\d{4})(?:-(\d{2}))?/);
            if (m) {
                const end = m[2] ? Number(m[1]) + 1 : Number(m[1]);
                if (spec.seasonDash)
                    parts.push(`${spec.seasonCol} = '${end - 1}-${String(end % 100).padStart(2, "0")}'`);
                else
                    parts.push(spec.seasonText ? `${spec.seasonCol} = '${end}'` : `${spec.seasonCol} = ${end}`);
            }
        }
    }
    return parts;
}

export function fallbackSql(spec: FallbackSpec, toolArgs: unknown): string | null {
    const parts = fallbackWhere(spec, toolArgs);
    if (parts.length === 0)
        return null;
    return `SELECT * FROM ${spec.table} WHERE ${parts.join(" AND ")}${spec.orderCol ? ` ORDER BY ${spec.orderCol} DESC` : ""} LIMIT ${FALLBACK_LIMIT}`;
}
