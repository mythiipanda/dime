import type { CSSProperties } from "react";
import { isTeamAbbr } from "@/lib/teams";
import { cn } from "@/lib/utils";
import { liftTeamColor, teamColor } from "../../lib/team-colors";

export function TeamDot({ team, className }: { team: string | null | undefined; className?: string }) {
  const color = teamColor(team);
  if (!color) return null;
  const style = {
    "--team-dot": color,
    "--team-dot-dark": liftTeamColor(color),
    boxShadow: "0 0 0 1px color-mix(in srgb, var(--ink) 38%, transparent)",
  } as CSSProperties;
  return <span aria-hidden="true" className={cn("inline-block size-2 shrink-0 rounded-full bg-[var(--team-dot)] dark:bg-[var(--team-dot-dark)]", className)} style={style} />;
}

export function TeamMark({ team, className }: { team: string; className?: string }) {
  const abbr = team.trim().toUpperCase();
  if (!isTeamAbbr(abbr)) return <TeamDot team={team} className={className} />;
  return <img alt="" src={`/teams/${abbr}.webp`} width={40} height={40} className={cn("inline-block size-10 shrink-0 object-contain", className)} />;
}
