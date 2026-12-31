"use client";

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { Button } from "@/components/ds/Button";
import { TextField } from "@/components/ds/TextField";
import { OverflowMenu, OverflowMenuItem } from "@/components/ds/OverflowMenu";
import type { ProjectionSeason } from "@/lib/planner";
import { formatMoneyCompact } from "@/lib/money";
import type { ScenarioMove } from "@/lib/capsheet-fixture";
import { pruneGroups, type MoveGroupsMap } from "@/lib/move-groups";
import { exactnessNote } from "@/lib/contract-labels";
import { mintObject, shareLink as objectShareLink } from "@/lib/objects-client";
import { MintedLink, copyToClipboard } from "@/components/dime/MintedLink";
import ScenarioMoveList from "@/components/dime/ScenarioMoveList";
import { ScenarioMoveExport } from "@/components/dime/ScenarioMoveExport";
import { desktopApp } from "@/lib/desktop";
import { BASE_SEASON, EXCEPTIONS, exceptionLabel, formatSeasonLabel, moveLabel } from "./planner-panels";

type GridRow = {
  player: string;
  cells: ({ salary: number; option?: string | null } | null)[];
};

const QUIET_ROW_ACTION = "opacity-0 transition-opacity duration-150 group-hover:opacity-100 group-focus-within:opacity-100 has-[[data-state=open]]:opacity-100 any-pointer-coarse:opacity-100 motion-reduce:transition-none";

function SigningForm({ onAdd, onClose, autoFocus = true }: { onAdd: (move: ScenarioMove) => void; onClose?: () => void; autoFocus?: boolean }) {
  const nameRef = useRef<HTMLInputElement>(null);
  const [signName, setSignName] = useState("");
  const [signAmount, setSignAmount] = useState("");
  const [signYears, setSignYears] = useState("1");
  const [signException, setSignException] = useState<string>("cap_room");
  const amount = Number(signAmount) * 1_000_000;
  const canAdd = signName.trim().length > 0 && Number.isFinite(amount) && amount > 0;
  useEffect(() => {
    if (autoFocus) nameRef.current?.focus();
  }, [autoFocus]);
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
    onClose?.();
  };
  return (
    <div id="signing-form" className="mt-3 grid gap-3 border-t border-line/70 pt-3">
      <label className="min-w-0">
        <span className="mb-1 block text-meta font-semibold text-ink-2">Player</span>
        <TextField ref={nameRef} value={signName} onChange={(event) => setSignName(event.target.value)} placeholder="Free agent name" className="w-full" />
      </label>
      <div className="grid grid-cols-[minmax(0,1fr)_5rem] gap-2">
        <label>
          <span className="mb-1 block text-meta font-semibold text-ink-2">Salary ($M/yr)</span>
          <TextField value={signAmount} onChange={(event) => setSignAmount(event.target.value)} inputMode="decimal" className="w-full" />
        </label>
        <label>
          <span className="mb-1 block text-meta font-semibold text-ink-2">Years</span>
          <TextField value={signYears} onChange={(event) => setSignYears(event.target.value)} inputMode="numeric" className="w-full" />
        </label>
      </div>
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
      <div className="flex flex-wrap justify-end gap-2 pt-0">
        {onClose && (
          <Button variant="quiet" size="sm" onClick={onClose}>
            Cancel
          </Button>
        )}
        <Button variant="accent" size="sm" onClick={submit} disabled={!canAdd}>
          Add signing
        </Button>
      </div>
    </div>
  );
}

export function ExtensionPanel({ target, onAdd, onCancel }: { target: string; onAdd: (move: ScenarioMove) => void; onCancel: () => void }) {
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
    <div className="mt-4 rounded-card bg-surface p-4 shadow-hairline">
      <p className="font-head text-base font-semibold tracking-tight text-ink">Extend {target}</p>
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
        <Button variant="accent" onClick={submit} disabled={!canAdd} className="h-[var(--control-md)]">
          Add extension
        </Button>
        <Button variant="quiet" onClick={onCancel} className="h-[var(--control-md)]">
          Cancel
        </Button>
      </div>
    </div>
  );
}

const PLAYER_COLUMN_WIDTH = 240;
const SEASON_COLUMN_WIDTH = 104;
const TOTAL_COLUMN_WIDTH = 96;
const LEDGER_STEP = 100_000;

