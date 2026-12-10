"use client";

import { useEffect, useRef, useState, type RefObject } from "react";
import { Button } from "@/components/ds/Button";
import { TextField } from "@/components/ds/TextField";
import { OverflowMenu, OverflowMenuItem } from "@/components/ds/OverflowMenu";
import { formatMoney, type ProjectionSeason } from "@/lib/planner";
import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { pruneGroups, type MoveGroupsMap } from "@/lib/move-groups";
import { exactnessLabel } from "@/lib/contract-labels";
import { mintObject, shareLink as objectShareLink } from "@/lib/objects-client";
import { MintedLink, copyToClipboard } from "@/components/dime/MintedLink";
import ScenarioMoveList from "@/components/dime/ScenarioMoveList";
import { BASE_SEASON, EXCEPTIONS, PlayerIdentity, exceptionLabel, moveLabel } from "./planner-panels";

type GridRow = {
  player: string;
  cells: ({ salary: number; option?: string | null } | null)[];
};

const actionButton = "rounded px-1.5 py-0.5 text-meta font-bold text-ink-3 transition-colors hover:bg-surface-2 hover:text-ink";

export function SigningForm({ onAdd, onClose }: { onAdd: (move: ScenarioMove) => void; onClose: () => void }) {
  const [signName, setSignName] = useState("");
  const [signAmount, setSignAmount] = useState("");
  const [signYears, setSignYears] = useState("1");
  const [signException, setSignException] = useState<string>("cap_room");
  const amount = Number(signAmount) * 1_000_000;
  const canAdd = signName.trim().length > 0 && Number.isFinite(amount) && amount > 0;
  const submit = () => {
    if (!canAdd) return;
    const years = Math.max(1, Math.min(4, Number(signYears) || 1));
    onAdd({
      kind: "signing",
      label: signName.trim(),
      amount,
      years,
      exception: signException as ScenarioMove["exception"],
    });
    setSignName("");
    setSignAmount("");
    setSignYears("1");
    onClose();
  };
  return (
    <div className="mt-2 grid max-w-5xl gap-3 rounded-control bg-surface p-3 shadow-hairline lg:grid-cols-[minmax(10rem,1fr)_7.5rem_5.5rem_11rem_auto] lg:items-end">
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
      <div className="flex items-end gap-1.5">
        <Button variant={canAdd ? "accent" : "secondary"} onClick={submit} disabled={!canAdd} className="h-[var(--control-md)]">
          Add signing
        </Button>
        <Button variant="quiet" onClick={onClose} className="h-[var(--control-md)]">
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function ExtensionPanel({ target, team, playerIds, onAdd, onCancel }: { target: string; team: string; playerIds: Record<string, number>; onAdd: (move: ScenarioMove) => void; onCancel: () => void }) {
  const [extendAmount, setExtendAmount] = useState("");
  const [extendYears, setExtendYears] = useState("1");
  const amount = Number(extendAmount) * 1_000_000;
  const canAdd = Number.isFinite(amount) && amount > 0;
  const submit = () => {
    if (!canAdd) return;
    const years = Math.max(1, Math.min(4, Number(extendYears) || 1));
    onAdd({
      kind: "extend",
      player: target,
      first_year_amount: amount,
      years,
    });
    onCancel();
  };
  return (
    <div className="mt-4 rounded-control bg-surface p-4 shadow-hairline">
      <p className="text-ui font-bold text-ink">
        <span className="inline-flex items-center gap-2">
          Extend <PlayerIdentity name={target} team={team} playerIds={playerIds} />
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
        <Button variant={canAdd ? "accent" : "secondary"} onClick={submit} disabled={!canAdd} className="h-[var(--control-md)]">
          Add extension
        </Button>
        <Button variant="quiet" onClick={onCancel} className="h-[var(--control-md)]">
          Cancel
        </Button>
      </div>
    </div>
  );
}

const PLAYER_COLUMN_WIDTH = 176;
const SEASON_COLUMN_WIDTH = 104;
const TOTAL_COLUMN_WIDTH = 96;
const LEDGER_STEP = 100_000;

function ledgerAmount(value: number): number {
  return Math.round(value / LEDGER_STEP) * LEDGER_STEP;
}

function formatLedgerAmount(value: number): string {
  return `$${(value / 1_000_000).toFixed(1)}M`;
}

function useHorizontalOverflow(ref: RefObject<HTMLDivElement | null>): boolean {
  const [overflowing, setOverflowing] = useState(false);
  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const update = () => setOverflowing(node.scrollWidth > node.clientWidth + 1);
    update();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(update);
    observer?.observe(node);
    Array.from(node.children).forEach((child) => observer?.observe(child));
    window.addEventListener("resize", update);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", update);
    };
  }, [ref]);
  return overflowing;
}

