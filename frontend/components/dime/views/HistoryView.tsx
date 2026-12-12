"use client";

import { useEffect, useState } from "react";
import { resolvePlayers } from "@/lib/api";
import type { ViewContext } from "@/lib/view-context";
import { historyApiUrl, useHistoryPopstate, useHistoryResource, useHistoryUrlMirror, usePinShape } from "./history-data";
import type { CareerResponse, CompsResponse } from "./history-shared";
import { CareerSection } from "./history-career";
import { EraCompsSection } from "./history-comps";
import { EraLeaderboard } from "./history-leaderboard";

function peakSeasonOf(rows: NonNullable<CareerResponse["rows"]>): string | null {
  let best: string | null = null;
  let bestValue = -Infinity;
  for (const key of ["raptor", "pts"] as const) {
    for (const row of rows) {
      const value = row[key];
      if (value != null && value > bestValue) {
        bestValue = value;
        best = row.season;
      }
    }
    if (best) return best;
  }
  return null;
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
      setSelectedSeason(pending ?? peakSeasonOf(value?.rows ?? []));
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

  const peakSeason = peakSeasonOf(career?.rows ?? []);

  return (
    <div className="w-full">
      <div className="mx-auto w-full max-w-[1180px] px-4 py-6 sm:px-8">
        <CareerSection
          player={player}
          career={career}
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
              const arcSeasons = [...(career?.rows ?? [])].reverse().map((row) => row.season).filter(Boolean);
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
