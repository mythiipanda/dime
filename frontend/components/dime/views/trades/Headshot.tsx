import { useState } from "react";
import { teamColor, playerHeadshotUrl } from "@/lib/team-colors";
import { avatarInitials } from "@/lib/player-initials";

export function Headshot({
  id,
  name,
  team,
  shape,
}: {
  id: number | undefined;
  name: string;
  team: string;
  shape: "row" | "chip";
}) {
  const url = id != null ? playerHeadshotUrl(id) : null;
  const [failed, setFailed] = useState(false);
  const color = teamColor(team);
  const box =
    shape === "row"
      ? "h-[22px] w-[30px] rounded-[4px]"
      : "size-[18px] rounded-full";
  if (!url || failed) {
    const initials = avatarInitials(name);
    return (
      <span
        aria-hidden="true"
        className={`flex shrink-0 items-center justify-center font-bold ${box}`}
        style={{
          fontSize: shape === "row" ? "9px" : "8px",
          backgroundColor: color
            ? `color-mix(in srgb, ${color} 22%, transparent)`
            : undefined,
          color: color
            ? `color-mix(in srgb, ${color} 55%, var(--ink))`
            : undefined,
        }}
      >
        {initials}
      </span>
    );
  }
  return (
    <img
      src={url}
      alt=""
      loading="lazy"
      width={shape === "row" ? 30 : 20}
      height={shape === "row" ? 22 : 20}
      className={`shrink-0 bg-inset object-cover object-top ${box}`}
      onError={() => setFailed(true)}
    />
  );
}
