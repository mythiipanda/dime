import { useState } from "react";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { playerInitials } from "@/lib/player-initials";
import { playerSlotColor } from "./compare-slots";

export function CompareHeadshot({ id, name, team, className, slotIndex }: { id: number; name: string; team: string; className: string; slotIndex?: number }) {
  const [failed, setFailed] = useState(false);
  const url = playerHeadshotUrl(id);
  const color = teamColor(team);
  const slotColor = slotIndex != null ? playerSlotColor(slotIndex) : null;
  const wash = slotColor ?? color;
  const washStyle = wash ? { backgroundColor: `color-mix(in srgb, ${wash} 16%, var(--inset))` } : undefined;
  const frameStyle = slotColor ? { ...washStyle, outline: `1px solid color-mix(in srgb, ${slotColor} 68%, transparent)`, outlineOffset: "-1px" } : washStyle;
  const frameClass = `shrink-0 overflow-hidden bg-inset ${className}`;
  if (!url || failed) {
    return (
      <span
        aria-hidden="true"
        className={`${frameClass} flex items-center justify-center font-head text-meta font-bold leading-none text-ink`}
        style={frameStyle}
      >
        {playerInitials(name)}
      </span>
    );
  }
  return <img src={url} alt="" loading="lazy" width={104} height={76} className={`${frameClass} object-cover object-top`} style={frameStyle} onError={() => setFailed(true)} />;
}
