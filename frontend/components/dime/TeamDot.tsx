import { teamColor } from "../../lib/team-colors";

export function TeamDot({ team, className }: { team: string | null | undefined; className?: string }) {
  const color = teamColor(team);
  if (!color) return null;
  return <span aria-hidden="true" className={`inline-block size-2 shrink-0 rounded-full${className ? ` ${className}` : ""}`} style={{ backgroundColor: color }} />;
}
