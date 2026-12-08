"use client";

import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadCapDraft, syncCapDraft } from "@/lib/cap-draft";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { BACKEND } from "@/lib/chat";
import { apiPath } from "@/lib/api";
import type { CapSheetResponse } from "@/lib/capsheet-fixture";
import { initialTeamParam } from "@/lib/open-in-view";
import { NBA_TEAM_ABBRS } from "@/lib/teams";
import { Skeleton } from "@/components/ds/Skeleton";
import { Button } from "@/components/ds/Button";
import { TextField } from "@/components/ds/TextField";
import { mintObject, shareLink as objectShareLink } from "@/lib/objects-client";
import { MintedLink, copyToClipboard } from "@/components/dime/MintedLink";
import { fetchProjection, formatMoney, type ProjectionResponse, type ProjectionSeason } from "@/lib/planner";
import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { pruneGroups, type MoveGroupsMap } from "@/lib/move-groups";
import { exactnessLabel } from "@/lib/contract-labels";
import ScenarioMoveList from "@/components/dime/ScenarioMoveList";
import { OverflowMenu, OverflowMenuItem } from "@/components/ds/OverflowMenu";
import { ChevronDown, Plus } from "lucide-react";
import { DataBarScale, type DataBarDomain } from "@/components/ds/DataBar";
import { playerInitials } from "@/lib/player-initials";

const TEAMS = NBA_TEAM_ABBRS;

const BASE_SEASON = "2026-27";
const EXCEPTIONS = ["cap_room", "ntmle", "tmle", "bae", "room_exception", "minimum", "bird"] as const;

const EXCEPTION_LABELS: Record<string, string> = {
  cap_room: "cap room",
  ntmle: "non-taxpayer MLE",
  tmle: "taxpayer MLE",
  bae: "bi-annual exception",
  room_exception: "room exception",
  minimum: "minimum exception",
  bird: "Bird rights",
};

function exceptionLabel(exception: string): string {
  return EXCEPTION_LABELS[exception] ?? exception.replace(/_/g, " ");
}

function hardCapLabel(hardCap: string): string {
  const normalized = hardCap.replace(/_/g, " ");
  if (normalized === "first apron" || normalized === "apron 1") return "first apron";
  if (normalized === "second apron" || normalized === "apron 2") return "second apron";
  return normalized;
}

function PlayerIdentity({ name, team, playerIds }: { name: string; team: string; playerIds: Record<string, number> }) {
  const headshot = playerHeadshotUrl(playerIds[name.trim().toLowerCase()]);
  const color = teamColor(team);
  return (
    <span className="flex min-w-0 items-center gap-2">
      <span
        className="relative flex h-[20px] w-[27px] shrink-0 items-center justify-center overflow-hidden rounded bg-surface-2"
        style={color ? { backgroundColor: `color-mix(in srgb, ${color} 20%, var(--surface-2))` } : undefined}
        aria-hidden="true"
      >
        <span className="text-[9px] font-bold tracking-[0.02em] text-ink-2">{playerInitials(name)}</span>
        {headshot ? (
          <img
            src={headshot}
            alt=""
            loading="lazy"
            width={27}
            height={20}
            className="absolute inset-0 h-full w-full object-cover object-top"
            onError={(e) => {
              (e.target as HTMLImageElement).style.display = "none";
            }}
          />
        ) : null}
      </span>
      <span className="min-w-0 truncate">{name}</span>
    </span>
  );
}

const clampPercent = (value: number) => Math.min(100, Math.max(0, value));

const LINE_TICKS = [
  { key: "cap" as const, name: "cap" },
  { key: "tax" as const, name: "tax" },
  { key: "apron1" as const, name: "apron 1" },
  { key: "apron2" as const, name: "apron 2" },
];

type TickLabel = { key: string; name: string; value: number; pct: number; center: number; width: number; row: number };

type TickInput = { key: string; name: string; value: number; pct: number };

const LABEL_ROW_HEIGHT = 17;
const LABEL_CONNECTOR_HEIGHT = 8;
const LABEL_EDGE_PX = 4;
const LABEL_MIN_GAP_PX = 10;
const LABEL_SPREAD_GAP_PX = 24;

function estimatedTickWidth(tick: TickInput): number {
  return `${tick.name} ${formatMoney(tick.value)}`.length * 6.9 + 8;
}

function fallbackTickLayout(items: (TickInput & { width: number; ideal: number })[], px: number): TickLabel[] {
  const rowRightEdge: number[] = [];
  return items.map((tick) => {
    const alignRight = tick.ideal - tick.width >= LABEL_EDGE_PX;
    const left = alignRight ? tick.ideal - tick.width : tick.ideal;
    const right = alignRight ? tick.ideal : tick.ideal + tick.width;
    let row = rowRightEdge.findIndex((edge) => left >= edge + LABEL_MIN_GAP_PX);
    if (row === -1) {
      row = rowRightEdge.length;
      rowRightEdge.push(0);
    }
    rowRightEdge[row] = right;
    return { ...tick, center: left + tick.width / 2, row };
  });
}

