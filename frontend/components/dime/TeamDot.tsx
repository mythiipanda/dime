import { cn } from "@/lib/utils";
import { teamColor } from "../../lib/team-colors";

export function TeamDot({ team, className }: { team: string | null | undefined; className?: string }) {
  const color = teamColor(team);
  if (!color) return null;
  return <span aria-hidden="true" className={cn("inline-block size-2 shrink-0 rounded-full", className)} style={{ backgroundColor: color, boxShadow: "0 0 0 1px color-mix(in srgb, var(--ink) 38%, transparent)" }} />;
}