function ledgerAmount(value: number): number {
  return Math.round(value / LEDGER_STEP) * LEDGER_STEP;
}

function formatLedgerAmount(value: number): string {
  return formatMoneyCompact(value);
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

let sharedMeasureCanvas: HTMLCanvasElement | null = null;

function canvasMeasureContext(): CanvasRenderingContext2D | null {
  if (typeof document === "undefined") return null;
  sharedMeasureCanvas ??= document.createElement("canvas");
  return sharedMeasureCanvas.getContext("2d");
}

const SEASON_COLUMN_PADDING = 10;
const SEASON_COLUMN_FALLBACK_WIDTH = 72;

type SeasonColumnFit = { compact: boolean; columnWidths: number[] };

function useSeasonColumnFit(ref: RefObject<HTMLElement | null>, columns: { season: string; contents: string[] }[], labelHints: string[]): SeasonColumnFit {
  const count = columns.length;
  const signature = JSON.stringify([columns.map((column) => [column.season, ...column.contents]), labelHints]);
  const [fit, setFit] = useState<SeasonColumnFit>({ compact: count > 2, columnWidths: columns.map(() => SEASON_COLUMN_FALLBACK_WIDTH) });
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const decide = () => {
      const width = node.clientWidth;
      const context = canvasMeasureContext();
      if (!width || !context || count === 0) {
        setFit({ compact: count > 2, columnWidths: columns.map(() => SEASON_COLUMN_FALLBACK_WIDTH) });
        return;
      }
      const style = getComputedStyle(node.querySelector("table") ?? node);
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      const measure = (text: string) => context.measureText(text).width;
      const labelNeed = Math.max(0, ...labelHints.map(measure)) + 10;
      const widthsFor = (compactHeaders: boolean) =>
        columns.map((column) =>
          Math.ceil(Math.max(measure(formatSeasonLabel(column.season, compactHeaders)), ...column.contents.map(measure), 0) + SEASON_COLUMN_PADDING),
        );
      const total = (widths: number[]) => widths.reduce((sum, entry) => sum + entry, labelNeed);
      const select = (widths: number[]) => {
        const uniform = widths.map(() => Math.max(...widths));
        return total(uniform) <= width ? uniform : widths;
      };
      const fullWidths = select(widthsFor(false));
      const compactWidths = select(widthsFor(true));
      const compact = total(fullWidths) > width && total(compactWidths) <= width;
      setFit({ compact, columnWidths: compact ? compactWidths : fullWidths });
    };
    decide();
    let settled = false;
    if (typeof document !== "undefined" && document.fonts?.ready) {
      document.fonts.ready.then(() => {
        if (!settled) decide();
      }).catch(() => undefined);
    }
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(decide);
    observer?.observe(node);
    window.addEventListener("resize", decide);
    return () => {
      settled = true;
      observer?.disconnect();
      window.removeEventListener("resize", decide);
    };
  }, [ref, count, signature]);
  return fit;
}

function LedgerAmount({ value, option, amountClassName = "" }: { value: number | null; option?: string | null; amountClassName?: string }) {
  const amount = <span className={`ds-data-cell min-w-0 flex-1 text-right ${amountClassName}`}>{value == null ? "-" : formatLedgerAmount(value)}</span>;
  return (
    <span className="flex w-full items-baseline justify-end whitespace-nowrap">
      {amount}
      <span
        aria-hidden="true"
        className="ml-[var(--table-marker-gap)] flex w-[var(--table-marker-width)] shrink-0 items-baseline justify-start whitespace-nowrap text-[0.64em] font-bold uppercase leading-none tracking-[0.05em] text-ink-3"
      >
        {option ? (option === "team" ? "TO" : "PO") : ""}
      </span>
      {option ? <span className="sr-only">{option} option</span> : null}
    </span>
  );
}

function PayrollCell({ cell }: { cell: GridRow["cells"][number] }) {
  return (
    <td className={`py-1 pl-[var(--table-cell-x)] pr-[var(--table-cell-x)] text-right ${cell ? "text-ink" : "text-ink-3"}`}>
      <LedgerAmount value={cell?.salary ?? null} option={cell?.option} />
    </td>
  );
}