function layoutTickLabels(ticks: TickInput[], widthPx: number): TickLabel[] {
  const px = widthPx > 0 ? widthPx : 800;
  const items = ticks.map((tick) => ({ ...tick, width: estimatedTickWidth(tick), ideal: (tick.pct / 100) * px }));
  if (items.length === 0) return [];
  const totalWidth = items.reduce((sum, tick) => sum + tick.width, 0);
  const availableGap = items.length > 1 ? (px - LABEL_EDGE_PX * 2 - totalWidth) / (items.length - 1) : LABEL_SPREAD_GAP_PX;
  if (availableGap < LABEL_MIN_GAP_PX) return fallbackTickLayout(items, px);
  const gap = Math.min(LABEL_SPREAD_GAP_PX, availableGap);
  const chainWidth = totalWidth + gap * (items.length - 1);
  const idealMiddle = items.reduce((sum, tick) => sum + tick.ideal, 0) / items.length;
  const minLeft = LABEL_EDGE_PX;
  const maxLeft = Math.max(minLeft, px - LABEL_EDGE_PX - chainWidth);
  let left = Math.min(maxLeft, Math.max(minLeft, idealMiddle - chainWidth / 2));
  return items.map((tick) => {
    const center = left + tick.width / 2;
    left += tick.width + gap;
    return { ...tick, center, row: 0 };
  });
}

