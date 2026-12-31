import { useEffect, useState } from "react";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { playerInitials } from "@/lib/player-initials";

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
  const source = id != null ? playerHeadshotUrl(id) : null;
  const [loaded, setLoaded] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    setLoaded(false);
    setFailed(false);
  }, [id]);
  const color = teamColor(team);
  const sizing = shape === "row" ? "size-7" : "size-5 @max-[24rem]:hidden before:content-[attr(data-initials)]";
  const initials = name && !loaded ? playerInitials(name) : "";
  return (
    <span
      aria-hidden="true"
      data-initials={shape === "chip" ? initials : undefined}
      className={`relative inline-flex shrink-0 select-none items-center justify-center overflow-hidden rounded-full font-head font-bold leading-none tracking-[0.02em] ${sizing}`}
      style={{
        fontSize: shape === "row" ? 10 : 8,
        backgroundColor: color ? `color-mix(in srgb, ${color} 20%, var(--inset))` : "var(--inset)",
        color: color ? `color-mix(in srgb, ${color} 45%, var(--ink))` : "var(--ink-2)",
      }}
    >
      {shape === "row" && initials}
      {source && !failed ? (
        <img
          key={source}
          src={source}
          alt=""
          loading="lazy"
          className="absolute inset-0 size-full object-cover"
          onLoad={() => setLoaded(true)}
          onError={() => {
            setLoaded(false);
            setFailed(true);
          }}
        />
      ) : null}
    </span>
  );
}