function freeAgentContext(cells: GridRow["cells"], seasons: ProjectionSeason[]): string | null {
  let lastIndex = -1;
  cells.forEach((cell, index) => {
    if (cell) lastIndex = index;
  });
  if (lastIndex < 0 || lastIndex >= seasons.length - 1) return null;
  for (let index = 0; index <= lastIndex; index += 1) {
    if (!cells[index]) return null;
  }
  if (cells[lastIndex]?.option) return null;
  const finalSeason = seasons[lastIndex]?.season;
  if (!finalSeason) return null;
  const startYear = Number(finalSeason.slice(0, 4));
  if (!Number.isFinite(startYear)) return null;
  return `FA ${startYear + 1}`;
}

export function PayrollGrid({ team, seasons, rows, editing, onAddMove, onExtend }: { team: string; seasons: ProjectionSeason[]; rows: GridRow[]; editing: boolean; onAddMove: (move: ScenarioMove) => void; onExtend: (player: string) => void }) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const overflowX = useHorizontalOverflow(scrollRef);
  const tableWidth = PLAYER_COLUMN_WIDTH + seasons.length * SEASON_COLUMN_WIDTH + TOTAL_COLUMN_WIDTH;
  const displayRows = rows.map((row) => ({
    ...row,
    cells: row.cells.map((cell) => (cell ? { ...cell, salary: ledgerAmount(cell.salary) } : null)),
    context: freeAgentContext(row.cells, seasons),
  }));
  const displaySeasons = seasons.map((block) => ({ ...block, pay_after: ledgerAmount(block.pay_after) }));
  const edgeLine = overflowX ? "border-line-strong" : "border-line/60";
  return (
    <div className="mt-3 w-full max-w-full overflow-hidden border-y border-line">
      <div
        ref={scrollRef}
        role="region"
        aria-label="Cap planner payroll projection"
        tabIndex={0}
        className="overflow-x-auto overscroll-x-contain [contain:paint] focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
      >
        <table className="w-full table-fixed border-collapse text-ui" style={{ minWidth: `${tableWidth}px` }}>
          <thead>
            <tr className="text-left">
              <th scope="col" className={`ds-table-header sticky left-0 top-0 z-30 w-[10.625rem] border-b border-r sm:w-[15rem] ${edgeLine} bg-page px-3 py-2 text-left`}>Player</th>
              {seasons.map((block) => (
                <th key={block.season} scope="col" className="ds-table-header sticky top-0 z-20 border-b border-line/70 bg-page px-[var(--table-cell-x)] py-2 text-right">
                  {formatSeasonLabel(block.season)}
                </th>
              ))}
              <th scope="col" className={`ds-table-header sticky top-0 z-20 w-24 border-b border-l ${edgeLine} bg-page px-2 py-2 text-right`}>Total</th>
            </tr>
          </thead>
        <tbody>
          {displayRows.map((row) => (
            <tr key={row.player} className="group border-b border-line/80 transition-colors last:border-0 hover:bg-surface-2/50">
              <th scope="row" className={`sticky left-0 z-10 border-r ${edgeLine} bg-page px-3 py-1 h-11 text-left font-medium text-ink transition-colors group-hover:bg-surface-2`}>
                <span className="relative flex min-w-0 items-baseline pr-8 any-pointer-coarse:pr-12">
                  <span className="min-w-0 truncate">{row.player}</span>
                  {row.context && <span className="ml-2 shrink-0 text-meta font-normal tabular-nums text-ink-3">{row.context}</span>}
                  {editing && (
                    <span className={`absolute right-0 top-1/2 flex -translate-y-1/2 items-center rounded bg-page group-hover:bg-surface-2 [&_button]:text-ink-3 ${QUIET_ROW_ACTION}`}>
                      <OverflowMenu label={`Actions for ${row.player}`} size="icon">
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
              <td className={`ds-data-cell border-l ${edgeLine} bg-page px-2 py-1 text-right font-semibold text-ink-2 transition-colors group-hover:bg-surface-2`}>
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
            <th scope="row" style={{ borderTopColor: "var(--line-strong)" }} className={`sticky left-0 z-10 border-r border-t ${edgeLine} bg-surface-2 px-3 py-2 text-left text-ui font-semibold text-ink-2`}>Payroll</th>
            {displaySeasons.map((block) => (
              <td key={block.season} className="border-t border-line-strong px-[var(--table-cell-x)] py-2 text-right font-bold text-ink">
                <LedgerAmount value={block.pay_after} amountClassName="font-bold" />
              </td>
            ))}
            <td style={{ borderTopColor: "var(--line-strong)" }} className={`ds-data-cell border-l border-t ${edgeLine} bg-surface-2 px-2 py-2 text-right font-bold text-ink`}>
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
  const [signingToggled, setSigningToggled] = useState<boolean | null>(null);
  const signingTriggerRef = useRef<HTMLButtonElement>(null);
  const signingOpen = signingToggled ?? (editing && moves.length === 0);

  function closeSigningForm() {
    setSigningToggled(false);
    window.setTimeout(() => signingTriggerRef.current?.focus(), 0);
  }

  function addMove(move: ScenarioMove) {
    onChange([...moves, move]);
  }

  function mintShare() {
    if (moves.length === 0 || share.phase === "minting") return;
    setShare({ phase: "minting" });
    mintObject("cap_scenario", `${team} planner scenario, ${formatSeasonLabel(BASE_SEASON)}`, {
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

  const shareChanged = share.phase === "minted" && JSON.stringify(moves) !== JSON.stringify(share.moves);

  return (
    <section aria-labelledby="planner-scenario-title" className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex min-w-0 items-baseline gap-3">
          <h3 id="planner-scenario-title" className="text-ui font-semibold text-ink">Scenario</h3>
          {moves.length > 0 && <p className="shrink-0 text-meta tabular-nums text-ink-3">{moves.length} {moves.length === 1 ? "move" : "moves"}</p>}
        </div>
      </div>
      {editing && (
        <div className="mt-3">
          <Button ref={signingTriggerRef} size="sm" variant="secondary" aria-expanded={signingOpen} aria-controls="signing-form" onClick={() => setSigningToggled(!signingOpen)}>
            Sign a free agent
          </Button>
          {signingOpen && <SigningForm onAdd={addMove} onClose={closeSigningForm} autoFocus={signingToggled !== null} />}
        </div>
      )}
      {moves.length > 0 && (
        <div className="mt-2 space-y-2">
          <ScenarioMoveList moves={moves} groups={groups} labels={{ describe: moveLabel }} onChange={onChange} reorderable={editing} numbered />
        </div>
      )}
      {editing && moves.length > 0 && (share.phase !== "minted" || shareChanged) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {desktopApp ? (
            <ScenarioMoveExport team={team} season={BASE_SEASON} moves={moves} groups={groups} describe={moveLabel} />
          ) : (
            <Button size="sm" variant="quiet" onClick={mintShare} disabled={share.phase === "minting"}>
              {share.phase === "minting" ? "Sharing…" : share.phase === "minted" ? "Share updated" : "Share scenario"}
            </Button>
          )}
        </div>
      )}
      {moves.length > 0 && share.phase === "minted" && (
        <div className="mt-3">
          <MintedLink
            link={share.link}
            copied={share.copied}
            onCopy={copyShare}
            note={
              <>
                Recipients see these moves projected when they open the link.
                {shareChanged
                  ? " This link keeps the earlier moves. Share again for a new link."
                  : " Later edits here are not included."}
              </>
            }
          />
        </div>
      )}
      {moves.length > 0 && share.phase === "error" && <p className="mt-2 text-meta leading-[1.45] text-red">The scenario couldn&apos;t be shared. Your moves are untouched; try again.</p>}
    </section>
  );
}

const EXCEPTION_ORDER = ["ntmle", "tmle", "bae", "room_exception"] as const;

type ExceptionEntry = NonNullable<ProjectionSeason["exceptions"]>[number];

function exceptionRowLabel(name: string): string {
  if (name === "ntmle") return "Non-tax MLE";
  if (name === "tmle") return "Tax MLE";
  if (name === "bae") return "Bi-annual";
  return "Room exception";
}

function formatExceptionMillions(value: number): string {
  const sign = value < 0 ? "−" : "";
  return `${sign}$${(Math.abs(value) / 1_000_000).toFixed(1)}M`;
}

function exceptionCellStatus(row: ExceptionEntry): { color: string; label: string } | null {
  if (row.exceeds != null) return { color: "var(--red)", label: "over limit" };
  if (row.unavailable) return { color: "var(--red)", label: "unavailable" };
  if (row.hard_caps) return { color: "var(--orange)", label: "hard cap" };
  return null;
}

function exceptionColumnContents(block: ProjectionSeason, mechanisms: readonly string[], showUsed: boolean): string[] {
  return mechanisms.flatMap((name) => {
    const row = (block.exceptions ?? []).find((entry) => entry.exception === name);
    if (!row) return [];
    const contents = [formatExceptionMillions(row.remaining)];
    if (row.used > 0 && showUsed) contents.push(`${formatExceptionMillions(row.used)} used`);
    const status = exceptionCellStatus(row);
    if (status) contents.push(status.label);
    return contents;
  });
}

export function ExceptionsTable({ seasons }: { seasons: ProjectionSeason[] }) {
  const visible = seasons.filter((block) => (block.exceptions ?? []).length > 0);
  const mechanisms = EXCEPTION_ORDER.filter((name) => visible.some((block) => (block.exceptions ?? []).some((entry) => entry.exception === name)));
  const fitRef = useRef<HTMLDivElement>(null);
  const showUsed = visible.length <= 2;
  const columns = visible.map((block) => ({ season: block.season, contents: exceptionColumnContents(block, mechanisms, showUsed) }));
  const fit = useSeasonColumnFit(fitRef, columns, mechanisms.map(exceptionRowLabel));
  if (visible.length === 0 || mechanisms.length === 0) return null;
  return (
    <section aria-labelledby="planner-exceptions-title" className="mt-6 max-w-full border-t border-line-soft pt-4">
      <h3 id="planner-exceptions-title" className="text-ui font-semibold text-ink">Exceptions</h3>
      <div ref={fitRef}>
      <table className="mt-2 w-full table-fixed border-collapse text-meta" aria-label="Available exception amounts by mechanism and season">
        <colgroup>
          <col />
          {visible.map((block, index) => <col key={block.season} style={{ width: fit.columnWidths[index] }} />)}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className="pb-1 pr-2 text-left font-semibold leading-4 text-ink-3">
              <span className="sr-only">Mechanism</span>
            </th>
            {visible.map((block) => (
              <th key={block.season} scope="col" aria-label={block.season} className="pb-1 pl-2 text-right font-semibold leading-4 text-ink-3">
                <span aria-hidden="true">{formatSeasonLabel(block.season, fit.compact)}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {mechanisms.map((name) => (
            <tr key={name} className="border-t border-line/70">
              <th scope="row" className="py-1 pr-2 text-left align-top font-medium leading-4 text-ink-2">{exceptionRowLabel(name)}</th>
              {visible.map((block) => {
                const row = (block.exceptions ?? []).find((entry) => entry.exception === name);
                if (!row) return <td key={block.season} className="py-1 pl-2 text-right align-top leading-4 text-ink-3">—</td>;
                const status = exceptionCellStatus(row);
                return (
                  <td key={block.season} className="py-1 pl-2 text-right align-top leading-4">
                    <span className={`whitespace-nowrap font-medium tabular-nums ${row.unavailable ? "text-ink-3" : "text-ink"}`}>
                      {formatExceptionMillions(row.remaining)}
                    </span>
                    {row.used > 0 && showUsed && (
                      <span className="mt-0 block whitespace-nowrap text-meta leading-3 text-ink-3">
                        {formatExceptionMillions(row.used)} used
                      </span>
                    )}
                    {status && (
                      <span className="mt-0 block text-meta font-semibold leading-3" style={{ color: status.color }}>
                        {status.label}
                      </span>
                    )}
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      </div>
    </section>
  );
}

type CapHoldCell = { amount: number | null; fa_type: string } | null;

const FA_TYPE_PRESENTATION: Record<string, string> = {
  ufa: "UFA",
  rfa: "RFA",
  bird: "Bird rights",
  early_bird: "Early Bird rights",
  "early bird": "Early Bird rights",
  non_bird: "Non-Bird rights",
  "non-bird": "Non-Bird rights",
  team_option: "Team option",
  player_option: "Player option",
  two_way: "Two-way",
  non_guaranteed: "Non-guaranteed",
};

function faTypePresentation(raw: string): string | null {
  const key = raw.trim().toLowerCase();
  if (!key) return null;
  return FA_TYPE_PRESENTATION[key] ?? null;
}

function capHoldRows(withHolds: ProjectionSeason[]): { player: string; faTypes: string[]; cells: CapHoldCell[] }[] {
  const players = [...new Set(withHolds.flatMap((block) => (block.cap_hold_details ?? []).map((hold) => hold.player)))];
  return players
    .map((player) => {
      const cells = withHolds.map((block) => {
        const hold = (block.cap_hold_details ?? []).find((entry) => entry.player === player);
        return hold ? { amount: hold.amount, fa_type: hold.fa_type } : null;
      });
      const faTypes = [
        ...new Set(
          cells
            .filter((cell): cell is NonNullable<CapHoldCell> => cell != null)
            .map((cell) => faTypePresentation(cell.fa_type))
            .filter((label): label is string => label != null),
        ),
      ];
      return { player, faTypes, cells };
    })
    .sort((a, b) => {
      const aFirst = a.cells.find((cell) => cell?.amount != null)?.amount ?? 0;
      const bFirst = b.cells.find((cell) => cell?.amount != null)?.amount ?? 0;
      if (aFirst !== bFirst) return bFirst - aFirst;
      return a.player.localeCompare(b.player);
    });
}

function CapHoldAmount({ cell }: { cell: CapHoldCell }) {
  if (!cell) return <>—</>;
  if (cell.amount == null) {
    return (
      <>
        <span aria-hidden="true">†</span>
        <span className="sr-only">amount unknown</span>
      </>
    );
  }
  return <>{formatMoneyCompact(cell.amount)}</>;
}

function capHoldTotalLabel(amount: number | null | undefined): string {
  return amount != null ? formatMoneyCompact(amount) : "—";
}

function capHoldTotalsNote(blocks: ProjectionSeason[]): string | null {
  const caveats = blocks
    .map((block) => exactnessNote(block.cap_holds_exactness))
    .filter((note): note is string => note != null && note !== "user-entered");
  if (caveats.length === 0) return null;
  if (caveats.some((note) => note === "unverified" || note === "unresolved")) return "Hold totals are unverified";
  if (caveats.some((note) => note === "approximate")) return "Hold totals are approximate";
  return "Hold totals are estimated";
}

function capHoldCellText(cell: CapHoldCell): string {
  if (!cell) return "—";
  return cell.amount != null ? formatMoneyCompact(cell.amount) : "†";
}

export function CapHoldsSection({ seasons, editing, onAddMove }: { seasons: ProjectionSeason[]; editing: boolean; onAddMove: (move: ScenarioMove) => void }) {
  const withHolds = seasons.filter((block) => (block.cap_hold_details ?? []).length > 0);
  const rows = capHoldRows(withHolds);
  const fitRef = useRef<HTMLDivElement>(null);
  const columns = withHolds.map((block, index) => ({
    season: block.season,
    contents: [...rows.map((row) => capHoldCellText(row.cells[index])), capHoldTotalLabel(block.cap_holds)],
  }));
  const labelHints = [...rows.flatMap((row) => [...row.player.split(/\s+/), ...row.faTypes.flatMap((type) => type.split(/\s+/))]), "Total"];
  const fit = useSeasonColumnFit(fitRef, columns, labelHints);
  if (!editing) return null;
  if (withHolds.length === 0) return null;
  const hasUnknownAmount = rows.some((row) => row.cells.some((cell) => cell != null && cell.amount == null));
  const totalsNote = capHoldTotalsNote(withHolds);
  return (
    <section aria-labelledby="planner-capholds-title" className="mt-6 max-w-full border-t border-line-soft pt-4">
      <h3 id="planner-capholds-title" className="text-ui font-semibold text-ink">Cap holds</h3>
      <div ref={fitRef}>
      <table className="mt-2 w-full table-fixed border-collapse text-meta" aria-label="Cap hold amounts by player and season">
        <colgroup>
          <col />
          {withHolds.map((block, index) => <col key={block.season} style={{ width: fit.columnWidths[index] }} />)}
        </colgroup>
        <thead>
          <tr>
            <th scope="col" className="pb-1 pr-2 text-left font-semibold leading-4 text-ink-3">
              <span className="sr-only">Player</span>
            </th>
            {withHolds.map((block) => (
              <th key={block.season} scope="col" aria-label={block.season} className="pb-1 pl-2 text-right font-semibold leading-4 text-ink-3">
                <span aria-hidden="true">{formatSeasonLabel(block.season, fit.compact)}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const renounceable = row.cells
              .map((cell, index) => ({ cell, season: withHolds[index].season }))
              .filter((entry): entry is { cell: NonNullable<CapHoldCell>; season: string } => entry.cell?.amount != null);
            return (
              <tr key={row.player} className="group border-t border-line/70 transition-colors hover:bg-surface-2/40 motion-reduce:transition-none">
                <th scope="row" className="py-1 pr-2 text-left align-top font-medium leading-4 text-ink-2">
                  <span className="relative block min-w-0">
                    <span className="block min-w-0 break-words text-ink">{row.player}</span>
                    {row.faTypes.length > 0 && <span className="mt-0 block min-w-0 break-words font-normal leading-3 text-ink-3">{row.faTypes.join(", ")}</span>}
                    {renounceable.length > 0 && (
                      <span className={`absolute -right-2 top-0 ${QUIET_ROW_ACTION}`}>
                        <OverflowMenu label={`Renounce cap holds for ${row.player}`} size="icon">
                          {renounceable.map((entry) => (
                            <OverflowMenuItem
                              key={entry.season}
                              onSelect={() => onAddMove({ kind: "renounce", player: row.player, season: entry.season })}
                            >
                              Renounce in {formatSeasonLabel(entry.season)}
                            </OverflowMenuItem>
                          ))}
                        </OverflowMenu>
                      </span>
                    )}
                  </span>
                </th>
                {row.cells.map((cell, index) => (
                  <td key={withHolds[index].season} className={`py-1 pl-2 text-right align-top leading-4 ${cell ? "text-ink" : "text-ink-3"}`}>
                    <span className="whitespace-nowrap font-medium tabular-nums"><CapHoldAmount cell={cell} /></span>
                  </td>
                ))}
              </tr>
            );
          })}
        </tbody>
        <tfoot>
          <tr className="border-t border-line-strong">
            <th scope="row" className="py-1 pr-2 text-left align-top font-semibold leading-4 text-ink-2">Total</th>
            {withHolds.map((block) => (
              <td key={block.season} className="py-1 pl-2 text-right align-top font-semibold leading-4 text-ink">
                <span className="whitespace-nowrap tabular-nums">{capHoldTotalLabel(block.cap_holds)}</span>
              </td>
            ))}
          </tr>
        </tfoot>
      </table>
      </div>
      {(hasUnknownAmount || totalsNote) && (
        <div className="mt-2 space-y-1 text-meta text-ink-3">
          {hasUnknownAmount && <p>† amount unknown</p>}
          {totalsNote && <p>{totalsNote}</p>}
        </div>
      )}
    </section>
  );
}

export function EffectsSection({ seasons }: { seasons: ProjectionSeason[] }) {
  const withEffects = seasons.filter((block) => (block.effects ?? []).length > 0);
  if (withEffects.length === 0) return null;
  return (
    <section aria-labelledby="planner-effects-title" className="mt-6 border-t border-line-soft pt-4">
      <h3 id="planner-effects-title" className="text-ui font-semibold text-ink">Scenario effects</h3>
      <div className="mt-2 space-y-3">
        {withEffects.map((block) => (
          <div key={block.season}>
            <p className="text-meta text-ink-3">{formatSeasonLabel(block.season)}</p>
            <ul className="mt-1 space-y-1">
              {(block.effects ?? []).map((effect, i) => (
                <li key={i} className="flex flex-wrap items-baseline gap-x-2 text-ui">
                  <span className="text-ink-2">{effect.detail}</span>
                  <span className={`ds-data-sm ${effect.delta >= 0 ? "text-ink" : "text-ink-2"}`}>
                    {effect.delta >= 0 ? "+" : "−"}
                    {formatMoneyCompact(Math.abs(effect.delta))}
                  </span>
                  {exactnessNote(effect.exactness) && <span className="text-meta text-ink-3">{exactnessNote(effect.exactness)}</span>}
                  {effect.disclosure && <span className="w-full text-meta leading-[1.5] text-ink-3">{effect.disclosure}</span>}
                </li>
              ))}
            </ul>
          </div>
        ))}
      </div>
    </section>
  );
}
