import { useState } from "react";
import { playerHeadshotUrl } from "@/lib/team-colors";

function fallbackHeadshotUrl(playerId: number): string {
  return `https://ak-static.cms.nba.com/wp-content/uploads/headshots/nba/latest/260x190/${playerId}.png`;
}

export function Headshot({
  id,
  shape,
}: {
  id: number | undefined;
  shape: "row" | "chip";
}) {
  const primary = id != null ? playerHeadshotUrl(id) : null;
  const sources = primary && id != null ? [primary, fallbackHeadshotUrl(id)] : [];
  const [sourceIndex, setSourceIndex] = useState(0);
  if (sources.length === 0 || sourceIndex >= sources.length) return null;
  const box = shape === "row" ? "size-7 rounded-full" : "size-5 rounded-full @max-[24rem]:hidden";
  return (
    <img
      key={sources[sourceIndex]}
      src={sources[sourceIndex]}
      alt=""
      loading="lazy"
      width={shape === "row" ? 22 : 18}
      height={shape === "row" ? 22 : 18}
      className={`shrink-0 bg-hover-2 object-cover ${box}`}
      onError={() => setSourceIndex((index) => index + 1)}
    />
  );
}
