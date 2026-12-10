import { useState } from "react";
import { playerHeadshotUrl } from "@/lib/team-colors";
import { avatarInitials } from "@/lib/player-initials";

export function Headshot({
  id,
  name,
  shape,
}: {
  id: number | undefined;
  name: string;
  shape: "row" | "chip";
}) {
  const url = id != null ? playerHeadshotUrl(id) : null;
  const [failed, setFailed] = useState(false);
  const box =
    shape === "row"
      ? "size-[22px] rounded-full"
      : "size-[18px] rounded-full";
  if (!url || failed) {
    const initials = avatarInitials(name);
    return (
      <span
        aria-hidden="true"
        className={`flex shrink-0 items-center justify-center bg-hover-2 font-bold text-ink-3 ${box}`}
        style={{
          fontSize: shape === "row" ? "9px" : "8px",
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
      width={shape === "row" ? 22 : 18}
      height={shape === "row" ? 22 : 18}
      className={`shrink-0 bg-hover-2 object-cover ${box}`}
      onError={() => setFailed(true)}
    />
  );
}
