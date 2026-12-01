"use client";

import { useEffect, useRef, useState } from "react";
import ArtifactShotChart from "../dime/ArtifactShotChart";
import { BACKEND } from "../../lib/chat";
import type { ShotZone } from "../../lib/dime-data";
import { Button } from "../ds/Button";
import { SegmentedControl } from "../ds/SegmentedControl";
import { TextField } from "../ds/TextField";

type ChartResponse = {
  ok?: boolean;
  error?: string;
  note?: string;
  season?: string;
  playoffs?: boolean;
  opponent?: string | null;
  scope?: { player?: string; team?: string };
  zones?: Array<ShotZone & { delta_pp?: number | null }>;
  meta?: { source?: string; season?: string; shots_scanned?: number; data_note?: string };
};

const empty: ChartResponse = { zones: [] };

export function ShotsExplorer({ season, seasons = [], initialPlayer = "" }: { season: string; seasons?: string[]; initialPlayer?: string }) {
  const [scope, setScope] = useState<"player" | "team">("player");
  const [subject, setSubject] = useState(initialPlayer);
  const [selectedSeason, setSelectedSeason] = useState(season);
  const [gameType, setGameType] = useState<"regular" | "playoffs">("regular");
  const [opponent, setOpponent] = useState("");
  const [result, setResult] = useState<ChartResponse>(empty);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const requestSeq = useRef(0);

  useEffect(() => {
    setSelectedSeason(season);
  }, [season]);

  const load = async () => {
    const seq = ++requestSeq.current;
    setBusy(true);
    setError("");
    setResult(empty);
    try {
      const query = new URLSearchParams({ season: selectedSeason });
      if (scope === "player") query.set("player", subject.trim());
      else query.set("team", subject.trim());
      if (gameType === "playoffs") query.set("playoffs", "true");
      if (opponent.trim()) query.set("opponent", opponent.trim());
      const response = await fetch(`${BACKEND}/api/shots/chart?${query.toString()}`);
      const payload = await response.json() as ChartResponse;
      if (!response.ok || payload.ok === false) throw new Error(String(payload.error || `Shot chart unavailable (HTTP ${response.status}).`));
      if (seq !== requestSeq.current) return;
      setResult({
        ...payload,
        zones: (payload.zones || []).map((zone) => ({ ...zone, delta: zone.delta ?? zone.delta_pp ?? undefined })),
      });
    } catch (failure) {
      const message = failure instanceof TypeError ? "Could not reach the analyst backend. Check that it is running, then retry." : failure instanceof Error ? failure.message : "Could not load the shot chart.";
      if (seq === requestSeq.current) setError(message);
    } finally {
      if (seq === requestSeq.current) setBusy(false);
    }
  };

  const zones = result.zones || [];
  const subjectName = result.scope?.player || result.scope?.team || subject.trim() || "selected subject";
  const resultSeason = result.season || result.meta?.season || selectedSeason;
  const resultOpponent = result.opponent || "";
  const dataNote = result.meta?.data_note || "";
  return (
    <section className="mt-7 border-t border-line pt-5" aria-label="Spatial shot analytics">
      <h3 className="text-[14px] font-medium">Spatial shot analytics</h3>
      <p className="mt-2 text-[12px] text-ink-3">
        Warehouse-backed zone accuracy, attempts and same-season league deltas for one player or team.
      </p>
      <form onSubmit={(event) => { event.preventDefault(); void load(); }} className="my-4 flex flex-wrap items-end gap-2">
        <SegmentedControl
          options={["player", "team"] as const}
          value={scope}
          onChange={setScope}
          label="Shot chart scope"
          labels={{ player: "Player", team: "Team" }}
        />
        <label className="flex min-w-[190px] flex-1 flex-col gap-1">
          <span className="ds-field-label">{scope === "player" ? "Player" : "Team"}</span>
          <TextField
            aria-label={scope === "player" ? "Player name" : "Team name"}
            placeholder={scope === "player" ? "Shai Gilgeous-Alexander" : "Thunder or OKC"}
            value={subject}
            onChange={(event) => setSubject(event.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="ds-field-label">Season</span>
          {seasons.length ? (
            <select aria-label="Shot chart season" value={selectedSeason} onChange={(event) => setSelectedSeason(event.target.value)} className="ds-field">
              {seasons.map((value) => <option key={value} value={value}>{value}</option>)}
            </select>
          ) : (
            <TextField aria-label="Shot chart season" value={selectedSeason} onChange={(event) => setSelectedSeason(event.target.value)} className="w-24" />
          )}
        </label>
        <label className="flex flex-col gap-1">
          <span className="ds-field-label">Game type</span>
          <select aria-label="Shot chart game type" value={gameType} onChange={(event) => setGameType(event.target.value as "regular" | "playoffs")} className="ds-field">
            <option value="regular">Regular season</option>
            <option value="playoffs">Playoffs</option>
          </select>
        </label>
        <label className="flex min-w-[130px] flex-col gap-1">
          <span className="ds-field-label">Opponent</span>
          <TextField aria-label="Opponent filter" placeholder="Optional" value={opponent} onChange={(event) => setOpponent(event.target.value)} />
        </label>
        <Button type="submit" size="sm" disabled={busy || !subject.trim() || !selectedSeason}>{busy ? "Loading…" : "Load chart"}</Button>
      </form>
      {error && <p role="alert" className="text-[12px] text-red">{error}</p>}
      {zones.length > 0 && (
        <div className="rounded-xl border border-line bg-surface">
          <div className="border-b border-line px-4 py-3">
            <h4 className="text-[13px] font-medium text-ink">{subjectName}</h4>
            <p className="mt-0.5 text-[12px] text-ink-3">
              {resultSeason} · {result.playoffs ? "playoffs" : "regular season"}{resultOpponent ? ` · vs ${resultOpponent}` : ""} · {zones.reduce((sum, zone) => sum + zone.att, 0)} attempts
            </p>
          </div>
          <ArtifactShotChart zones={zones} footnote={`Source: ${result.meta?.source || "warehouse silver_shots"}. League baseline uses the same season, game type and region.${dataNote ? ` ${dataNote}` : ""}`} />
        </div>
      )}
      {!busy && !error && result.ok && zones.length === 0 && <p className="text-[12px] text-ink-3">{result.note || "No shots matched these filters."}</p>}
    </section>
  );
}
