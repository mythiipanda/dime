"use client";

import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { ArrowDown, ArrowLeft, ArrowRight, ArrowUp } from "lucide-react";
import { Button } from "@/components/ds/Button";
import { EvidenceTd, EvidenceTh } from "@/components/ds/EvidenceTable";
import { EvidenceFootnote } from "@/components/ds/EvidenceFootnote";
import { DataBar, DataBarScale } from "@/components/ds/DataBar";
import { playerHeadshotUrl, teamColor } from "@/lib/team-colors";
import { StatusPill } from "@/components/ds/StatusPill";

export type ArtifactColumn = { key: string; label: string; numeric?: boolean; sparkline?: boolean };

const TEAM_NAME_TO_ABBR: Record<string, string> = {
  "atlanta hawks": "ATL", "boston celtics": "BOS", "brooklyn nets": "BKN",
  "charlotte hornets": "CHA", "chicago bulls": "CHI", "cleveland cavaliers": "CLE",
  "dallas mavericks": "DAL", "denver nuggets": "DEN", "detroit pistons": "DET",
  "golden state warriors": "GSW", "houston rockets": "HOU", "indiana pacers": "IND",
  "la clippers": "LAC", "los angeles clippers": "LAC", "los angeles lakers": "LAL",
  "memphis grizzlies": "MEM", "miami heat": "MIA", "milwaukee bucks": "MIL",
  "minnesota timberwolves": "MIN", "new orleans pelicans": "NOP", "new york knicks": "NYK",
  "oklahoma city thunder": "OKC", "orlando magic": "ORL", "philadelphia 76ers": "PHI",
  "phoenix suns": "PHX", "portland trail blazers": "POR", "sacramento kings": "SAC",
  "san antonio spurs": "SAS", "toronto raptors": "TOR", "utah jazz": "UTA",
  "washington wizards": "WAS",
};

function teamIdentityColor(text: string): string | null {
  const direct = teamColor(text);
  if (direct) return direct;
  const abbr = TEAM_NAME_TO_ABBR[text.trim().toLowerCase()];
  return abbr ? teamColor(abbr) : null;
}

type Measure = { value: number; unit: string; signed: boolean };

function parseMeasure(value: unknown): Measure | null {
  if (typeof value === "number") return Number.isFinite(value) ? { value, unit: "", signed: false } : null;
  if (typeof value !== "string") return null;
  const match = value.trim().match(/^([+-]?(?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d+)?)\s*(%|pts?|x)?$/i);
  if (!match) return null;
  const num = Number(match[1].replace(/,/g, ""));
  if (!Number.isFinite(num)) return null;
  return { value: num, unit: match[2] ?? "", signed: match[1].trim().startsWith("+") };
}

function statusTone(text: string): "good" | "bad" | "neutral" | null {
  const t = text.trim().toLowerCase();
  if (/^(yes|legal|allowed|true|valid|approved|pass|passed|compliant|ok)$/.test(t)) return "good";
  if (/^(no|illegal|blocked|false|invalid|rejected|fail|failed|prohibited|not allowed|non-compliant)$/.test(t)) return "bad";
  if (/^(yes \(.*\)|no \(.*\))$/.test(t)) return t.startsWith("yes") ? "good" : "bad";
  return null;
}

