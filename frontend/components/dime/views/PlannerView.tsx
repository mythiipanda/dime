"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadCapDraft, syncCapDraft } from "@/lib/cap-draft";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { BACKEND } from "@/lib/chat";
import { apiPath } from "@/lib/api";
import type { CapSheetResponse } from "@/lib/capsheet-fixture";
import { initialTeamParam } from "@/lib/open-in-view";
import { NBA_TEAM_ABBRS } from "@/lib/teams";
import { Skeleton } from "@/components/ds/Skeleton";
import { mintObject, shareLink as objectShareLink } from "@/lib/objects-client";
import { MintedLink, copyToClipboard } from "@/components/dime/MintedLink";
import { fetchProjection, formatMoney, type ProjectionResponse, type ProjectionSeason } from "@/lib/planner";
import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { pruneGroups, type MoveGroupsMap } from "@/lib/move-groups";
import { exactnessLabel } from "@/lib/contract-labels";
import ScenarioMoveList from "@/components/dime/ScenarioMoveList";
import { OverflowMenu, OverflowMenuItem } from "@/components/ds/OverflowMenu";
import { DataBar, type DataBarDomain } from "@/components/ds/DataBar";
import { useScrollEdges } from "@/components/ds/ScrollRegion";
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
        className="relative flex h-[20px] w-[27px] shrink-0 items-center justify-center overflow-hidden rounded-[4px] bg-surface-2"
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

function capPosition(cap: number, domain: DataBarDomain): number {
  if (!(domain[1] > domain[0])) return 0;
  return Math.min(100, Math.max(0, ((cap - domain[0]) / (domain[1] - domain[0])) * 100));
}

const BEYOND_SPAN_CLASSES = ["", "sm:col-span-1 lg:col-span-1", "sm:col-span-2 lg:col-span-2", "sm:col-span-2 lg:col-span-3", "sm:col-span-2 lg:col-span-4"];

function BeyondCoverageContinuation({ blocks }: { blocks: ProjectionSeason[] }) {
  const disclosures = [...new Set(blocks.map((block) => block.coverage_disclosure).filter((d): d is string => Boolean(d)))];
  return (
    <div
      className={`flex flex-col justify-center rounded-[var(--radius-control)] border border-dashed border-line/70 px-3 py-2 ${BEYOND_SPAN_CLASSES[Math.min(blocks.length, 4)]}`}
      title={disclosures.join("\n") || undefined}
    >
      <p className="text-meta font-bold uppercase tracking-wide text-ink-3">
        beyond coverage{blocks.length === 1 ? ` · ${blocks[0].season}` : ""}
      </p>
      <div className="mt-1 flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
        {blocks.map((block) => (
          <span key={block.season} className="inline-flex items-baseline gap-1.5 whitespace-nowrap tabular-nums">
            <span className="text-meta font-bold text-ink-3">{block.season}</span>
            <span className="text-ui font-semibold text-ink-3">{formatMoney(block.pay_after)}</span>
          </span>
        ))}
      </div>
      <p className="mt-0.5 text-meta text-ink-3">Line math unavailable beyond projection coverage</p>
    </div>
  );
}

