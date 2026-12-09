import { useState } from "react";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { playerInitials } from "@/lib/player-initials";
import { playerSlotColor } from "./compare-slots";

export function CompareHeadshot({ id, name, team, className, slotIndex }: { id: number; name: string; team: string; className: string; slotIndex?: number }) {
  const [failed, setFailed] = useState(false);
  const url = playerHeadshotUrl(id);
  const color = teamColor(team);
  const frameClass = `shrink-0 overflow-hidden rounded-lg border bg-inset ${className}`;
  if (!url || failed) {
    const slotColor = slotIndex != null ? playerSlotColor(slotIndex) : null;
    const fallbackStyle = slotColor
      ? { backgroundColor: `color-mix(in srgb, ${slotColor} 14%, transparent)`, borderColor: `color-mix(in srgb, ${slotColor} 45%, transparent)` }
      : color
        ? { backgroundColor: `${color}24`, borderColor: `${color}66` }
        : undefined;
    return (
      <span
        aria-hidden="true"
        className={`${frameClass} flex items-center justify-center border-line font-head text-meta font-bold leading-none text-ink`}
        style={fallbackStyle}
      >
        {playerInitials(name)}
      </span>
    );
  }
  return <img src={url} alt="" loading="lazy" width={104} height={76} className={`${frameClass} border-canvas object-cover object-top`} onError={() => setFailed(true)} />;
}
