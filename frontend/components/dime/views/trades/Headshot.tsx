import { useEffect, useState } from "react";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { playerInitials } from "@/lib/player-initials";

function fallbackHeadshotUrl(playerId: number): string {
  return `https://ak-static.cms.nba.com/wp-content/uploads/headshots/nba/latest/260x190/${playerId}.png`;
}

export function Headshot({
  id,
  name,
  team,
  shape,
}: {
  id: number | undefined;
  name?: string;
  team?: string;
  shape: "row" | "chip";
}) {
  const primary = id != null ? playerHeadshotUrl(id) : null;
  const sources = primary && id != null ? [primary, fallbackHeadshotUrl(id)] : [];
  const [sourceIndex, setSourceIndex] = useState(0);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    setSourceIndex(0);
    setLoaded(false);
  }, [id]);
  const exhausted = sources.length === 0 || sourceIndex >= sources.length;
  const color = teamColor(team);
  const sizing = shape === "row" ? "size-7" : "size-5 @max-[24rem]:hidden";
  return (
    <span
      aria-hidden="true"
      className={`relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-head font-bold leading-none tracking-[0.02em] ${sizing}`}
      style={{
        fontSize: shape === "row" ? 10 : 8,
        backgroundColor: color ? `color-mix(in srgb, ${color} 20%, var(--inset))` : "var(--inset)",
        color: color ? `color-mix(in srgb, ${color} 45%, var(--ink))` : "var(--ink-2)",
      }}
    >
      {name && !loaded ? playerInitials(name) : ""}
      {!exhausted ? (
        <img
          key={sources[sourceIndex]}
          src={sources[sourceIndex]}
          alt=""
          loading="lazy"
          className="absolute inset-0 size-full object-cover"
          onLoad={() => setLoaded(true)}
          onError={() => {
            setLoaded(false);
            setSourceIndex((index) => index + 1);
          }}
        />
      ) : null}
    </span>
  );
}
