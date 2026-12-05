import type { CSSProperties, ReactNode } from "react";
import { Database } from "lucide-react";
import { playerHeadshotUrl, teamColor } from "../../lib/team-colors";
import { EvidenceTd, EvidenceTh } from "./EvidenceTable";

function playerColumnKey(columns: string[]): string | null {
  const exact = ["PLAYER", "player", "PLAYER_NAME", "player_name", "Player", "name", "Name"];
  for (const key of exact) if (columns.includes(key)) return key;
  return columns.find((c) => /^player$/i.test(c)) ?? null;
}

function PlayerCell({ row, column, children }: { row: Record<string, unknown>; column: string; children: ReactNode }) {
  const idKey = Object.keys(row).find((k) => /^player_?id$/i.test(k));
  const url = idKey ? playerHeadshotUrl(row[idKey]) : null;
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
  if (typeof v !== "number" || !st || st.max <= st.min) return undefined;
  const t = (v - st.min) / (st.max - st.min);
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

export function RecordsTable({ rows, title, source }: { rows: Record<string, unknown>[]; title: string; source?: string }) {
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))].filter((key) => rows.some((row) => row[key] == null || typeof row[key] !== "object"));
  const numStats = new Map<string, { min: number; max: number }>();
  const playerCol = playerColumnKey(columns);
  const teamCols = new Set(columns.filter((c) => /^(team|tm|team_abbrev|teamabbr|abbreviation)$/i.test(c)));
  for (const column of columns) {
    const vals = rows.map((r) => r[column]).filter((v): v is number => typeof v === "number");
    if (vals.length >= 3 && vals.length === rows.length) {
      numStats.set(column, { min: Math.min(...vals), max: Math.max(...vals) });
    }
  }
  const numeric = new Set(columns.filter((column) => rows.some((row) => typeof row[column] === "number") && rows.every((row) => row[column] == null || typeof row[column] === "number")));
  return (
    <div className="ds-records">
      <div className="ds-records-heading"><Database size={14} aria-hidden="true" /><span className="min-w-0 break-words">{title}</span><span className="ds-records-count">{rows.length} {rows.length === 1 ? "record" : "records"}</span></div>
      {rows.length > 0 && columns.length > 0 ? (
        <div className="ds-records-scroll" role="region" aria-label={`${title} records`} tabIndex={0}>
          <table className="ds-records-table">
            <caption className="sr-only">{title}</caption>
            <thead><tr>{columns.map((column) => <EvidenceTh numeric={numeric.has(column)} key={column} scope="col" className={numeric.has(column) ? "is-numeric" : undefined}>{column.replaceAll("_", " ")}</EvidenceTh>)}</tr></thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex}>
                  {columns.map((column) => (
                    <EvidenceTd numeric={numeric.has(column)} key={column} className={numeric.has(column) ? "is-numeric" : undefined} style={heatStyle(row, column, numStats)}>
                      {row[column] == null || typeof row[column] === "object" ? <span className="text-ink-3" aria-label="Not available">-</span> : typeof row[column] === "number" && !Number.isInteger(row[column]) ? String(Number((row[column] as number).toPrecision(4))) : column === playerCol ? <PlayerCell row={row} column={column}>{String(row[column])}</PlayerCell> : teamCols.has(column) ? <TeamCell value={row[column]} /> : String(row[column])}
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