function PayrollThresholdBar({ block, domain, className = "" }: { block: ProjectionSeason; domain: DataBarDomain; className?: string }) {
  const railRef = useRef<HTMLSpanElement>(null);
  const [railWidth, setRailWidth] = useState(0);
  useEffect(() => {
    const el = railRef.current;
    if (!el) return;
    setRailWidth(el.clientWidth);
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => setRailWidth(el.clientWidth));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const lines = block.lines;
  if (!lines) return null;
  const span = domain[1] - domain[0];
  if (!Number.isFinite(span) || span <= 0) return null;
  const pos = (value: number) => clampPercent(((value - domain[0]) / span) * 100);
  const payPos = pos(block.pay_after);
  const inkWidth = payPos;
  const capPos = pos(lines.cap);
  const violation = Boolean(block.hard_cap_violation) || block.pay_after > lines.apron2;
  const overCapWidth = Math.max(0, inkWidth - capPos);
  const underCapWidth = inkWidth - overCapWidth;
  const overageColor = violation ? "var(--red)" : "var(--orange)";
  const ticks = LINE_TICKS.map((tick) => ({ ...tick, value: lines[tick.key] }))
    .filter((tick) => Number.isFinite(tick.value))
    .sort((a, b) => a.value - b.value)
    .map((tick) => ({ ...tick, pct: pos(tick.value) }));
  const labels = layoutTickLabels(ticks, railWidth);
  const labelRows = labels.length > 0 ? Math.max(...labels.map((label) => label.row)) + 1 : 0;
  const labelAreaHeight = labelRows * LABEL_ROW_HEIGHT;
  const annotationHeight = labelAreaHeight > 0 ? labelAreaHeight + LABEL_CONNECTOR_HEIGHT : LABEL_ROW_HEIGHT;
  const tickX = (label: TickLabel) => (label.pct / 100) * (railWidth > 0 ? railWidth : 800);
  const renderLabel = (label: TickLabel) => (
    <span
      key={label.key}
      className="absolute flex items-baseline gap-1.5 whitespace-nowrap"
      style={{
        left: label.center,
        top: label.row * LABEL_ROW_HEIGHT,
        transform: "translateX(-50%)",
      }}
    >
      <span className="font-semibold text-ink-2">{label.name}{" "}</span>
      <span className="font-bold tabular-nums text-ink">{formatMoney(label.value)}</span>
    </span>
  );
  return (
    <div className={`flex min-w-0 flex-col ${className}`}>
      <span className="relative mb-1.5 block text-ui leading-none" style={{ height: annotationHeight }}>
        {labels.length > 0 && (
          <svg aria-hidden="true" className="absolute inset-0 h-full w-full overflow-visible">
            {labels.map((label) => {
              const startY = label.row * LABEL_ROW_HEIGHT + 14;
              const endY = annotationHeight + 5;
              const elbowY = Math.max(startY + 3, endY - 7);
              const target = tickX(label);
              const steep = Math.abs(target - label.center) < 2;
              return (
                <polyline
                  key={label.key}
                  points={
                    steep
                      ? `${label.center},${startY} ${target},${endY}`
                      : `${label.center},${startY} ${label.center},${elbowY} ${target},${endY}`
                  }
                  fill="none"
                  stroke="var(--ink-3)"
                  strokeOpacity="0.45"
                  strokeWidth="1"
                />
              );
            })}
          </svg>
        )}
        {labels.map((label) => renderLabel(label))}
      </span>
      <span
        ref={railRef}
        className="relative block h-2 bg-inset"
        role="meter"
        aria-label={`${block.season} payroll of ${formatMoney(block.pay_after)} against the ${formatMoney(lines.cap)} salary cap, ${formatMoney(lines.tax)} tax line, ${formatMoney(lines.apron1)} first apron and ${formatMoney(lines.apron2)} second apron on a shared scale of $0 to ${formatMoney(domain[1])}`}
        aria-valuemin={domain[0]}
        aria-valuemax={domain[1]}
        aria-valuenow={Math.min(domain[1], Math.max(domain[0], block.pay_after))}
      >
        {underCapWidth > 0 && (
          <span
            className="absolute inset-y-0 left-0"
            style={{
              width: `${underCapWidth}%`,
              backgroundColor: `color-mix(in srgb, var(--ink) 70%, transparent)`,
            }}
          />
        )}
        {overCapWidth > 0 && (
          <span
            className="absolute inset-y-0"
            style={{
              left: `${capPos}%`,
              width: `${overCapWidth}%`,
              backgroundColor: `color-mix(in srgb, ${overageColor} 75%, transparent)`,
            }}
          />
        )}
        {ticks.map((tick) => (
          <span key={tick.key} className="absolute -inset-y-[3px] w-[2px] -translate-x-1/2 bg-ink-2" style={{ left: `${pos(tick.value)}%` }} />
        ))}
        {inkWidth > 0 && (
          <span className="absolute -inset-y-[3px] w-[3px] -translate-x-1/2 bg-ink" style={{ left: `${inkWidth}%` }} />
        )}
      </span>
    </div>
  );
}

function BeyondCoverageContinuation({ blocks }: { blocks: ProjectionSeason[] }) {
  const disclosures = [...new Set(blocks.map((block) => block.coverage_disclosure).filter((d): d is string => Boolean(d)))];
  return (
    <div
      className="col-span-full flex min-h-8 w-fit max-w-full flex-wrap items-center gap-x-4 gap-y-1 rounded-[var(--radius-control)] border border-dashed border-line/70 px-3 py-1.5"
      title={disclosures.join("\n") || undefined}
    >
      <span className="text-meta font-semibold text-ink-3">Beyond coverage</span>
      <span className="flex items-center divide-x divide-line/70">
        {blocks.map((block) => (
          <span key={block.season} className="flex items-baseline gap-2 whitespace-nowrap px-3 tabular-nums first:pl-0 last:pr-0">
            <span className="text-meta font-semibold text-ink-3">{block.season}</span>
            <span className="text-ui font-semibold text-ink">{formatMoney(block.pay_after)}</span>
          </span>
        ))}
      </span>
      <span className="text-meta text-ink-3">Line math unavailable beyond projection coverage</span>
    </div>
  );
}

function SeasonSummary({ block, domain, separator }: { block: ProjectionSeason; domain: DataBarDomain; separator?: boolean }) {
  const over = (block.cap_room ?? 0) < 0;
  const violation = Boolean(block.hard_cap_violation) || (block.lines != null && block.pay_after > block.lines.apron2);
  const leftBoundary = separator ? "border-t border-line/70 pt-3" : "";
  const railBoundary = separator ? "pt-3 md:border-t md:border-line/70" : "";
  return (
    <Fragment>
      <div className={`min-w-0 ${leftBoundary}`}>
        <div className="flex flex-wrap items-baseline gap-x-2.5">
          <p className="font-head text-title font-bold tracking-tight tabular-nums text-ink">{formatMoney(block.pay_after)}</p>
          <h2 className="text-ui font-semibold text-ink-2">
            {block.season}
            {block.lines_projected ? <span className="font-normal text-ink-3"> · projected</span> : null}
          </h2>
        </div>
        <p className={`mt-0.5 whitespace-nowrap text-ui font-semibold tabular-nums ${violation ? "text-red" : over ? "text-orange" : "text-ink-2"}`}>
          {over ? `${formatMoney(Math.abs(block.cap_room ?? 0))} over the cap` : `${formatMoney(block.cap_room ?? 0)} room`}
        </p>
        <div className="mt-1.5 flex flex-wrap gap-1">
          {block.hard_cap && <span className="rounded bg-orange-tint px-1.5 py-0.5 text-meta font-bold text-orange">hard-capped at the {hardCapLabel(block.hard_cap)}</span>}
          {(block.exception_usage ?? []).map((ex) => (
            <span key={ex} className="rounded bg-surface-2 px-1.5 py-0.5 text-meta font-bold text-ink-2">
              {exceptionLabel(ex)}
            </span>
          ))}
          {(block.trade_exceptions ?? []).map((tpe, i) => (
            <span key={`tpe-${i}`} title={tpe.note} className={`rounded px-1.5 py-0.5 text-meta font-bold ${tpe.status === "active" ? "bg-surface-2 text-ink-2" : "bg-surface-2/50 text-ink-3 line-through"}`}>
              TPE ${(tpe.amount / 1_000_000).toFixed(1)}M · {exactnessLabel(tpe.exactness)}
            </span>
          ))}
        </div>
        {block.hard_cap_violation && <p className="mt-1.5 text-meta leading-[1.5] text-red">{block.hard_cap_violation}</p>}
        {(block.ordering_notes ?? []).map((note, i) => (
          <p key={i} className="mt-1.5 text-meta leading-[1.5] text-orange dark:text-orange">
            {note}
          </p>
        ))}
      </div>
      <PayrollThresholdBar block={block} domain={domain} className={railBoundary} />
    </Fragment>
  );
}

function moveLabel(move: ScenarioMove): string {
  if (move.label) return move.label;
  if (move.kind === "waive") return `Waive ${move.player ?? ""}${move.stretch ? " (stretch)" : ""}`.trim();
  if (move.kind === "option_decision") return `${move.exercise ? "Exercise" : "Decline"} option · ${move.player ?? ""}`;
  if (move.kind === "extend") return `Extend ${move.player ?? ""} · ${move.years ?? 1}yr`;
  if (move.kind === "renounce") return `Renounce ${move.player ?? ""} · cap hold released`;
  if (move.kind === "signing") return `Sign ${move.player ?? move.label ?? "free agent"}`;
  if (move.kind === "trade_out") return `Trade out ${move.player ?? ""}`;
  if (move.kind === "trade_in") return `Trade in ${move.player ?? ""}`;
  return move.kind;
}

const actionButton = "rounded px-1.5 py-0.5 text-meta font-bold text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink";

export default function PlannerView() {
  const [team, setTeam] = useState(() => initialTeamParam() ?? "BOS");
  const [moves, setMoves] = useState<ScenarioMove[]>([]);
  const [projection, setProjection] = useState<ProjectionResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const projectSeq = useRef(0);
  const [hydratedTeam, setHydratedTeam] = useState<string | null>(null);
  const [signName, setSignName] = useState("");
  const [signAmount, setSignAmount] = useState("");
  const [signYears, setSignYears] = useState("1");
  const [signException, setSignException] = useState<string>("cap_room");
  const [extendTarget, setExtendTarget] = useState<string | null>(null);
  const [extendAmount, setExtendAmount] = useState("");
  const [extendYears, setExtendYears] = useState("1");
  const [syncFailed, setSyncFailed] = useState(false);
  const [groups, setGroups] = useState<MoveGroupsMap>({});
  const [playerIds, setPlayerIds] = useState<Record<string, number>>({});
  const [share, setShare] = useState<{ phase: "idle" } | { phase: "minting" } | { phase: "minted"; link: string; copied: boolean; moves: ScenarioMove[] } | { phase: "error" }>({ phase: "idle" });

  const project = useCallback(async (teamCode: string, scenarioMoves: ScenarioMove[], refresh = false) => {
    const seq = ++projectSeq.current;
    const result = await fetchProjection(teamCode, BASE_SEASON, scenarioMoves);
    if (seq !== projectSeq.current) return;
    if (result === null && refresh) {
      setRefreshFailed(true);
      setRefreshing(false);
      return;
    }
    setProjection(result);
    setFailed(result === null);
    setRefreshFailed(false);
    setLoading(false);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("team") === team) return;
    url.searchParams.set("team", team);
    window.history.replaceState(null, "", url);
  }, [team]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setRefreshing(false);
    setRefreshFailed(false);
    setFailed(false);
    setProjection(null);
    projectSeq.current += 1;
    void (async () => {
      const draft = await loadCapDraft(team, BASE_SEASON).catch(() => null);
      const scenarioMoves = draft?.moves ?? [];
      if (draft?.groups) setGroups(draft.groups);
      if (cancelled) return;
      setMoves(scenarioMoves);
      setHydratedTeam(team);
      await project(team, scenarioMoves);
    })();
    return () => {
      cancelled = true;
    };
  }, [team, project, attempt]);

  useEffect(() => {
    let cancelled = false;
    void fetch(`${BACKEND}${apiPath(`/cap/sheet?team=${encodeURIComponent(team)}&season=${BASE_SEASON}`)}`)
      .then(async (response) => {
        const body = (await response.json().catch(() => null)) as CapSheetResponse | null;
        if (cancelled || !body || body.ok === false || !Array.isArray(body.players)) return;
        const ids: Record<string, number> = {};
        for (const player of body.players) {
          if (player.player_id != null) ids[player.player.trim().toLowerCase()] = player.player_id;
        }
        setPlayerIds(ids);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [team]);

  const applyMoves = useCallback(
    (next: ScenarioMove[]) => {
      setMoves(next);
      setSyncFailed(false);
      const liveGroups = pruneGroups(next, groups);
      if (liveGroups !== groups) setGroups(liveGroups);
      void syncCapDraft(team, BASE_SEASON, next, liveGroups).then((ok) => setSyncFailed(!ok));
      setRefreshFailed(false);
      setRefreshing(true);
      void project(team, next, true);
    },
    [team, project, groups],
  );

  const addMove = useCallback(
    (move: ScenarioMove) => {
      applyMoves([...moves, move]);
    },
    [moves, applyMoves],
  );

  function mintShare() {
    if (moves.length === 0 || share.phase === "minting") return;
    setShare({ phase: "minting" });
    mintObject("cap_scenario", `${team} planner scenario · ${BASE_SEASON}`, {
      team,
      season: BASE_SEASON,
      moves,
      groups: pruneGroups(moves, groups),
    })
      .then((created) =>
        setShare({
          phase: "minted",
          link: objectShareLink(created.read_token),
          copied: false,
          moves,
        }),
      )
      .catch(() => setShare({ phase: "error" }));
  }

  function copyShare(link: string) {
    copyToClipboard(link, () => setShare((current) => (current.phase === "minted" ? { ...current, copied: true } : current)));
  }

  const grid = useMemo(() => {
    if (!projection) return null;
    const seasons = projection.seasons;
    const names = new Map<string, string>();
    for (const block of seasons) for (const row of block.players) if (!names.has(row.player)) names.set(row.player, row.player);
    const rows = [...names.keys()]
      .map((player) => ({
        player,
        cells: seasons.map((block) => {
          const hit = block.players.find((p) => p.player === player);
          return hit ? { salary: hit.salary, option: hit.option } : null;
        }),
      }))
      .sort((a, b) => {
        const aFirst = a.cells[0]?.salary ?? 0;
        const bFirst = b.cells[0]?.salary ?? 0;
        if (aFirst !== bFirst) return bFirst - aFirst;
        const aMax = Math.max(0, ...a.cells.map((cell) => cell?.salary ?? 0));
        const bMax = Math.max(0, ...b.cells.map((cell) => cell?.salary ?? 0));
        if (aMax !== bMax) return bMax - aMax;
        return a.player.localeCompare(b.player);
      });
    return { seasons, rows };
  }, [projection]);

  const payrollScaleRawMax = projection
    ? Math.max(
        1,
        ...projection.seasons.map((season) => season.pay_after),
        ...projection.seasons.flatMap((season) => season.lines ? [season.lines.apron2] : []),
      )
    : 1;
  const payrollScaleMax = Math.max(25_000_000, Math.ceil(payrollScaleRawMax / 25_000_000) * 25_000_000);
  const payrollScaleDomain = [0, payrollScaleMax] as const;
  const coveredSeasons = projection?.seasons.filter((block) => block.lines != null) ?? [];
  const beyondCoverageSeasons = projection?.seasons.filter((block) => block.lines == null) ?? [];
  const editing = hydratedTeam === team;
  const signingAmount = Number(signAmount) * 1_000_000;
  const canAddSigning = signName.trim().length > 0 && Number.isFinite(signingAmount) && signingAmount > 0;
  const extensionAmount = Number(extendAmount) * 1_000_000;
  const canAddExtension = Boolean(extendTarget) && Number.isFinite(extensionAmount) && extensionAmount > 0;

  const submitSigning = () => {
    const amount = signingAmount;
    if (!canAddSigning) return;
    const years = Math.max(1, Math.min(4, Number(signYears) || 1));
    addMove({
      kind: "signing",
      label: signName.trim(),
      amount,
      years,
      exception: signException as ScenarioMove["exception"],
    });
    setSignName("");
    setSignAmount("");
    setSignYears("1");
  };

  const submitExtension = () => {
    if (!extendTarget || !canAddExtension) return;
    const amount = extensionAmount;
    const years = Math.max(1, Math.min(4, Number(extendYears) || 1));
    addMove({
      kind: "extend",
      player: extendTarget,
      first_year_amount: amount,
      years,
    });
    setExtendTarget(null);
    setExtendAmount("");
    setExtendYears("1");
  };

  return (
    <div className="mx-auto w-full max-w-7xl px-6 py-6">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-head text-[19px] font-semibold tracking-[-0.015em] text-ink">Cap planner</h1>
        <span className="flex items-center gap-1.5 rounded-[var(--radius-control)] border border-line bg-surface py-1 pl-2.5 pr-1.5">
          <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: teamColor(team) ?? "var(--ink-3)" }} aria-hidden="true" />
          <select aria-label="Team" value={team} onChange={(event) => setTeam(event.target.value)} className="bg-transparent text-ui font-semibold text-ink">
            {TEAMS.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </span>
      </div>

      <div aria-live="polite" className="mt-2 min-h-[18px] text-meta">
        {refreshing && !loading && <span role="status" className="text-ink-3">Updating the projection…</span>}
        {refreshFailed && !loading && <span role="alert" className="text-red">The projection could not be updated. Showing the last completed projection. <button type="button" className="ml-2 font-bold underline" onClick={() => { setRefreshFailed(false); setRefreshing(true); void project(team, moves, true); }}>Try again</button></span>}
      </div>

      {loading && (
        <div className="mt-4" role="status" aria-label={`Projecting ${team} across four seasons`}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-[108px] rounded-control" />)}
          </div>
          <Skeleton className="mt-6 h-[360px] rounded-control" />
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-[150px] rounded-control" />
            <Skeleton className="h-[150px] rounded-control" />
          </div>
        </div>
      )}

      {failed && !loading && (
        <div role="alert" className="mt-8 rounded-control bg-surface p-6 shadow-hairline">
          <h2 className="text-body font-bold text-ink">The projection didn&apos;t complete</h2>
          <p className="mt-2 max-w-[520px] text-ui leading-[1.6] text-ink-2">The multi-year projection is temporarily unavailable. No estimated figures are shown in its place.</p>
          <button type="button" onClick={() => setAttempt((current) => current + 1)} className="mt-4 h-8 rounded-lg border border-line px-3 text-meta font-bold text-ink-2 hover:bg-field">
            Try again
          </button>
        </div>
      )}

      {projection && grid && !loading && (
        <>
          {syncFailed && (
            <div className="mt-4 rounded-control border border-red/30 bg-surface px-4 py-3">
              <p className="text-ui text-red">The moves below didn&apos;t save. They project here but won&apos;t survive reload or reach the cap sheet. Remove and re-add the last move to try again.</p>
            </div>
          )}

          {projection.errors.length > 0 && (
            <div className="mt-4 rounded-control border border-red/30 bg-surface px-4 py-3">
              {projection.errors.map((error, i) => (
                <p key={i} className="text-ui text-red">
                  Move {error.move}: {error.error}
                </p>
              ))}
            </div>
          )}

          <div className="mt-4 rounded-control bg-surface px-4 py-3 shadow-hairline">
            <div className="grid gap-x-6 gap-y-4 md:grid-cols-[minmax(180px,260px)_minmax(0,1fr)]">
              {coveredSeasons.map((block, index) => (
                <SeasonSummary key={block.season} block={block} domain={payrollScaleDomain} separator={index > 0} />
              ))}
              {coveredSeasons.length > 0 && (
                <Fragment>
                  <div className="hidden md:block" aria-hidden="true" />
                  <DataBarScale domain={payrollScaleDomain} format={formatMoney} className="min-w-0 [&>span]:text-ink-2" />
                </Fragment>
              )}
              {beyondCoverageSeasons.length > 0 && <BeyondCoverageContinuation blocks={beyondCoverageSeasons} />}
            </div>
          </div>

          {editing && (
            <details className="group mt-4 rounded-control bg-surface shadow-hairline">
              <summary className="flex cursor-pointer list-none items-center gap-3 rounded-control px-4 py-3 transition-colors duration-100 hover:bg-surface-2/50 focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent [&::-webkit-details-marker]:hidden">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full border border-line bg-surface-2 text-ink-2" aria-hidden="true">
                  <Plus width={14} height={14} strokeWidth={2.4} />
                </span>
                <span className="text-ui font-semibold text-ink">Sign a free agent</span>
                <ChevronDown width={14} height={14} strokeWidth={2.2} className="ml-auto -rotate-90 text-ink-3 transition-transform duration-150 group-open:rotate-0" aria-hidden="true" />
              </summary>
              <div className="grid gap-3 border-t border-line/70 px-4 pb-4 pt-3 sm:grid-cols-[minmax(0,1fr)_7.5rem_5.5rem_11rem_auto] sm:items-end">
                <label className="min-w-0">
                  <span className="mb-1 block text-meta font-semibold text-ink-2">Player</span>
                  <TextField value={signName} onChange={(event) => setSignName(event.target.value)} placeholder="Free agent name" className="w-full" />
                </label>
                <label>
                  <span className="mb-1 block text-meta font-semibold text-ink-2">Salary ($M/yr)</span>
                  <TextField value={signAmount} onChange={(event) => setSignAmount(event.target.value)} inputMode="decimal" placeholder="12" className="w-full" />
                </label>
                <label>
                  <span className="mb-1 block text-meta font-semibold text-ink-2">Years</span>
                  <TextField value={signYears} onChange={(event) => setSignYears(event.target.value)} inputMode="numeric" className="w-full" />
                </label>
                <label className="min-w-0">
                  <span className="mb-1 block text-meta font-semibold text-ink-2">Mechanism</span>
                  <select value={signException} onChange={(event) => setSignException(event.target.value)} className="ds-field w-full">
                    {EXCEPTIONS.map((ex) => (
                      <option key={ex} value={ex}>
                        {exceptionLabel(ex)}
                      </option>
                    ))}
                  </select>
                </label>
                <Button variant={canAddSigning ? "accent" : "secondary"} onClick={submitSigning} disabled={!canAddSigning} className="h-[var(--control-md)]">
                  Add signing
                </Button>
              </div>
            </details>
          )}

          <div className="mt-4 overflow-hidden rounded-control bg-surface shadow-hairline">
            <div
              role="region"
              aria-label="Cap planner payroll projection"
              tabIndex={0}
              className="overflow-x-auto rounded-control [scrollbar-width:thin] [scrollbar-color:var(--line-strong)_transparent] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
            >
              <table className="w-full min-w-[820px] table-fixed border-collapse text-ui">
                <thead>
                  <tr className=" text-left">
                    <th className="sticky top-0 z-10 w-[220px] border-b border-line/70 bg-surface px-4 py-2 text-meta font-bold tracking-wide text-ink-3">Player</th>
                    {grid.seasons.map((block) => (
                      <th key={block.season} className="sticky top-0 z-10 border-b border-line/70 bg-surface px-3 py-2 text-right text-meta font-bold tracking-wide text-ink-3">
                        {block.season}
                      </th>
                    ))}
                    {editing && <th className="sticky top-0 z-10 w-10 border-b border-line/70 bg-surface px-2 py-2" aria-label="Row actions" />}
                  </tr>
                </thead>
              <tbody>
                {grid.rows.map((row) => (
                  <tr key={row.player} className="group border-b border-line/60 transition-colors last:border-0 hover:bg-surface-2/50">
                    <td className="px-4 py-1.5 font-bold text-ink">
                      <PlayerIdentity name={row.player} team={team} playerIds={playerIds} />
                    </td>
                    {row.cells.map((cell, i) => (
                      <td key={i} className={`px-3 py-1.5 text-right tabular-nums ${cell ? "text-ink" : "text-ink-3"}`}>
                        <span className={cell ? "font-semibold" : ""}>
                          {cell ? formatMoney(cell.salary) : "-"}
                          {cell?.option && <span className="ml-1 rounded bg-surface-2 px-1 py-px text-meta font-bold text-ink-3">{cell.option === "team" ? "TO" : "PO"}</span>}
                        </span>
                      </td>
                    ))}
                    {editing && (
                      <td className="px-2 py-1 text-right">
                        <div className="opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover:opacity-100">
                          <OverflowMenu label={`Actions for ${row.player}`}>
                            <OverflowMenuItem onSelect={() => addMove({ kind: "waive", player: row.player })}>Waive</OverflowMenuItem>
                            <OverflowMenuItem onSelect={() => addMove({ kind: "waive", player: row.player, stretch: true })}>Stretch waive</OverflowMenuItem>
                            {row.cells[0]?.option && (
                              <OverflowMenuItem onSelect={() => addMove({ kind: "option_decision", player: row.player, exercise: false })}>Decline option</OverflowMenuItem>
                            )}
                            <OverflowMenuItem
                              onSelect={() => {
                                setExtendTarget(extendTarget === row.player ? null : row.player);
                                setExtendAmount("");
                                setExtendYears("1");
                              }}
                            >
                              Extend
                            </OverflowMenuItem>
                          </OverflowMenu>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
                {grid.rows.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-6 text-center text-ink-3">
                      No contract data is available for {team}.
                    </td>
                  </tr>
                )}
              </tbody>
              <tfoot>
                <tr className=" bg-surface-2/50">
                  <td className="px-4 py-2 text-meta font-bold tracking-wide text-ink-3">Payroll</td>
                  {projection.seasons.map((block) => (
                    <td key={block.season} className="px-3 py-2 text-right font-bold tabular-nums text-ink">
                      {formatMoney(block.pay_after)}
                    </td>
                  ))}
                  {editing && <td />}
                </tr>
              </tfoot>
              </table>
            </div>
          </div>

          {extendTarget && (
            <div className="mt-4 rounded-control bg-surface p-4 shadow-hairline">
              <p className="text-ui font-bold text-ink">
                <span className="inline-flex items-center gap-2">
                  Extend <PlayerIdentity name={extendTarget} team={team} playerIds={playerIds} />
                </span>
              </p>
              <div className="mt-3 grid gap-3 sm:grid-cols-[9rem_5.5rem_auto_auto] sm:items-end sm:justify-start">
                <label>
                  <span className="mb-1 block text-meta font-semibold text-ink-2">First-year salary ($M)</span>
                  <TextField
                    value={extendAmount}
                    onChange={(event) => setExtendAmount(event.target.value)}
                    inputMode="decimal"
                    placeholder="30"
                    className="w-full"
                  />
                </label>
                <label>
                  <span className="mb-1 block text-meta font-semibold text-ink-2">Years</span>
                  <TextField value={extendYears} onChange={(event) => setExtendYears(event.target.value)} inputMode="numeric" className="w-full" />
                </label>
                <Button variant={canAddExtension ? "accent" : "secondary"} onClick={submitExtension} disabled={!canAddExtension} className="h-[var(--control-md)]">
                  Add extension
                </Button>
                <Button variant="quiet" onClick={() => setExtendTarget(null)} className="h-[var(--control-md)]">
                  Cancel
                </Button>
              </div>
            </div>
          )}

          {moves.length > 0 && (
            <div className="mt-4 rounded-control bg-surface p-4 shadow-hairline">
              <h2 className="text-ui font-bold text-ink">Scenario moves · {moves.length}</h2>
              <div className="mt-2 space-y-1.5">
                <ScenarioMoveList moves={moves} groups={groups} labels={{ describe: moveLabel }} onChange={applyMoves} reorderable={editing} numbered />
              </div>
              {editing && (share.phase !== "minted" || JSON.stringify(moves) !== JSON.stringify(share.moves)) && (
                <button type="button" className="mt-3 h-7 rounded-lg border border-line px-2 text-meta text-ink-2 hover:bg-field disabled:opacity-50" onClick={mintShare} disabled={share.phase === "minting"}>
                  {share.phase === "minting" ? "Sharing…" : share.phase === "minted" ? "Share updated" : "Share scenario"}
                </button>
              )}
              {share.phase === "minted" && (
                <div className="mt-3">
                  <MintedLink
                    link={share.link}
                    copied={share.copied}
                    onCopy={copyShare}
                    note={
                      <>
                        Recipients see these moves projected when they open the link.
                        {JSON.stringify(moves) !== JSON.stringify(share.moves)
                          ? " This link keeps the earlier moves. Share again for a new link."
                          : " Later edits here are not included."}
                      </>
                    }
                  />
                </div>
              )}
              {share.phase === "error" && <p className="mt-2 text-meta leading-[1.45] text-red">The scenario couldn&apos;t be shared. Your moves are untouched; try again.</p>}
            </div>
          )}

          <div className="mt-6 rounded-control bg-surface p-4 shadow-hairline">
            <h2 className="text-ui font-bold text-ink">Exceptions</h2>
            <div role="region" aria-label="Exception usage by season" tabIndex={0} className="mt-3 overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
              <table className="w-full border-collapse text-ui">
                <thead>
                  <tr className=" text-left">
                    <th className="py-1.5 pr-3 text-meta font-bold tracking-wide text-ink-3">Exception</th>
                    {projection.seasons.map((block) => (
                      <th key={block.season} className="px-3 py-1.5 text-right text-meta font-bold tracking-wide text-ink-3">
                        {block.season}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {["ntmle", "tmle", "bae", "room_exception"].map((name) => (
                    <tr key={name} className=" last:border-0">
                      <td className="py-2 pr-3 font-bold text-ink">{name === "ntmle" ? "Non-taxpayer MLE" : name === "tmle" ? "Taxpayer MLE" : name === "bae" ? "Bi-annual" : "Room"}</td>
                      {projection.seasons.map((block) => {
                        const row = (block.exceptions ?? []).find((e) => e.exception === name);
                        if (!row)
                          return (
                            <td key={block.season} className="px-3 py-2 text-right text-ink-3">
                              -
                            </td>
                          );
                        return (
                          <td key={block.season} className="px-3 py-2 text-right">
                            <span className={`tabular-nums ${row.used > 0 ? "text-ink" : "text-ink-2"}`}>{row.used > 0 ? `${formatMoney(row.remaining)} left` : formatMoney(row.amount)}</span>
                            {row.used > 0 && <span className="ml-1 text-meta text-ink-3">of {formatMoney(row.amount)}</span>}
                            {row.hard_caps && <span className="ml-1 rounded bg-orange-tint px-1 py-0.5 text-meta font-bold text-orange">hard-caps</span>}
                            {row.exceeds != null && <span className="ml-1 rounded bg-red/10 px-1 py-0.5 text-meta font-bold text-red">exceeds exception</span>}
                            {row.unavailable && <span className="ml-1 rounded bg-red/10 px-1 py-0.5 text-meta font-bold text-red">over-apron</span>}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {editing && projection.seasons.some((block) => (block.cap_hold_details ?? []).length > 0) && (
            <div className="mt-4 rounded-control bg-surface p-4 shadow-hairline">
              <h2 className="text-ui font-bold text-ink">Cap holds</h2>
              <div className="mt-2 space-y-2">
                {projection.seasons
                  .filter((block) => (block.cap_hold_details ?? []).length > 0)
                  .map((block) => (
                    <div key={block.season}>
                      <p className=" text-meta text-ink-3">
                        {block.season} · {block.cap_holds ? formatMoney(block.cap_holds) : "amounts unpriced"}
                        {block.cap_holds_exactness && block.cap_holds_exactness !== "exact" && (
                          <span className="ml-1.5 rounded bg-orange-tint px-1 py-0.5 text-meta font-bold text-orange dark:text-orange">{exactnessLabel(block.cap_holds_exactness)}</span>
                        )}
                      </p>
                      <ul className="mt-1 space-y-1">
                        {(block.cap_hold_details ?? []).map((hold, i) => (
                          <li key={i} className="group flex items-center justify-between gap-3 text-ui">
                            <span className="flex items-center gap-2 text-ink-2">
                              <PlayerIdentity name={hold.player} team={team} playerIds={playerIds} />
                              <span className="text-ink-3">· {hold.fa_type || "rights held"}</span>
                            </span>
                            <span className="flex items-center gap-2">
                              <span className="tabular-nums text-ink">{hold.amount != null ? formatMoney(hold.amount) : "unpriced"}</span>
                              {hold.amount != null && (
                                <span className="opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover:opacity-100">
                                  <button
                                    type="button"
                                    className={actionButton}
                                    onClick={() =>
                                      addMove({
                                        kind: "renounce",
                                        player: hold.player,
                                        season: block.season,
                                      })
                                    }
                                  >
                                    renounce
                                  </button>
                                </span>
                              )}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {projection.seasons.some((block) => (block.effects ?? []).length > 0) && (
            <div className="mt-6 rounded-control bg-surface p-4 shadow-hairline">
              <h2 className="text-ui font-bold text-ink">Scenario effects by season</h2>
              <div className="mt-3 space-y-3">
                {projection.seasons
                  .filter((block) => (block.effects ?? []).length > 0)
                  .map((block) => (
                    <div key={block.season}>
                      <p className=" text-meta text-ink-3">{block.season}</p>
                      <ul className="mt-1 space-y-1">
                        {(block.effects ?? []).map((effect, i) => (
                          <li key={i} className="flex flex-wrap items-baseline gap-x-2 text-ui">
                            <span className="text-ink-2">{effect.detail}</span>
                            <span className={`tabular-nums ${effect.delta >= 0 ? "text-ink" : "text-ink-2"}`}>
                              {effect.delta >= 0 ? "+" : "−"}
                              {formatMoney(Math.abs(effect.delta))}
                            </span>
                            <span className={`rounded px-1 py-0.5 text-meta font-bold ${effect.exactness === "exact" ? "bg-surface-2 text-ink-3" : "bg-orange-tint text-orange dark:text-orange"}`}>{exactnessLabel(effect.exactness)}</span>
                            {effect.disclosure && <span className="w-full text-meta leading-[1.5] text-ink-3">{effect.disclosure}</span>}
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
              </div>
            </div>
          )}

          {projection.disclosures.length > 0 && (
            <ul className="mt-5 space-y-1">
              {projection.disclosures.map((disclosure, i) => (
                <li key={i} className="text-meta leading-[1.55] text-ink-3">
                  {disclosure}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}
