"use client";

import { useEffect, useState } from "react";
import { resolvePlayers } from "@/lib/api";
import type { ViewContext } from "@/lib/view-context";
import { useToolSelection } from "@/components/shell/ToolAgent";
import { historyApiUrl, useHistoryPopstate, useHistoryResource, useHistoryUrlMirror, usePinShape } from "./history-data";
import type { ArcSeason, CareerResponse, CompsResponse } from "./history-shared";
import { careerPeak, careerSeasonDetails } from "./history-shared";
import { CareerSection } from "./history-career";
import { EraCompsSection } from "./history-comps";
import { EraLeaderboard } from "./history-leaderboard";

export function uniqueCareerRows(rows: ArcSeason[]): ArcSeason[] {
  const bySeason = new Map<string, ArcSeason>();
  for (const row of rows) {
    if (!row.season) continue;
    const existing = bySeason.get(row.season);
    if (!existing || (existing.source !== "current" && row.source === "current")) bySeason.set(row.season, row);
  }
  return [...bySeason.values()];
}

export default function HistoryView({ onAsk }: { onAsk?: (text: string, context?: ViewContext) => void }) {
  const initialParams = typeof window !== "undefined" ? new URLSearchParams(window.location.search) : null;
  const initialPlayer = initialParams?.get("player") || "Jayson Tatum";
  const [player, setPlayer] = useState(initialPlayer);
  const [resolvedPlayerId, setResolvedPlayerId] = useState<number | null>(null);
  const [selectedSeason, setSelectedSeason] = useState<string | null>(null);
  const [pendingSeason, setPendingSeason] = useState<{ player: string; season: string } | null>(() => {
    const season = initialParams?.get("season");
    return season ? { player: initialPlayer, season } : null;
  });
  const [selectedComp, setSelectedComp] = useState(0);
  const [pin, setPin] = useState<{ player: string; season: string } | null>(() => {
    const pp = initialParams?.get("pin_player");
    const ps = initialParams?.get("pin_season");
    return pp && ps ? { player: pp, season: ps } : null;
  });
  const [winStart, setWinStart] = useState<string>(() => initialParams?.get("window")?.split("..")[0] ?? "");
  const [winEnd, setWinEnd] = useState<string>(() => initialParams?.get("window")?.split("..")[1] ?? "");

  const windowParams = `${winStart ? `&start=${encodeURIComponent(winStart)}` : ""}${winEnd ? `&end=${encodeURIComponent(winEnd)}` : ""}`;
  const compsUrl = !selectedSeason || !player
    ? null
    : historyApiUrl(`/history/era-comps?player=${encodeURIComponent(player)}&season=${encodeURIComponent(selectedSeason)}&k=12${windowParams}`);
  const { data: comps, error: compsError, loading: compsLoading, setData: setComps } = useHistoryResource<CompsResponse>(
    compsUrl,
    "Era comps unavailable",
    () => setSelectedComp(0),
  );
  const { data: career, error: careerError, loading: careerLoading } = useHistoryResource<CareerResponse>(
    player ? historyApiUrl(`/history/career?player=${encodeURIComponent(player)}`) : null,
    "Career arc unavailable",
    (value) => {
      const pending = pendingSeason?.player === player ? pendingSeason.season : null;
      setSelectedSeason(pending ?? careerPeak(uniqueCareerRows(value?.rows ?? []))?.season ?? null);
      setPendingSeason(null);
      setComps(null);
    },
  );

  useEffect(() => {
    if (!player) return;
    let cancelled = false;
    resolvePlayers(player, 1).then((hits) => {
      if (!cancelled) setResolvedPlayerId(hits[0]?.id ?? null);
    });
    return () => {
      cancelled = true;
    };
  }, [player]);

  useHistoryUrlMirror(player, selectedSeason, pin, winStart, winEnd);

  const walkTo = (name: string, season: string) => {
    if (typeof window !== "undefined") {
      const params = new URLSearchParams(window.location.search);
      params.set("player", name);
      params.set("season", season);
      window.history.pushState(null, "", `${window.location.pathname}?${params.toString()}`);
    }
    setPendingSeason({ player: name, season });
    setPlayer(name);
  };

  useHistoryPopstate(player, selectedSeason, {
    setPin,
    setWinStart,
    setWinEnd,
    setPendingSeason,
    setPlayer,
    setSelectedSeason,
    clearComps: () => setComps(null),
  });

  const pinDiffers = pin != null && (pin.player !== player || pin.season !== selectedSeason);
  const { pinZ, pinId } = usePinShape(pin, pinDiffers);

  const careerRows = uniqueCareerRows(career?.rows ?? []);
  const selected = careerRows.find(row => row.season === selectedSeason);
  const viewCareer = career ? { ...career, rows: careerRows } : career;
  const peakSeason = careerPeak(careerRows)?.season ?? null;
  const match = !compsLoading && comps?.qualified !== false ? comps?.rows?.[selectedComp] : undefined;
  const displayName = (career?.player_name ?? career?.meta?.player ?? player).slice(0, 100);
  const comparison = pinDiffers && pin && pinZ
    ? { player: pin.player.slice(0, 100), season: pin.season.slice(0, 12), pinned: true }
    : match ? { player: match.PLAYER.slice(0, 100), season: match.season, similarity: match.similarity } : undefined;
  useToolSelection(career && !careerLoading ? {
    kind: "career_arc", summary: `${displayName} career arc${selectedSeason ? `, ${selectedSeason.slice(0, 12)}` : ""}`,
    entities: {
      player: displayName, player_id: career.player_id ?? career.meta?.player_id, season: selectedSeason?.slice(0, 12),
      ...careerSeasonDetails(selected),
      peak_season: peakSeason, comparison, start: winStart.slice(0, 12) || undefined, end: winEnd.slice(0, 12) || undefined,
    },
  } : undefined);

  return (
    <div className="w-full">
      <div className="mx-auto w-full max-w-[1180px] px-4 py-6 sm:px-8">
        <h1 className="sr-only">{player ? `${player} career history` : "Career history"}</h1>
        <CareerSection
          player={player}
          career={viewCareer}
          careerLoading={careerLoading}
          careerError={careerError}
          resolvedPlayerId={resolvedPlayerId}
          selectedSeason={selectedSeason}
          onSelectSeason={setSelectedSeason}
          onAsk={onAsk}
          onPlayer={setPlayer}
        />

        {selectedSeason && (
          <EraCompsSection
            player={player}
            season={selectedSeason}
            seasonOptions={(() => {
              const arcSeasons = [...careerRows].reverse().map((row) => row.season).filter(Boolean);
              const seasons = arcSeasons.includes(selectedSeason) ? arcSeasons : [selectedSeason, ...arcSeasons];
              return seasons.map((value) => ({ value, label: value }));
            })()}
            comps={comps}
            compsLoading={compsLoading}
            compsError={compsError}
            pin={pin}
            pinDiffers={pinDiffers}
            pinZ={pinZ}
            pinId={pinId}
            selectedComp={selectedComp}
            onSelectComp={setSelectedComp}
            onPinChange={setPin}
            walkTo={walkTo}
            onSelectSeason={setSelectedSeason}
            winStart={winStart}
            winEnd={winEnd}
            onWinStartChange={setWinStart}
            onWinEndChange={setWinEnd}
            onAsk={onAsk}
          />
        )}

        <EraLeaderboard
          key={player}
          player={career?.meta?.player ?? player}
          playerId={resolvedPlayerId ?? career?.meta?.player_id ?? null}
          tieSeason={selectedSeason ?? peakSeason}
        />
      </div>
    </div>
  );
}
