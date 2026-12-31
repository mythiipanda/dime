import type { CSSProperties, ReactNode } from "react";
import { DatabaseIcon } from "@phosphor-icons/react/dist/ssr/Database";
import { playerHeadshotUrl, teamColor } from "../../lib/team-colors";
import { cn } from "../../lib/utils";
import { EvidenceTd, EvidenceTh } from "./EvidenceTable";
import { formatMeasure, measureColumnProfile, measureHeaderLabel, parseMeasure } from "../../lib/numeric-semantics";

function playerColumnKey(columns: readonly string[]): string | null {
  const exact = ["PLAYER", "player", "PLAYER_NAME", "player_name", "Player", "name", "Name"];
  for (const key of exact) if (columns.includes(key)) return key;
  return columns.find((c) => /^player$/i.test(c)) ?? null;
}

function PlayerCell({ nbaId, children }: { nbaId: unknown; children: ReactNode }) {
  const url = playerHeadshotUrl(nbaId);
  if (!url) return <>{children}</>;
  return (
    <span className="ds-player-cell">
      <img src={url} alt="" loading="lazy" className="ds-player-avatar" onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }} />
      <span className="min-w-0 break-words">{children}</span>
    </span>
  );
}

function heatStyle(row: Record<string, unknown>, column: string, stats: Map<string, { min: number; max: number }>): CSSProperties | undefined {
  const v = row[column];
  const st = stats.get(column);
  const measure = parseMeasure(v);
  if (!measure || !st || st.max <= st.min) return undefined;
  const t = (measure.sortValue - st.min) / (st.max - st.min);
  const pct = Math.round(4 + t * 14);
  return { backgroundImage: `linear-gradient(color-mix(in srgb, var(--accent) ${pct}%, transparent), color-mix(in srgb, var(--accent) ${pct}%, transparent))` };
}

function TeamCell({ value }: { value: unknown }) {
  const color = teamColor(value);
  if (!color) return <>{String(value)}</>;
  return (
    <span className="ds-team-cell">
      <span className="ds-team-dot" style={{ backgroundColor: color }} aria-hidden="true" />
      <span>{String(value)}</span>
    </span>
  );
}

const sourceNumber = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 17 });

function RecordValue({ literal, nbaId, column, value, profile, playerCol, teamCols }: { literal: boolean; nbaId: unknown; column: string; value: unknown; profile: ReturnType<typeof measureColumnProfile>; playerCol: string | null; teamCols: Set<string> }) {
  if (value == null || typeof value === "object") return <span className="text-ink-3" aria-label="Not available">-</span>;
  if (literal && typeof value === "string")
    return <span className="whitespace-pre-wrap [overflow-wrap:anywhere]">{value}</span>;
  if (literal && typeof value === "number" && !Number.isSafeInteger(value))
    return <>{profile.numeric ? sourceNumber.format(value) : String(value)}</>;
  if (column === playerCol) return <PlayerCell nbaId={nbaId}>{String(value)}</PlayerCell>;
  if (teamCols.has(column)) return <TeamCell value={value} />;
  const formatted = formatMeasure(value, profile);
  if (formatted) {
    const tone = formatted.tone === "good" ? " text-green" : formatted.tone === "bad" ? " text-red" : "";
    return <span className={`tabular-nums${tone}`}>{formatted.text}</span>;
  }
  if (typeof value === "number" && !Number.isInteger(value)) return <>{String(Number(value.toPrecision(4)))}</>;
  return <>{String(value)}</>;
}

export function RecordsTable({ rows, title, source, showHeading = true, nbaPlayerIds = false, sourceColumns }: {
  rows: Record<string, unknown>[]; title: string; source?: string; showHeading?: boolean;
  nbaPlayerIds?: boolean;
  sourceColumns?: readonly string[];
}) {
  const columns = sourceColumns ?? [...new Set(rows.flatMap((row) => Object.keys(row)))].filter((key) => rows.some((row) => row[key] == null || typeof row[key] !== "object"));
  const numStats = new Map<string, { min: number; max: number }>();
  const playerCol = playerColumnKey(columns);
  const nbaIdKey = nbaPlayerIds ? columns.find(key => /^player_?id$/i.test(key)) : undefined;
  const teamCols = new Set(columns.filter((c) => /^(team|tm|team_abbrev|teamabbr|abbreviation)$/i.test(c)));
  const profiles = new Map<string, ReturnType<typeof measureColumnProfile>>();
  for (const column of columns) {
    const values = rows.map(row => sourceColumns && typeof row[column] === "string" ? null : row[column]);
    profiles.set(column, measureColumnProfile(values, column, column.replaceAll("_", " ")));
    const vals = values.map(value => parseMeasure(value)?.sortValue).filter((v): v is number => typeof v === "number");
    if (vals.length >= 3 && vals.length === rows.length) {
      numStats.set(column, { min: Math.min(...vals), max: Math.max(...vals) });
    }
  }
  const numeric = new Set(columns.filter((column) => profiles.get(column)?.numeric));
  const identity = playerCol ?? columns.find(column => teamCols.has(column));
  const cellClass = (column: string, header = false) => cn(
    "py-2! @max-sm:px-2!",
    numeric.has(column) && "is-numeric",
    column === identity
      ? cn("sticky left-0 min-w-[min(42cqi,5rem)] max-w-[min(42cqi,14rem)] whitespace-normal! [overflow-wrap:anywhere] border-r border-line bg-surface", header ? "z-30" : "z-10")
      : header && "z-20",
  );
  return (
    <div className="ds-records">
      {showHeading && <div className="ds-records-heading"><DatabaseIcon size={16} aria-hidden="true" /><span className="min-w-0 break-words">{title}</span><span className="ds-records-count">{rows.length} {rows.length === 1 ? "record" : "records"}</span></div>}
      {rows.length > 0 && columns.length > 0 ? (
        <div className="ds-records-scroll @container" role="region" aria-label={`${title} records`} tabIndex={0}>
          <table className="ds-records-table">
            <caption className="sr-only">{title}</caption>
            <thead><tr>{columns.map(column => (
              <EvidenceTh numeric={numeric.has(column)} key={column} scope="col" className={cellClass(column, true)}>
                {sourceColumns ? column : measureHeaderLabel(column.replaceAll("_", " "), profiles.get(column)!)}
              </EvidenceTh>
            ))}</tr></thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {columns.map((column) => (
                    <EvidenceTd numeric={numeric.has(column)} key={column} className={cellClass(column)} style={heatStyle(row, column, numStats)}>
                      <RecordValue literal={!!sourceColumns} nbaId={nbaIdKey ? row[nbaIdKey] : undefined} column={column}
                        value={row[column]} profile={profiles.get(column)!} playerCol={playerCol} teamCols={teamCols} />
                    </EvidenceTd>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="ds-records-empty">No records available. Adjust the query or choose a different season.</p>}
      {source && <div className="ds-records-source"><span className="font-bold text-ink-2">Source</span><span>{source}</span></div>}
    </div>
  );
}