function LedgerAmount({ value, option, emphasize = false }: { value: number | null; option?: string | null; emphasize?: boolean }) {
  return (
    <span className="grid grid-cols-[3.5rem_1.5rem] items-center justify-end gap-x-1">
      <span className={`text-right ${emphasize ? "font-semibold" : ""}`}>{value == null ? "-" : formatLedgerAmount(value)}</span>
      <span className="flex h-4 items-center justify-center">
        {option ? <span className="rounded bg-surface-2 px-1 py-px text-meta font-bold leading-none text-ink-3">{option === "team" ? "TO" : "PO"}</span> : null}
      </span>
    </span>
  );
}

function PayrollCell({ cell }: { cell: GridRow["cells"][number] }) {
  return (
    <td className={`px-2 py-1.5 text-right tabular-nums ${cell ? "text-ink" : "text-ink-3"}`}>
      <LedgerAmount value={cell?.salary ?? null} option={cell?.option} emphasize={cell != null} />
    </td>
  );
}

export function PayrollGrid({ team, seasons, rows, playerIds, editing, onAddMove, onExtend }: { team: string; seasons: ProjectionSeason[]; rows: GridRow[]; playerIds: Record<string, number>; editing: boolean; onAddMove: (move: ScenarioMove) => void; onExtend: (player: string) => void }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const overflowX = useHorizontalOverflow(scrollRef);
  const tableWidth = PLAYER_COLUMN_WIDTH + seasons.length * SEASON_COLUMN_WIDTH + TOTAL_COLUMN_WIDTH;
  const displayRows = rows.map((row) => ({
    ...row,
    cells: row.cells.map((cell) => (cell ? { ...cell, salary: ledgerAmount(cell.salary) } : null)),
  }));
  const displaySeasons = seasons.map((block) => ({ ...block, pay_after: ledgerAmount(block.pay_after) }));
  const edgeLine = overflowX ? "border-line-strong" : "border-line/60";
  return (
    <div className="mt-2 w-fit max-w-full overflow-hidden rounded-control bg-surface shadow-hairline">
      <div
        ref={scrollRef}
        role="region"
        aria-label="Cap planner payroll projection"
        tabIndex={0}
        className="overflow-x-auto overscroll-x-contain rounded-control [scrollbar-width:thin] [scrollbar-color:var(--line-strong)_transparent] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
      >
        <table className="table-fixed border-collapse text-ui" style={{ width: `${tableWidth}px`, minWidth: `${tableWidth}px` }}>
          <thead>
            <tr className="text-left">
              <th scope="col" className={`sticky left-0 top-0 z-30 w-[176px] border-b border-r ${edgeLine} bg-surface px-3 py-2 text-meta font-bold tracking-wide text-ink-3`}>Player</th>
              {seasons.map((block) => (
                <th key={block.season} scope="col" className="sticky top-0 z-20 w-[104px] border-b border-line/70 bg-surface px-2 py-2 text-right text-meta font-bold tracking-wide text-ink-3">
                  {block.season}
                </th>
              ))}
              <th scope="col" className={`sticky top-0 z-20 w-24 border-b border-l ${edgeLine} bg-surface px-2.5 py-2 text-right text-meta font-bold tracking-wide text-ink-3`}>Total</th>
            </tr>
          </thead>
        <tbody>
          {displayRows.map((row) => (
            <tr key={row.player} className="group border-b border-line/80 transition-colors last:border-0 hover:bg-surface-2/50">
              <th scope="row" className={`sticky left-0 z-10 border-r ${edgeLine} bg-surface px-3 py-1.5 h-11 text-left font-bold text-ink transition-colors group-hover:bg-surface-2`}>
                <span className="flex min-w-0 items-center group-hover:pr-10 focus-within:pr-10 sm:pointer-fine:group-hover:pr-5 sm:pointer-fine:focus-within:pr-5">
                  <PlayerIdentity name={row.player} team={team} playerIds={playerIds} />
                  {editing && (
                    <span className="absolute right-1 top-1/2 -translate-y-1/2 rounded bg-surface opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover:bg-surface-2 group-hover:opacity-100 sm:pointer-fine:[&>button]:h-7 sm:pointer-fine:[&>button]:min-h-7 sm:pointer-fine:[&>button]:w-7 sm:pointer-fine:[&>button]:px-0">
                      <OverflowMenu label={`Actions for ${row.player}`}>
                        <OverflowMenuItem onSelect={() => onAddMove({ kind: "waive", player: row.player })}>Waive</OverflowMenuItem>
                        <OverflowMenuItem onSelect={() => onAddMove({ kind: "waive", player: row.player, stretch: true })}>Stretch waive</OverflowMenuItem>
                        {row.cells[0]?.option && (
                          <OverflowMenuItem onSelect={() => onAddMove({ kind: "option_decision", player: row.player, exercise: false })}>Decline option</OverflowMenuItem>
                        )}
                        <OverflowMenuItem onSelect={() => onExtend(row.player)}>
                          Extend
                        </OverflowMenuItem>
                      </OverflowMenu>
                    </span>
                  )}
                </span>
              </th>
              {row.cells.map((cell, i) => (
                <PayrollCell key={i} cell={cell} />
              ))}
              <td className={`border-l ${edgeLine} bg-surface px-2.5 py-1.5 text-right font-semibold tabular-nums text-ink-2 transition-colors group-hover:bg-surface-2`}>
                {formatLedgerAmount(row.cells.reduce((sum, cell) => sum + (cell?.salary ?? 0), 0))}
              </td>
            </tr>
          ))}
          {displayRows.length === 0 && (
            <tr>
              <td colSpan={seasons.length + 2} className="px-4 py-6 text-center text-ink-3">
                No contract data is available for {team}.
              </td>
            </tr>
          )}
        </tbody>
        <tfoot>
          <tr className="bg-surface-2/50">
            <th scope="row" style={{ borderTopColor: "var(--line-strong)" }} className={`sticky left-0 z-10 border-r border-t ${edgeLine} bg-surface-2 px-3 py-2 text-left text-meta font-bold tracking-wide text-ink-3`}>Payroll</th>
            {displaySeasons.map((block) => (
              <td key={block.season} className="border-t border-line-strong px-2 py-2 text-right font-bold tabular-nums text-ink">
                <LedgerAmount value={block.pay_after} />
              </td>
            ))}
            <td style={{ borderTopColor: "var(--line-strong)" }} className={`border-l border-t ${edgeLine} bg-surface-2 px-2.5 py-2 text-right font-bold tabular-nums text-ink`}>
              {formatLedgerAmount(displaySeasons.reduce((sum, block) => sum + block.pay_after, 0))}
            </td>
          </tr>
        </tfoot>
        </table>
      </div>
    </div>
  );
}

