import type { CSSProperties } from "react";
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