function Sparkline({ values }: { values: number[] }) {
  if (!Array.isArray(values) || values.length < 2) return <span aria-label="Not available" className="text-ink-3">-</span>;
  const width = 64;
  const height = 16;
  const pad = 1.5;
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min || 1;
  const step = (width - pad * 2) / (values.length - 1);
  const points = values.map((value, index) => {
    const x = pad + index * step;
    const y = height - pad - ((value - min) / span) * (height - pad * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const last = values[values.length - 1];
  const endX = pad + (values.length - 1) * step;
  const endY = height - pad - ((last - min) / span) * (height - pad * 2);
  const label = `${values.length}-point trend, latest ${Number.isInteger(last) ? last : last.toFixed(1)}, range ${Number.isInteger(min) ? min : min.toFixed(1)} to ${Number.isInteger(max) ? max : max.toFixed(1)}`;
  return (
    <span className="inline-flex items-center gap-1.5 align-middle">
      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={label} className="shrink-0">
        <polyline points={points.join(" ")} fill="none" stroke="var(--ink-2)" strokeWidth={1.5} strokeLinejoin="round" strokeLinecap="round" />
        <circle cx={endX} cy={endY} r={2} fill="var(--ink)" />
      </svg>
      <span className="text-meta tabular-nums text-ink-3">{Number.isInteger(last) ? last : last.toFixed(1)}</span>
    </span>
  );
}

export default function ArtifactTable<T extends (string | number | null | number[])[]>({
  columns: rawColumns,
  rows,
  renderCell,
  title = "Evidence table",
  footnote,
  registerExport,
}: {
  columns: ArtifactColumn[];
  rows: T[];
  renderCell?: (row: T, col: number) => ReactNode;
  title?: string;
  footnote?: string;
  registerExport?: (exportCsv: (() => void) | null) => void;
}) {
  const columns = useMemo(() => rawColumns.map((column, i) => {
    if (column.numeric || column.sparkline) return column;
    let total = 0;
    let measures = 0;
    for (const row of rows) {
      const value = row[i];
      if (value == null || value === "" || Array.isArray(value)) continue;
      total += 1;
      if (parseMeasure(value)) measures += 1;
    }
    return total >= 2 && measures / total >= 0.8 ? { ...column, numeric: true } : column;
  }), [rawColumns, rows]);
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const [cursor, setCursor] = useState<number | null>(null);
  const regionRef = useRef<HTMLDivElement>(null);
  const hintId = useId();
  const [scroll, setScroll] = useState({ left: false, right: false, x: false, up: false, down: false, y: false });
  const [visibleRange, setVisibleRange] = useState<[number, number] | null>(null);
  const measureScroll = useCallback(() => {
    const region = regionRef.current;
    if (!region) return;
    setScroll({
      left: region.scrollLeft > 1,
      right: region.scrollLeft + region.clientWidth < region.scrollWidth - 1,
      x: region.scrollWidth > region.clientWidth + 1,
      up: region.scrollTop > 1,
      down: region.scrollHeight > region.clientHeight + 1 && region.scrollTop + region.clientHeight < region.scrollHeight - 1,
      y: region.scrollHeight > region.clientHeight + 1,
    });
    if (region.scrollHeight > region.clientHeight + 1) {
      const regionRect = region.getBoundingClientRect();
      const headerBottom = (region.querySelector("thead")?.getBoundingClientRect().bottom ?? regionRect.top) + 1;
      let first = -1;
      let last = -1;
      region.querySelectorAll("tbody tr").forEach((tr, index) => {
        const rect = tr.getBoundingClientRect();
        if (rect.top >= headerBottom - 1 && rect.bottom <= regionRect.bottom + 1) {
          if (first < 0) first = index;
          last = index;
        }
      });
      setVisibleRange(current => {
        const next: [number, number] | null = first >= 0 ? [first, last] : null;
        return current && next && current[0] === next[0] && current[1] === next[1] ? current : next;
      });
    } else {
      setVisibleRange(current => current === null ? current : null);
    }
  }, []);
  useEffect(() => {
    measureScroll();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measureScroll);
    if (regionRef.current) {
      observer?.observe(regionRef.current);
      const table = regionRef.current.querySelector("table");
      if (table) observer?.observe(table);
    }
    window.addEventListener("resize", measureScroll);
    return () => { observer?.disconnect(); window.removeEventListener("resize", measureScroll); };
  }, [measureScroll, columns, rows]);
  const exportCsv = () => {
    const escape = (value: string) => /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
    const cellText = (value: unknown) => Array.isArray(value) ? (value as number[]).join(" ") : value == null ? "" : String(value);
    const lines = [columns.map(col => escape(col.label)).join(",")];
    for (const row of sorted) lines.push(columns.map((_, i) => escape(cellText(row[i]))).join(","));
    const blob = new Blob([lines.join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
    const link = document.createElement("a");
    link.href = URL.createObjectURL(blob);
    link.download = `${title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "table"}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  };

  useEffect(() => {
    if (!registerExport) return;
    registerExport(exportCsv);
    return () => registerExport(null);
  });

  const scrollColumns = (direction: number) => {
    const region = regionRef.current;
    region?.scrollBy({ left: direction * region.clientWidth * 0.75, behavior: "auto" });
  };

  const scrollRows = (direction: number) => {
    const region = regionRef.current;
    region?.scrollBy({ top: direction * region.clientHeight * 0.75, behavior: "auto" });
  };

  const sorted = useMemo(() => {
    if (!sort) return rows;
    const arr = [...rows];
    arr.sort((ra, rb) => {
      const va = ra[sort.col];
      const vb = rb[sort.col];
      if (va == null || va === "") return vb == null || vb === "" ? 0 : 1;
      if (vb == null || vb === "") return -1;
      const cmp =
        typeof va === "number" && typeof vb === "number"
          ? va - vb
          : String(va).localeCompare(String(vb));
      return cmp * sort.dir;
    });
    return arr;
  }, [rows, sort]);

  useEffect(() => {
    if (sort) regionRef.current?.scrollTo({ top: 0, behavior: "auto" });
  }, [sort]);

  const toggle = (i: number) =>
    setSort((s) =>
      s && s.col === i
        ? { col: i, dir: s.dir === 1 ? -1 : 1 }
        : { col: i, dir: columns[i].numeric ? -1 : 1 }
    );

  const numericValue = (value: unknown, numericFlag?: boolean): number | null => {
    const measure = parseMeasure(value);
    if (!measure) return null;
    if (typeof value === "number") return measure.value;
    const noisy = /^-?\d+\.\d{4,}$/.test((value as string).trim());
    return numericFlag || noisy ? measure.value : null;
  };

  const rangeByColumn = useMemo(() => columns.map((column, i) => {
    const values = rows.map(row => numericValue(row[i], column.numeric)).filter((value): value is number => value != null);
    if (values.length < 3) return null;
    const min = Math.min(...values);
    const max = Math.max(...values);
    return max > min ? { min, max } : null;
  }), [columns, rows]);

  const isIdKey = (key: string | undefined) => /(^|_)id$/i.test((key ?? "").trim());
  const isOrdinalColumn = (column: ArtifactColumn) => /(^|_)(rank|order)$/i.test((column.key ?? "").trim()) || /^(rank|order)$/i.test((column.label ?? "").trim());
  const hasOrdinalColumn = columns.some(isOrdinalColumn);
  const primaryNumericCol = useMemo(() => columns.findIndex((column, i) => column.numeric && !isIdKey(column.key) && !isOrdinalColumn(column) && rangeByColumn[i]), [columns, rangeByColumn]);

  const showRank = sorted.length >= 10 && !hasOrdinalColumn;
  const emphasisCol = sort?.col ?? (primaryNumericCol >= 0 ? primaryNumericCol : -1);

  const emphasisBarScale = useMemo(() => {
    if (emphasisCol < 0) return null;
    const column = columns[emphasisCol];
    if (!column?.numeric) return null;
    const key = (column.key ?? "").toLowerCase();
    const label = (column.label ?? "").toLowerCase();
    if (/season|year/.test(key) || /season|year/.test(label)) return null;
    const range = rangeByColumn[emphasisCol];
    if (!range || range.min < 0 || range.max <= 0) return null;
    let lo = 0;
    if (range.min / range.max >= 0.5) {
      const spread = range.max - range.min;
      const step = 10 ** Math.floor(Math.log10(spread));
      let floor = Math.floor(range.min / step) * step;
      const fraction = (base: number) => (range.min - base) / (range.max - base);
      if (fraction(floor) < 0.05) floor -= step;
      if (floor >= 0 && fraction(floor) <= 0.5) lo = floor;
    }
    return { lo, hi: range.max, max: range.max };
  }, [columns, emphasisCol, rangeByColumn]);

  const precisionByColumn = useMemo(() => columns.map((column, i) => {
    const values = rows.map(row => numericValue(row[i], column.numeric)).filter((value): value is number => value != null);
    if (!values.length) return null;
    if (values.every(value => Number.isInteger(value))) return 0;
    if (values.every(value => Math.abs(value) < 1)) return 3;
    const exactAt = (places: number) => values.every(value => Math.abs(value * 10 ** places - Math.round(value * 10 ** places)) < 1e-9);
    return exactAt(1) ? 1 : 2;
  }), [columns, rows]);

  const emphasisValueCh = useMemo(() => {
    if (emphasisCol < 0 || !emphasisBarScale) return 0;
    let widest = 0;
    for (const row of rows) {
      const value = numericValue(row[emphasisCol], columns[emphasisCol]?.numeric);
      if (value == null) continue;
      const precision = precisionByColumn[emphasisCol] ?? (Number.isInteger(value) ? 0 : 2);
      const fixed = Math.abs(value).toFixed(precision);
      const intLen = fixed.split(".")[0].length;
      widest = Math.max(widest, fixed.length + Math.floor((intLen - 1) / 3) + (value < 0 ? 1 : 0));
    }
    return widest;
  }, [columns, rows, emphasisCol, emphasisBarScale, precisionByColumn]);

  const playerIdIdx = useMemo(() => columns.findIndex(c => /^player_?id$/i.test(c.key ?? "")), [columns]);

  const visibleColIdx = useMemo(() => {
    if (rows.length < 4 || columns.length < 3) return columns.map((_, i) => i);
    const constant = new Set<number>();
    columns.forEach((column, i) => {
      if (column.sparkline) return;
      const values = rows.map(row => row[i]);
      if (values.some(v => v == null || v === "")) return;
      if (values.every(v => v === values[0])) constant.add(i);
    });
    const visible = columns.map((_, i) => i).filter(i => !constant.has(i));
    return visible.length >= 2 ? visible : columns.map((_, i) => i);
  }, [columns, rows]);

  const flexCol = columns[emphasisCol]?.numeric ? emphasisCol : primaryNumericCol;
  const columnWidthByIndex = useMemo(() => {
    if (flexCol < 0) return null;
    const lenOf = (value: unknown, i: number): number => {
      if (value == null || value === "") return 1;
      if (Array.isArray(value)) return 13;
      if (typeof value === "number") {
        const precision = precisionByColumn[i] ?? (Number.isInteger(value) ? 0 : 2);
        const fixed = Math.abs(value).toFixed(precision);
        const intLen = fixed.split(".")[0].length;
        return fixed.length + Math.floor((intLen - 1) / 3) + (value < 0 ? 1 : 0);
      }
      return String(value).length;
    };
    return columns.map((column, i) => {
      if (i === flexCol) {
        let measure = (column.label ?? "").length;
        for (const row of rows) measure = Math.max(measure, lenOf(row[i], i));
        return `calc(${Math.min(measure, 10)}ch + 132px)`;
      }
      let widest = (column.label ?? "").length;
      for (const row of rows) widest = Math.max(widest, lenOf(row[i], i));
      const key = (column.key ?? "").toLowerCase();
      const label = (column.label ?? "").toLowerCase();
      const isPlayer = ["player", "player_name"].includes(key) || label === "player";
      const isTeam = key === "team" || key === "team_abbr" || label === "team";
      let extra = 30;
      if (isPlayer && playerIdIdx >= 0) extra += 34;
      if (isTeam) extra += 16;
      return `calc(${Math.min(widest, 36)}ch + ${extra}px)`;
    });
  }, [columns, rows, flexCol, precisionByColumn, playerIdIdx]);

  const cell = (row: T, i: number): ReactNode => {
    if (renderCell) return renderCell(row, i);
    const value = row[i];
    if (columns[i]?.sparkline && Array.isArray(value)) return <Sparkline values={value as number[]} />;
    if (value == null || value === "") return <span aria-label="Not available" className="text-ink-3">-</span>;
    const key = columns[i]?.key?.toLowerCase() ?? "";
    const label = columns[i]?.label?.toLowerCase() ?? "";
    const text = String(value);
    if (["player", "player_name"].includes(key) || label === "player") {
      const shot = playerIdIdx >= 0 ? playerHeadshotUrl(row[playerIdIdx]) : null;
      return (
        <a className="font-medium text-ink underline decoration-transparent underline-offset-2 transition-colors hover:text-accent-ink hover:decoration-current" href={`/?tab=history&player=${encodeURIComponent(text)}`}>
          <span className="inline-flex items-center gap-2">
            {shot ? <img src={shot} alt="" loading="lazy" width={26} height={19} className="h-[19px] w-[26px] shrink-0 rounded object-cover object-top" onError={(e) => { (e.target as HTMLImageElement).style.display = "none"; }} /> : null}
            <span>{text}</span>
          </span>
        </a>
      );
    }
    if (key === "team" || key === "team_abbr" || label === "team") {
      const color = teamIdentityColor(text);
      return (
        <a className="font-medium text-ink underline decoration-transparent underline-offset-2 transition-colors hover:text-accent-ink hover:decoration-current" href={`/cap?team=${encodeURIComponent(text)}`}>
          <span className="inline-flex items-center gap-1.5">
            {color ? <span className="inline-block h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: color }} aria-hidden="true" /> : null}
            <span>{text}</span>
          </span>
        </a>
      );
    }
    const status = statusTone(text);
    if (status) return <StatusPill tone={status === "bad" ? "red" : status === "good" ? "green" : "neutral"}>{text}</StatusPill>;
    const asNumber = numericValue(value, columns[i]?.numeric);
    if (asNumber != null) {
      const precision = precisionByColumn[i] ?? (!Number.isInteger(asNumber) ? (Math.abs(asNumber) < 1 ? 3 : 2) : 0);
      const rounded = Math.round(asNumber * 10 ** precision) / 10 ** precision;
      const yearish = /season|year/.test(key) || /season|year/.test(label) || (Number.isInteger(asNumber) && asNumber >= 1900 && asNumber <= 2100);
      if (yearish || isIdKey(key)) return <span className="tabular-nums">{String(rounded)}</span>;
      const measure = parseMeasure(value);
      const sign = measure?.signed && rounded >= 0 ? "+" : "";
      const unit = measure?.unit ? (measure.unit === "%" ? "%" : ` ${measure.unit.toLowerCase()}`) : "";
      const numText = rounded.toLocaleString("en-US", { minimumFractionDigits: precision, maximumFractionDigits: precision });
      return <span className="tabular-nums">{sign}{numText}{unit}</span>;
    }
    return text;
  };

  return (
    <div className="relative flex min-h-0 min-w-0 flex-col">
    <style>{`.artifact-table-region { scrollbar-color: var(--ink-3) transparent; }
.artifact-table-region::-webkit-scrollbar { width: 12px; height: 12px; }
.artifact-table-region::-webkit-scrollbar-thumb { background: var(--ink-3); border: 3px solid transparent; border-radius: var(--radius-control); background-clip: padding-box; }
.artifact-table-region::-webkit-scrollbar-thumb:hover { background: var(--ink-2); border: 3px solid transparent; background-clip: padding-box; }`}</style>
    {(scroll.left || scroll.right) && <div className="flex flex-wrap items-center justify-end gap-2 px-3 py-2">
      <p id={hintId} className="sr-only">Scroll for all columns</p>
      <div className="flex gap-1">
        <Button size="icon" variant="quiet" aria-label="Scroll table left" disabled={!scroll.left} onClick={() => scrollColumns(-1)}><ArrowLeft size={14} aria-hidden="true" /></Button>
        <Button size="icon" variant="quiet" aria-label="Scroll table right" disabled={!scroll.right} onClick={() => scrollColumns(1)}><ArrowRight size={14} aria-hidden="true" /></Button>
      </div>
    </div>}
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col">
    {scroll.x && scroll.right ? <div aria-hidden="true" className="pointer-events-none absolute inset-y-0 right-0 z-20 w-[22px]" style={{ background: "linear-gradient(to left, var(--surface) 8%, color-mix(in srgb, var(--surface) 55%, transparent) 55%, transparent)" }} /> : null}
    {scroll.down ? <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 z-20 h-4" style={{ background: "linear-gradient(to top, var(--surface) 8%, color-mix(in srgb, var(--surface) 55%, transparent) 55%, transparent)" }} /> : null}
    <div ref={regionRef} data-scroll-x={scroll.x || undefined} onScroll={measureScroll} role="region" aria-label={`${title} records`} aria-describedby={scroll.left || scroll.right ? hintId : undefined} tabIndex={0} onKeyDown={event => {
      if (!["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
      const rows = sorted.length;
      if (!rows) return;
      event.preventDefault();
      setCursor(current => {
        if (event.key === "Home") return 0;
        if (event.key === "End") return rows - 1;
        const delta = event.key === "ArrowDown" ? 1 : -1;
        return current == null ? (delta === 1 ? 0 : rows - 1) : Math.max(0, Math.min(rows - 1, current + delta));
      });
    }} className="artifact-table-region min-h-0 max-h-[max(calc(36px_+_32px_*_8),calc(100vh-30rem))] overflow-auto overscroll-contain focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent">
    <table className={`w-full text-ui${columnWidthByIndex ? " table-fixed" : ""}`}>
      {columnWidthByIndex ? <colgroup>
        {showRank ? <col style={{ width: "2.5rem" }} /> : null}
        {visibleColIdx.map(i => (
          <col key={columns[i].key} style={columnWidthByIndex[i] && i !== flexCol ? { width: columnWidthByIndex[i] as string } : undefined} />
        ))}
      </colgroup> : null}
      <caption className="sr-only">{title}</caption>
      <thead className="sticky top-0 z-10 bg-surface">
        <tr className="">
          {showRank ? <th scope="col" aria-label="Rank" className="w-8 p-0 pr-1 text-right text-meta font-normal text-ink-3" /> : null}
          {visibleColIdx.map((i, vi) => { const c = columns[i]; return (
            <EvidenceTh numeric={c.numeric} key={c.key} scope="col" aria-sort={sort?.col === i ? sort.dir === 1 ? "ascending" : "descending" : "none"} className={`p-0 text-ui font-bold ${vi === 0 ? "pl-4" : "pl-3"} ${vi === visibleColIdx.length - 1 ? "pr-4" : "pr-3"}`}>
              <Button
                variant="quiet" size="sm"
                onClick={() => toggle(i)}
                className={`h-auto min-h-11 w-full gap-1 whitespace-normal rounded-none px-0 py-2 md:min-h-8 ${
                  c.numeric ? "justify-end tabular-nums" : "justify-start"
                } ${i === emphasisCol ? "text-ink" : "text-ink-2"}`}
              >
                {sort?.col === i && c.numeric ? sort.dir === 1 ? <ArrowUp size={12} aria-hidden="true" /> : <ArrowDown size={12} aria-hidden="true" /> : null}
                <span className="min-w-0 break-words">{c.label}</span>
                {sort?.col === i && !c.numeric ? sort.dir === 1 ? <ArrowUp size={12} aria-hidden="true" /> : <ArrowDown size={12} aria-hidden="true" /> : null}
              </Button>
              {i === emphasisCol && emphasisBarScale ? (() => {
                const span = emphasisBarScale.hi - emphasisBarScale.lo;
                const tickDecimals = span < 2 ? 2 : span < 20 ? 1 : 0;
                const compact = new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 });
                const format = (value: number) =>
                  Math.abs(value) >= 1_000_000
                    ? compact.format(value)
                    : Number(value.toFixed(tickDecimals)).toLocaleString("en-US");
                return (
                  <div className="flex items-end justify-end gap-3 pb-1.5">
                    <span className="min-w-0 flex-1 border-t border-line-strong">
                      <DataBarScale domain={[emphasisBarScale.lo, emphasisBarScale.hi]} format={format} />
                    </span>
                    <span aria-hidden="true" className="shrink-0" style={emphasisValueCh ? { width: `${emphasisValueCh}ch` } : undefined} />
                  </div>
                );
              })() : null}
            </EvidenceTh>
          );})}
        </tr>
      </thead>
      <tbody className="">
        {sorted.map((row, ri) => (
          <tr key={ri} ref={cursor === ri ? el => el?.scrollIntoView({ block: "nearest" }) : undefined} data-cursor={cursor === ri || undefined} className={`h-8 hover:bg-hover${cursor === ri ? " bg-inset outline-1 outline-accent -outline-offset-1" : ""}`}>
            {showRank ? <td aria-hidden="true" className="pr-1 text-right text-meta tabular-nums text-ink-3">{ri + 1}</td> : null}
            {visibleColIdx.map((i, vi) => { const c = columns[i];
              return (
              <EvidenceTd
                numeric={c.numeric}
                key={c.key}
                className={`${vi === 0 ? "pl-4" : "pl-3"} ${vi === visibleColIdx.length - 1 ? "pr-4" : "pr-3"}`}
                style={{
                  overflowWrap: "break-word", minWidth: i === emphasisCol && emphasisBarScale ? 96 : c.numeric || isIdKey(c.key) || isOrdinalColumn(c) ? 44 : 64, maxWidth: 260,
                }}
              >
                {(() => {
                  const emphasized = i === emphasisCol && !["player", "player_name"].includes((c.key ?? "").toLowerCase());
                  const barValue = emphasized && emphasisBarScale ? numericValue(row[i], c.numeric) : null;
                  if (barValue != null && emphasisBarScale) {
                    const leader = barValue === emphasisBarScale.max;
                    return (
                      <span className="flex items-center justify-end gap-3">
                        <span className="relative block min-w-0 flex-1">
                          <DataBar
                            value={barValue}
                            domain={[emphasisBarScale.lo, emphasisBarScale.hi]}
                            tone={leader ? "accent" : "ink"}
                            size="dense"
                            labelPosition="hidden"
                            className="w-full"
                            barClassName={leader ? undefined : "opacity-80"}
                            ariaLabel={emphasisBarScale.lo > 0 ? `${c.label} ${barValue}, column range ${emphasisBarScale.lo} to ${emphasisBarScale.max}` : `${c.label} ${barValue} of column maximum ${emphasisBarScale.max}`}
                          />
                        </span>
                        <span className="shrink-0 text-right font-semibold tabular-nums" style={emphasisValueCh ? { width: `${emphasisValueCh}ch` } : undefined}>{cell(row, i)}</span>
                      </span>
                    );
                  }
                  return <span className={emphasized ? "font-semibold" : ""}>{cell(row, i)}</span>;
                })()}
              </EvidenceTd>
              );
            })}
          </tr>
        ))}
      </tbody>
    </table></div>
    </div>
    <div className="flex shrink-0 flex-col gap-2 border-t border-line-soft px-4 py-3 text-meta text-ink-3">
      {footnote ? <EvidenceFootnote text={footnote} className="min-w-0 break-words text-meta leading-relaxed text-ink-3" /> : null}
      <div className="flex min-w-0 items-center justify-end gap-2">
        <p className="min-w-0 font-medium leading-relaxed text-ink-2">{scroll.y && visibleRange ? `${visibleRange[0] + 1}–${visibleRange[1] + 1} of ` : ""}{rows.length} {rows.length === 1 ? "record" : "records"}{rows.length === 0 && ". Adjust the query or choose another season."}</p>
        {scroll.y ? <div className="flex shrink-0 gap-1" role="group" aria-label="Scroll records">
          <Button size="icon" variant="quiet" aria-label="Scroll records up" title="Scroll records up" disabled={!scroll.up} onClick={() => scrollRows(-1)}><ArrowUp size={14} aria-hidden="true" /></Button>
          <Button size="icon" variant="quiet" aria-label="Scroll records down" title="Scroll records down" disabled={!scroll.down} onClick={() => scrollRows(1)}><ArrowDown size={14} aria-hidden="true" /></Button>
        </div> : null}
        {registerExport ? null : <Button size="xs" variant="secondary" className="shrink-0" aria-label={`Download ${title} as CSV`} title="Download CSV" onClick={exportCsv}>CSV</Button>}
      </div>
    </div>
    </div>
  );
}