export type ShareState = { phase: "idle" } | { phase: "minting" } | { phase: "minted"; link: string; copied: boolean; moves: ScenarioMove[] } | { phase: "error" };

export function ScenarioMovesPanel({ moves, groups, editing, team, onChange, share, setShare }: { moves: ScenarioMove[]; groups: MoveGroupsMap; editing: boolean; team: string; onChange: (next: ScenarioMove[]) => void; share: ShareState; setShare: (next: ShareState | ((current: ShareState) => ShareState)) => void }) {
  if (moves.length === 0) return null;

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

  return (
    <div className="mt-4 rounded-control bg-surface p-4 shadow-hairline">
      <h2 className="text-ui font-bold text-ink">Scenario moves · {moves.length}</h2>
      <div className="mt-2 space-y-1.5">
        <ScenarioMoveList moves={moves} groups={groups} labels={{ describe: moveLabel }} onChange={onChange} reorderable={editing} numbered />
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
  );
}

export function ExceptionsTable({ seasons }: { seasons: ProjectionSeason[] }) {
  const hasData = seasons.map((block) => (block.exceptions ?? []).length > 0);
  return (
    <div className="mt-4 rounded-control bg-surface p-4 shadow-hairline">
      <h2 className="text-ui font-bold text-ink">Exceptions</h2>
      <div role="region" aria-label="Exception usage by season" tabIndex={0} className="mt-3 overflow-x-auto focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
        <table className="w-full min-w-[26.25rem] table-fixed border-collapse text-ui">
          <colgroup>
            <col className="w-[7.25rem]" />
            {seasons.map((block, index) => (
              <col key={block.season} style={{ width: hasData[index] ? "5.5rem" : "4rem" }} />
            ))}
          </colgroup>
          <thead>
            <tr className="text-left">
              <th className="py-1.5 pr-2 text-meta font-bold tracking-wide text-ink-3">Exception</th>
              {seasons.map((block, index) => (
                <th key={block.season} className={`whitespace-nowrap px-1.5 py-1.5 text-right text-meta font-bold tracking-wide ${hasData[index] ? "text-ink-3" : "text-ink-3/60"}`}>
                  {block.season}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {["ntmle", "tmle", "bae", "room_exception"].map((name) => (
              <tr key={name} className="border-t border-line/70 first:border-t-0">
                <td className="whitespace-nowrap py-2 pr-2 text-meta font-bold text-ink">{name === "ntmle" ? "Non-taxpayer MLE" : name === "tmle" ? "Taxpayer MLE" : name === "bae" ? "Bi-annual" : "Room"}</td>
                {seasons.map((block, seasonIndex) => {
                  const row = (block.exceptions ?? []).find((e) => e.exception === name);
                  if (!row)
                    return (
                      <td key={block.season} className="px-1.5 py-2 text-right text-ink-3/50">
                        –
                      </td>
                    );
                  return (
                    <td key={block.season} className={`px-1.5 py-2 text-right ${hasData[seasonIndex] ? "" : "opacity-60"}`}>
                      <span className="flex flex-col items-end gap-0.5">
                        <span className={`whitespace-nowrap tabular-nums ${row.used > 0 ? "text-ink" : "text-ink-2"}`}>{row.used > 0 ? `${formatMoney(row.remaining)} left` : formatMoney(row.amount)}</span>
                        {row.used > 0 && <span className="whitespace-nowrap text-meta text-ink-3">of {formatMoney(row.amount)}</span>}
                        {row.hard_caps && <span className="whitespace-nowrap rounded bg-orange-tint px-1 py-0.5 text-meta font-bold text-orange">hard-caps</span>}
                        {row.exceeds != null && <span className="whitespace-nowrap rounded bg-red/10 px-1 py-0.5 text-meta font-bold text-red">exceeds exception</span>}
                        {row.unavailable && <span className="whitespace-nowrap rounded bg-red/10 px-1 py-0.5 text-meta font-bold text-red">over-apron</span>}
                      </span>
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export function CapHoldsSection({ seasons, team, playerIds, editing, onAddMove }: { seasons: ProjectionSeason[]; team: string; playerIds: Record<string, number>; editing: boolean; onAddMove: (move: ScenarioMove) => void }) {
  if (!editing) return null;
  const withHolds = seasons.filter((block) => (block.cap_hold_details ?? []).length > 0);
  if (withHolds.length === 0) return null;
  return (
    <div className="mt-4 rounded-control bg-surface p-4 shadow-hairline">
      <h2 className="text-ui font-bold text-ink">Cap holds</h2>
      <div className="mt-2 space-y-2">
        {withHolds.map((block) => (
          <div key={block.season}>
            <p className=" text-meta text-ink-3">
              {block.season} · {block.cap_holds ? formatMoney(block.cap_holds) : "amounts unpriced"}
              {block.cap_holds_exactness && block.cap_holds_exactness !== "exact" && (
                <span className="ml-1.5 rounded bg-orange-tint px-1 py-0.5 text-meta font-bold text-orange">{exactnessLabel(block.cap_holds_exactness)}</span>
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
                            onAddMove({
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
  );
}

export function EffectsSection({ seasons }: { seasons: ProjectionSeason[] }) {
  const withEffects = seasons.filter((block) => (block.effects ?? []).length > 0);
  if (withEffects.length === 0) return null;
  return (
    <div className="mt-4 rounded-control bg-surface p-4 shadow-hairline">
      <h2 className="text-ui font-bold text-ink">Scenario effects by season</h2>
      <div className="mt-3 space-y-3">
        {withEffects.map((block) => (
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
                  <span className={`rounded px-1 py-0.5 text-meta font-bold ${effect.exactness === "exact" ? "bg-surface-2 text-ink-3" : "bg-orange-tint text-orange"}`}>{exactnessLabel(effect.exactness)}</span>
                  {effect.disclosure && <span className="w-full text-meta leading-[1.5] text-ink-3">{effect.disclosure}</span>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </div>
  );
}
