"use client";

import { useState, type ComponentProps, type FormEvent } from "react";
import { ArrowClockwiseIcon, DownloadSimpleIcon, DotsThreeIcon, NotebookIcon } from "@phosphor-icons/react";
import { NotebookMarkdown } from "./NotebookMarkdown";
import { Button } from "@/components/ds/Button";
import { Checkbox } from "@/components/ds/Checkbox";
import { DataBar } from "@/components/ds/DataBar";
import { QuietDetails } from "@/components/ds/QuietDetails";
import { RecordsTable } from "@/components/ds/RecordsTable";
import { Select } from "@/components/ds/Select";
import { TextField } from "@/components/ds/TextField";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cellCsv, cellSources, dashboardData, downloadText, emptyResultMessage, isPartialResult, metricText, shownRows } from "@/lib/dashboard";
import { sharedDate } from "@/lib/shared-date";
import { markdownCellDisplay, type DashboardPin, type NotebookCell } from "@/lib/notebooks";
import { sourceChangeLabel, type Tile, type UpdatePlan } from "@/lib/dashboard-updates";

type Save = (pin?: DashboardPin) => void;

type Props = {
  cell: Tile;
  running: boolean;
  refresh: () => void;
  outdated?: UpdatePlan;
  checking: boolean;
  edit?: () => void;
  save: Save;
};

export function SourceUpdatePrompt({ update, title, disabled, review }: {
  update: UpdatePlan;
  title: string;
  disabled: boolean;
  review: (trigger: HTMLButtonElement) => void;
}) {
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-2">
    <span className="[overflow-wrap:anywhere]">{update.changes.map(sourceChangeLabel).join(" · ")}</span>
    <Button variant="accentTint" size="xs" disabled={disabled} onClick={event => review(event.currentTarget)}
      aria-label={`Review source update for ${title}`}>Review source update</Button>
  </div>;
}

function TileSelect({ label, ...props }: ComponentProps<typeof Select> & { label: string }) {
  const current = props.options.find(item => item.value === props.value)?.label ?? "Select…";
  return <label>{label}<Select {...props} aria-label={`${label}, ${current}`} /></label>;
}

function TileSettings({ cell, save, running, refresh, outdated, checking }: Props) {
  const [open, setOpen] = useState(false);
  const [pin, setPin] = useState(cell.dashboard);
  const data = dashboardData({ ...cell, dashboard: pin });
  const { columns, numeric } = data;
  const displays = [
    { value: "auto", label: "Automatic" },
    { value: "table", label: "Table" },
    ...(numeric.length && columns.length > 1 ? [{ value: "bar", label: "Bar chart" }] : []),
    ...(data.canMetric ? [{ value: "metric", label: "Single value" }] : []),
  ];
  function submit(event: FormEvent) {
    event.preventDefault();
    if (!pin.title.trim() || !data.valid) return;
    save({ ...pin, title: pin.title.trim() });
    setOpen(false);
  }
  return <Popover open={open} onOpenChange={value => {
    if (value) setPin(cell.dashboard);
    setOpen(value);
  }}>
    <PopoverTrigger asChild>
      <Button size="icon" variant="quiet" title="Tile options" aria-label={`Tile options for ${cell.dashboard.title}`} className="-mr-2 text-ink-2">
        <DotsThreeIcon size={20} aria-hidden="true" />
      </Button>
    </PopoverTrigger>
    <PopoverContent align="end" aria-label="Tile options" className="w-80 max-w-[calc(100vw-24px)]">
      {cell.kind === "sql" && (!outdated || !!cell.result?.rows?.length) && <div className="mb-3 flex flex-wrap gap-2 border-b border-line pb-3">
        {!outdated && <Button variant="secondary" size="sm" loading={running} disabled={checking} onClick={() => { setOpen(false); refresh(); }}>
          <ArrowClockwiseIcon size={16} aria-hidden="true" />Refresh query
        </Button>}
        {!!cell.result?.rows?.length && <Button variant="quiet" size="sm" onClick={() => downloadText(cell.dashboard.title + ".csv", cellCsv(cell), "text/csv")}>
          <DownloadSimpleIcon size={16} aria-hidden="true" />{isPartialResult(cell.result) ? "Save page as CSV" : "Save CSV"}
        </Button>}
      </div>}
      <form className="dashboard-settings" onSubmit={submit}>
        <label>Title<TextField required maxLength={120} value={pin.title} onChange={event => setPin({ ...pin, title: event.target.value })} /></label>
        {cell.kind === "sql" && <>
          <TileSelect label="Display" options={displays} value={pin.display}
            onValueChange={display => setPin({ title: pin.title, wide: pin.wide, display: display as DashboardPin["display"] })} />
          {pin.display === "bar" && <TileSelect label="Label column"
            value={data.label ?? ""} options={columns.map(value => ({ value, label: value }))}
            onValueChange={label_column => setPin({ ...pin, label_column })} />}
          {(pin.display === "bar" || pin.display === "metric") && <TileSelect label="Value column"
            value={data.value ?? ""} options={numeric.map(value => ({ value, label: value }))}
            onValueChange={value_column => setPin({ ...pin, value_column })} />}
          {!data.valid && <p role="alert" className="text-meta text-red">Select different columns or switch to a table.</p>}
        </>}
        <label className="flex items-center gap-2 any-pointer-coarse:min-h-11"><Checkbox checked={!!pin.wide} onChange={event => setPin({ ...pin, wide: event.target.checked })} />Full width</label>
        <div className="flex flex-wrap justify-between gap-2">
          <Button variant="quiet" size="sm" onClick={() => { setOpen(false); save(); }}>Remove from dashboard</Button>
          <Button type="submit" size="sm" variant="primary" disabled={!pin.title.trim() || !data.valid}>Save</Button>
        </div>
      </form>
    </PopoverContent>
  </Popover>;
}