function SeasonSummary({ block, domain }: { block: ProjectionSeason; domain: DataBarDomain }) {
  const over = (block.cap_room ?? 0) < 0;
  return (
    <div className="rounded-[10px] bg-surface px-3 py-2.5 shadow-hairline">
      <p className="text-meta font-bold uppercase tracking-wide text-ink-3">
        {block.season}
        {block.lines_projected ? " · projected" : ""}
      </p>
      <p className="mt-1 text-[17px] font-bold tabular-nums text-ink">{formatMoney(block.pay_after)}</p>
      <p className={`mt-0.5 whitespace-nowrap text-meta font-semibold tabular-nums ${over ? "text-red" : "text-ink-2"}`}>
        {over ? `${formatMoney(Math.abs(block.cap_room ?? 0))} over the cap` : `${formatMoney(block.cap_room ?? 0)} room`}
      </p>
      <DataBar
        value={block.pay_after}
        domain={domain}
        tone="ink"
        size="dense"
        className="mt-1.5"
        labelPosition="hidden"
        markers={block.lines ? [{ value: block.lines.cap }] : []}
        ariaLabel={`${block.season} payroll of ${formatMoney(block.pay_after)}${block.lines ? ` against the ${formatMoney(block.lines.cap)} salary cap` : ""}`}
      />
      {block.lines && (
        <span aria-hidden className="relative mt-1 block h-[11px] whitespace-nowrap text-meta tabular-nums leading-none">
          <span
            className={`absolute font-bold text-ink-2 ${capPosition(block.lines.cap, domain) > 78 ? "-translate-x-full" : capPosition(block.lines.cap, domain) < 14 ? "" : "-translate-x-1/2"}`}
            style={{ left: `${capPosition(block.lines.cap, domain)}%` }}
          >
            cap {formatMoney(block.lines.cap)}
          </span>
        </span>
      )}
      <div className="mt-1 flex flex-wrap gap-1">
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
  const payrollScrollRef = useRef<HTMLDivElement>(null);
  const payrollEdges = useScrollEdges(payrollScrollRef, [projection, loading]);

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

  const payrollScaleMax = projection
    ? Math.max(
        1,
        ...projection.seasons.map((season) => season.pay_after),
        ...projection.seasons.flatMap((season) => season.lines ? [season.lines.apron2] : []),
      )
    : 1;
  const payrollScaleDomain = [0, payrollScaleMax] as const;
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
    <div className="mx-auto max-w-5xl px-6 py-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex items-center gap-2.5">
          <span className="h-3 w-3 rounded-full" style={{ backgroundColor: teamColor(team) ?? "var(--ink-3)" }} aria-hidden="true" />
          <h1 className="font-head text-[19px] font-semibold tracking-[-0.015em] text-ink">Cap planner · {team}</h1>
        </div>
        <select aria-label="Team" value={team} onChange={(event) => setTeam(event.target.value)} className="rounded-[8px] border border-line bg-surface px-2.5 py-1.5 text-ui text-ink">
          {TEAMS.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
      </div>

      <div aria-live="polite" className="mt-2 min-h-[18px] text-meta">
        {refreshing && !loading && <span role="status" className="text-ink-3">Updating the projection…</span>}
        {refreshFailed && !loading && <span role="alert" className="text-red">The projection could not be updated. Showing the last completed projection. <button type="button" className="ml-2 font-bold underline" onClick={() => { setRefreshFailed(false); setRefreshing(true); void project(team, moves, true); }}>Try again</button></span>}
      </div>

      {loading && (
        <div className="mt-4" role="status" aria-label={`Projecting ${team} across four seasons`}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Array.from({ length: 4 }).map((_, index) => <Skeleton key={index} className="h-[108px] rounded-[10px]" />)}
          </div>
          <Skeleton className="mt-6 h-[360px] rounded-[10px]" />
          <div className="mt-4 grid gap-4 lg:grid-cols-2">
            <Skeleton className="h-[150px] rounded-[10px]" />
            <Skeleton className="h-[150px] rounded-[10px]" />
          </div>
        </div>
      )}

      {failed && !loading && (
        <div role="alert" className="mt-8 rounded-[10px] bg-surface p-6 shadow-hairline">
          <h2 className="text-body font-bold text-ink">The projection didn&apos;t complete</h2>
          <p className="mt-2 max-w-[520px] text-ui leading-[1.6] text-ink-2">The multi-year evaluation is server-side and may be temporarily unavailable. Nothing here is ever estimated client-side.</p>
          <button type="button" onClick={() => setAttempt((current) => current + 1)} className="mt-4 h-8 rounded-[7px] border border-line px-3 text-meta font-bold text-ink-2 hover:bg-field">
            Try again
          </button>
        </div>
      )}

      {projection && grid && !loading && (
        <>
          {moves.length === 0 && (
            <p className="mt-4 inline-flex items-center gap-2 rounded-full bg-surface px-3 py-1.5 text-meta font-bold text-ink-2 shadow-hairline">
              <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: teamColor(team) ?? "var(--ink-3)" }} />
              Baseline projection · no scenario moves yet
            </p>
          )}

          {syncFailed && (
            <div className="mt-4 rounded-[10px] border border-red/30 bg-surface px-4 py-3">
              <p className="text-ui text-red">The moves below didn&apos;t persist to the shared draft. They project here but won&apos;t survive reload or reach the cap sheet. Retry by removing and re-adding the last move.</p>
            </div>
          )}

          {projection.errors.length > 0 && (
            <div className="mt-4 rounded-[10px] border border-red/30 bg-surface px-4 py-3">
              {projection.errors.map((error, i) => (
                <p key={i} className="text-ui text-red">
                  Move {error.move}: {error.error}
                </p>
              ))}
            </div>
          )}

          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {projection.seasons.filter((block) => block.lines != null).map((block) => (
              <SeasonSummary key={block.season} block={block} domain={payrollScaleDomain} />
            ))}
            {projection.seasons.some((block) => block.lines == null) && (
              <BeyondCoverageContinuation blocks={projection.seasons.filter((block) => block.lines == null)} />
            )}
          </div>

          <div className="relative mt-4 overflow-hidden rounded-[10px] bg-surface shadow-hairline">
            <div
              ref={payrollScrollRef}
              role="region"
              aria-label="Cap planner payroll projection"
              tabIndex={0}
              className="max-h-[min(560px,64vh)] overflow-auto rounded-[10px] [scrollbar-width:thin] [scrollbar-color:var(--line-strong)_transparent] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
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
                      No contract data in the warehouse for {team}.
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
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute inset-x-0 top-0 z-20 h-7 bg-gradient-to-b from-surface via-surface/80 to-transparent transition-opacity duration-200 ${payrollEdges.up ? "opacity-100" : "opacity-0"}`}
            />
            <span
              aria-hidden="true"
              className={`pointer-events-none absolute inset-x-0 bottom-0 z-20 h-9 bg-gradient-to-t from-surface via-surface/80 to-transparent transition-opacity duration-200 ${payrollEdges.down ? "opacity-100" : "opacity-0"}`}
            />
          </div>

          {extendTarget && (
            <div className="mt-4 flex flex-wrap items-end gap-2 rounded-[10px] bg-surface p-4 shadow-hairline">
              <p className="w-full text-ui font-bold text-ink">
                <span className="inline-flex items-center gap-2">
                  Extend <PlayerIdentity name={extendTarget} team={team} playerIds={playerIds} />
                </span>
              </p>
              <label className="text-meta text-ink-3">
                First-year salary ($M)
                <input
                  value={extendAmount}
                  onChange={(event) => setExtendAmount(event.target.value)}
                  inputMode="decimal"
                  placeholder="30"
                  className="mt-1 block w-24 rounded-[6px] border border-line bg-surface px-2 py-1 text-ui text-ink"
                />
              </label>
              <label className="text-meta text-ink-3">
                Years
                <input value={extendYears} onChange={(event) => setExtendYears(event.target.value)} inputMode="numeric" className="mt-1 block w-14 rounded-[6px] border border-line bg-surface px-2 py-1 text-ui text-ink" />
              </label>
              <button type="button" onClick={submitExtension} disabled={!canAddExtension} className="rounded-[6px] bg-[var(--accent)] px-3 py-1.5 text-meta font-bold text-page disabled:opacity-50">
                Add extension
              </button>
              <button type="button" onClick={() => setExtendTarget(null)} className="rounded-[6px] px-3 py-1.5 text-meta font-bold text-ink-3 hover:text-ink">
                Cancel
              </button>
            </div>
          )}

          {editing && (
            <div className="mt-4 rounded-[10px] bg-surface p-4 shadow-hairline">
              <h2 className="text-ui font-bold text-ink">Sign a free agent</h2>
              <div className="mt-2 flex flex-wrap items-end gap-2">
                <label className="text-meta text-ink-3">
                  Player
                  <input value={signName} onChange={(event) => setSignName(event.target.value)} placeholder="Free agent name" className="mt-1 block w-44 rounded-[6px] border border-line bg-surface px-2 py-1 text-ui text-ink" />
                </label>
                <label className="text-meta text-ink-3">
                  Salary ($M/yr)
                  <input
                    value={signAmount}
                    onChange={(event) => setSignAmount(event.target.value)}
                    inputMode="decimal"
                    placeholder="12"
                    className="mt-1 block w-24 rounded-[6px] border border-line bg-surface px-2 py-1 text-ui text-ink"
                  />
                </label>
                <label className="text-meta text-ink-3">
                  Years
                  <input value={signYears} onChange={(event) => setSignYears(event.target.value)} inputMode="numeric" className="mt-1 block w-14 rounded-[6px] border border-line bg-surface px-2 py-1 text-ui text-ink" />
                </label>
                <label className="text-meta text-ink-3">
                  Exception
                  <select value={signException} onChange={(event) => setSignException(event.target.value)} className="mt-1 block rounded-[6px] border border-line bg-surface px-2 py-1 text-ui text-ink">
                    {EXCEPTIONS.map((ex) => (
                      <option key={ex} value={ex}>
                        {exceptionLabel(ex)}
                      </option>
                    ))}
                  </select>
                </label>
                <button type="button" onClick={submitSigning} disabled={!canAddSigning} className="rounded-[6px] bg-[var(--accent)] px-3 py-1.5 text-meta font-bold text-page disabled:opacity-50">
                  Add signing
                </button>
              </div>
            </div>
          )}

          {moves.length > 0 && (
            <div className="mt-4 rounded-[10px] bg-surface p-4 shadow-hairline">
              <h2 className="text-ui font-bold text-ink">Scenario moves · {moves.length}</h2>
              <div className="mt-2 space-y-1.5">
                <ScenarioMoveList moves={moves} groups={groups} labels={{ describe: moveLabel }} onChange={applyMoves} reorderable={editing} numbered />
              </div>
              {editing && (share.phase !== "minted" || JSON.stringify(moves) !== JSON.stringify(share.moves)) && (
                <button type="button" className="mt-3 h-7 rounded-[7px] border border-line px-2 text-meta text-ink-2 hover:bg-field disabled:opacity-50" onClick={mintShare} disabled={share.phase === "minting"}>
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
                        Snapshot link minted. Recipients see those moves evaluated live.
                        {JSON.stringify(moves) !== JSON.stringify(share.moves)
                          ? " The scenario has changed since this link was minted. The link still holds the earlier moves; use Share updated for a new link."
                          : " Editing the scenario here won't change it; share again for a new link."}
                      </>
                    }
                  />
                </div>
              )}
              {share.phase === "error" && <p className="mt-2 text-meta leading-[1.45] text-red">The scenario couldn&apos;t be shared. The backend didn&apos;t accept the mint. Your moves are untouched; try again.</p>}
            </div>
          )}

          <div className="mt-6 rounded-[10px] bg-surface p-4 shadow-hairline">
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
            <div className="mt-4 rounded-[10px] bg-surface p-4 shadow-hairline">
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
            <div className="mt-6 rounded-[10px] bg-surface p-4 shadow-hairline">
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
