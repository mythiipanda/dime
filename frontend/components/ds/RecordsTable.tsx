import { Database } from "lucide-react";
import { EvidenceTd, EvidenceTh } from "./EvidenceTable";

export function RecordsTable({ rows, title, source }: { rows: Record<string, unknown>[]; title: string; source?: string }) {
  const columns = [...new Set(rows.flatMap((row) => Object.keys(row)))].filter((key) => rows.some((row) => row[key] == null || typeof row[key] !== "object"));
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
                    <EvidenceTd numeric={numeric.has(column)} key={column} className={numeric.has(column) ? "is-numeric" : undefined}>
                      {row[column] == null || typeof row[column] === "object" ? <span className="text-ink-3" aria-label="Not available">-</span> : typeof row[column] === "number" && !Number.isInteger(row[column]) ? String(Number((row[column] as number).toPrecision(4))) : String(row[column])}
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