function barValue(value: number | null) {
  if (value === null) return "—";
  if (value && Math.abs(value) < 0.0001) return String(value);
  return value.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

export function QueryResult({ cell, scale, readOnly }: { cell: NotebookCell; scale?: readonly [number, number]; readOnly?: boolean }) {
  const data = dashboardData(cell);
  const domain = scale ?? data.domain;
  if (!cell.result) return <p className="text-ui text-ink-2">{readOnly ? "No result was saved with this query." : "Run the query to see its results."}</p>;
  if (!data.rows.length) return <p className="text-ui text-ink-2">{emptyResultMessage(cell.result)}</p>;
  const table = <RecordsTable showHeading={false} title={cell.dashboard?.title || "Query result"} sourceColumns={data.columns} rows={data.rows.map(row =>
    Object.fromEntries(data.columns.map((name, i) => [name, row[i]])))} />;
  if (data.display === "table") return table;
  if (!data.valid) return <>
    <p role="status" className="mb-4 text-meta text-ink-2">This result no longer fits the selected display. Showing the saved table.</p>
    {table}
  </>;
  return <>
    {data.display === "metric" ? <div className="dashboard-metric">
      <strong>{metricText(data.value, data.series[0]?.value)}</strong>
      <span className={data.value === "USD millions" ? "sr-only" : undefined}>{data.value}</span>
    </div> : <div className="dashboard-bars">
      <div className="dashboard-scale"><span>{data.label}</span><span>{data.value}</span></div>
      {domain[0] < 0 && <p className="text-meta text-ink-2 [overflow-wrap:anywhere]">
        Scale from {barValue(domain[0])} to {barValue(domain[1])}. The line marks zero.
      </p>}
      {data.series.map((entry, index) => <div key={index} className="dashboard-bar">
        <span title={entry.name}>{entry.name}</span>
        <DataBar value={entry.value} domain={domain} signed={domain[0] < 0} tone="accent" labelPosition="hidden" size="emphasis"
          baselineClassName={domain[1] === 0 ? "bg-ink-2 -translate-x-full" : "bg-ink-2"} />
        <span>{barValue(entry.value)}</span>
      </div>)}
    </div>}
    <QuietDetails label="View data" subtle className="any-pointer-coarse:[&>summary]:min-h-11">
      {data.display === "metric" && data.value === "USD millions" &&
        <p className="mb-2 text-ui tabular-nums">{metricText(data.value, data.series[0].value, "exact")}</p>}
      {table}
    </QuietDetails>
  </>;
}

export function DashboardTile(props: Props | { cell: Tile; readOnly: true }) {
  const { cell } = props;
  const tools = "readOnly" in props ? null : props;
  const { running, checking, edit } = tools ?? {};
  const pin = cell.dashboard;
  const sql = cell.kind === "sql";
  const note = cell.kind === "markdown";
  const origins = cellSources(cell);
  const ran = cell.ran_at ? new Date(cell.ran_at) : undefined;
  const rows = cell.dashboard.display === "metric" && dashboardData(cell).canMetric ? "" : shownRows(cell);
  const attribution = [...origins, rows].filter(Boolean).join(" · ");
  return <article className="dashboard-tile" data-wide={!!pin.wide} aria-label={pin.title} aria-busy={running}>
    <header>
      <h2>{pin.title}</h2>
      {tools && <TileSettings {...tools} />}
    </header>
    {tools?.outdated && <SourceUpdatePrompt update={tools.outdated} title={pin.title} disabled={tools.running || tools.checking} review={tools.refresh} />}
    {cell.error && <p role="alert" className="mb-3 text-ui text-red">{cell.error}{cell.result && " Showing the last saved result."}</p>}
    {sql ? <QueryResult cell={cell} readOnly={!tools} /> : <div className="nb-md text-ui">
      <NotebookMarkdown>{note ? markdownCellDisplay(cell.source, pin.title) || cell.source : cell.result?.answer || (tools ? "Run this question in the notebook to see the answer." : "No answer was saved with this question.")}</NotebookMarkdown>
    </div>}
    {!note && <footer>
      <p>{attribution}{ran && cell.ran_at && <time dateTime={cell.ran_at} title={tools ? ran.toLocaleString() : cell.ran_at}>
        {attribution && " · "}{tools ? ran.toLocaleString(undefined, { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" }) : sharedDate(cell.ran_at)}
      </time>}</p>
      <QuietDetails label={sql ? "Query" : "Question"} subtle className="any-pointer-coarse:[&>summary]:min-h-11">
        <pre>{cell.source}</pre>
        {edit && <Button variant="secondary" className="mt-2" size="sm" disabled={running || checking} onClick={edit}>
          <NotebookIcon size={16} aria-hidden="true" />Edit in notebook
        </Button>}
      </QuietDetails>
    </footer>}
  </article>;
}
