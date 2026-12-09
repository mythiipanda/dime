"use client";

import { useEffect, useRef, useState } from "react";
import { apiPath } from "@/lib/api";
import { BACKEND } from "@/lib/chat";
import type { CompsResponse } from "./history-shared";

export function historyApiUrl(path: string): string {
  return `${BACKEND}${apiPath(path)}`;
}

export function useHistoryResource<T extends { ok: boolean }>(
  url: string | null,
  errorLabel: string,
  onValue?: (value: T) => void,
): { data: T | null; error: string | null; loading: boolean; setData: (value: T | null) => void } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const onValueRef = useRef(onValue);
  onValueRef.current = onValue;
  useEffect(() => {
    if (!url) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(url)
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) throw new Error(errorLabel);
        return body as T;
      })
      .then((value) => {
        if (cancelled) return;
        if (!value || value.ok === false) {
          setError(errorLabel);
          setData(null);
        } else {
          setData(value);
          onValueRef.current?.(value);
        }
        setLoading(false);
      })
      .catch(() => {
        if (cancelled) return;
        setError(errorLabel);
        setData(null);
        setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [url, errorLabel]);
  return { data, error, loading, setData };
}

export function usePinShape(pin: { player: string; season: string } | null, pinDiffers: boolean) {
  const [pinZ, setPinZ] = useState<Record<string, number> | null>(null);
  const [pinId, setPinId] = useState<number | null>(null);
  useEffect(() => {
    if (!pin || !pinDiffers) {
      setPinZ(null);
      return;
    }
    let cancelled = false;
    fetch(historyApiUrl(`/history/era-comps?player=${encodeURIComponent(pin.player)}&season=${encodeURIComponent(pin.season)}&k=1`))
      .then(async (response) => {
        const body = await response.json().catch(() => null);
        if (!response.ok) return null;
        return body as CompsResponse;
      })
      .then((value) => {
        if (cancelled) return;
        setPinZ(value?.player?.z ?? null);
        const pid = (value?.player as { id?: number } | undefined)?.id;
        setPinId(typeof pid === "number" ? pid : null);
      })
      .catch(() => {
        if (!cancelled) setPinZ(null);
      });
    return () => {
      cancelled = true;
    };
  }, [pin, pinDiffers]);
  return { pinZ, pinId };
}

export function useHistoryUrlMirror(
  player: string,
  selectedSeason: string | null,
  pin: { player: string; season: string } | null,
  winStart: string,
  winEnd: string,
) {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    params.set("player", player);
    if (selectedSeason) params.set("season", selectedSeason);
    else params.delete("season");
    if (pin) {
      params.set("pin_player", pin.player);
      params.set("pin_season", pin.season);
    } else {
      params.delete("pin_player");
      params.delete("pin_season");
    }
    if (winStart || winEnd) params.set("window", `${winStart}..${winEnd}`);
    else params.delete("window");
    const url = `${window.location.pathname}?${params.toString()}`;
    window.history.replaceState(null, "", url);
  }, [player, selectedSeason, pin, winStart, winEnd]);
}

type PopstateActions = {
  setPin: (pin: { player: string; season: string } | null) => void;
  setWinStart: (value: string) => void;
  setWinEnd: (value: string) => void;
  setQuery: (value: string) => void;
  setPendingSeason: (value: { player: string; season: string } | null) => void;
  setPlayer: (value: string) => void;
  setSelectedSeason: (value: string) => void;
  clearComps: () => void;
};

export function useHistoryPopstate(player: string, selectedSeason: string | null, actions: PopstateActions) {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onPop = () => {
      const act = actions;
      const params = new URLSearchParams(window.location.search);
      const urlPlayer = params.get("player");
      const urlSeason = params.get("season");
      const pp = params.get("pin_player");
      const ps = params.get("pin_season");
      act.setPin(pp && ps ? { player: pp, season: ps } : null);
      const w = params.get("window")?.split("..") ?? [];
      act.setWinStart(w[0] ?? "");
      act.setWinEnd(w[1] ?? "");
      if (urlPlayer && urlPlayer !== player) {
        act.setQuery("");
        act.setPendingSeason(urlSeason ? { player: urlPlayer, season: urlSeason } : null);
        act.setPlayer(urlPlayer);
      } else if (urlSeason && urlSeason !== selectedSeason) {
        act.setSelectedSeason(urlSeason);
        act.clearComps();
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, [player, selectedSeason]);
}
