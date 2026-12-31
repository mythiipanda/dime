"use client";

import { useMemo, useRef } from "react";
import { ArrowCounterClockwiseIcon, XIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { Checkbox } from "@/components/ds/Checkbox";
import { DataBar } from "@/components/ds/DataBar";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { Select } from "@/components/ds/Select";
import { TextField } from "@/components/ds/TextField";
import { useToolSelection } from "@/components/shell/ToolAgent";
import { money } from "@/lib/contracts";
import { sourceContext } from "@/lib/integrations";
import { validRanking, type ResearchLink } from "@/lib/notebooks";
import { openSourceTool } from "@/lib/open-work";
import { metricValue, rankingMetric, rankingSql, rankTable, researchCells, researchColumns, type ComparisonRow, type Metric, type Ranking } from "@/lib/source-research";
import { SelectField } from "./ContractFields";
import { SaveAnalysis } from "@/components/notebooks/SaveEvidence";
import { AnalysisError, AnalysisOrigin, type Saved } from "./SavedAnalysis";
import { useSheetDraft } from "./useSheetDraft";
import type { AnalysisProps } from "./SpreadsheetWorkspace";

type Columns = ReturnType<typeof researchColumns>;
const counts = [5, 10, 25] as const;
const fields = (names: string[]) => names.map(value => ({ label: value, value }));
const number = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 12 });

function formatted({ unit }: Metric, value: number) {
  return unit === "$" ? money(value) : number.format(value) + unit;
}

type ResearchProps = AnalysisProps & { saved?: Saved<ResearchLink> };

function matchesSource(view: Ranking, source: AnalysisProps["source"], columns: Columns) {
  return validRanking(view) && columns.labels.includes(view.label) && columns.metrics.includes(view.metric) &&
    (!view.percentage || !!columns.formats.get(view.metric)?.rawPercentage) &&
    view.filters.every(({ column, value }) => columns.groups.get(column)?.includes(value)) &&
    (!view.page || rankTable(source, view).visible.length > 0);
}

export function Research({ source, header, saved }: ResearchProps) {
  const columns = useMemo(() => researchColumns(source), [source]);
  if (saved) {
    const { view, unit, selected } = saved.link;
    const valid = matchesSource(view, source, columns) && columns.formats.get(view.metric)?.unit === unit;
    const { rows, visible } = valid ? rankTable(source, view) : { rows: [], visible: [] };
    if (!visible.length || selected.some(name => !rows.some(row => row.unique && row.name === name)))
      return <AnalysisError source={source} header={header} book={saved.book} tab="compare"
        message="These columns or players no longer match the saved analysis." />;
  }
  if (!columns.label || !columns.metric) return <>
    {header()}
    <div className="grid justify-items-start gap-3 border-y border-line py-6">
      <h2 className="text-body font-medium">Choose a table with names and numbers</h2>
      <p className="max-w-lg text-ui text-ink-2">Rankings need a text column and at least one numeric column. You can still query this version in a notebook.</p>
      <Button size="sm" onClick={() => openSourceTool("sources", source)}>Open in Sources</Button>
    </div>
  </>;
  return <RankingTable header={header} source={source} columns={columns} saved={saved} />;
}

function RankingTable({ source, columns, header, saved }: ResearchProps & { columns: Columns }) {
  const scope = saved ? `:${saved.book}:${saved.link.group}` : "";
  const [view, setView] = useSheetDraft<Ranking>(source, "ranking" + scope, saved?.link.view ?? {
    label: columns.label, metric: columns.metric, order: "Highest", search: "", limit: 10, page: 0, filters: [],
  }, draft => matchesSource(draft, source, columns));
  const { rows, matches, visible, omitted, totals, comparisonRow } = useMemo(() => rankTable(source, view), [source, view]);
  const format = columns.formats.get(view.metric)!;
  const spec = rankingMetric(view, format);
  const [selected, setSelected] = useSheetDraft<string[]>(source, "comparison" + scope, saved?.link.selected ?? [], names =>
    Array.isArray(names) && names.length <= 4 && new Set(names).size === names.length &&
    names.every(name => typeof name === "string" && comparisonRow(name)));
  const changed = !!saved && (JSON.stringify(view) !== JSON.stringify(saved.link.view) ||
    selected.length !== saved.link.selected.length || selected.some((name, i) => name !== saved.link.selected[i]));
  const list = useRef<HTMLOListElement>(null);
  const limit = useRef<HTMLButtonElement>(null);
  const active = selected.flatMap(name => comparisonRow(name) ?? []);
  const missing = selected.filter(name => comparisonRow(name)?.value === undefined);
  const values = rows.map(row => row.value);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const filters = [...columns.groups].flatMap(([column, values]) => view.filters.some(item => item.column === column)
    ? [] : values.map(value => ({ column, value })));
  const context = sourceContext(source);
  const heading = selected.length ? `${spec.heading} · ${active.map(row => row.name).join(" vs ")}`
    : [`${view.order} ${spec.heading}`, ...view.filters.map(item => item.value), view.search.trim(),
      view.page ? `Page ${view.page + 1}` : "", source.title].filter(part => part !== "").join(" · ");
  useToolSelection({
    ...context, summary: selected.length ? heading : heading + ` · v${source.revision}`,
    entities: { ...context.entities, analysis: "ranking", ...view,
      selection_sql: missing.length ? undefined : rankingSql(source, view, active, format).select,
      page: selected.length ? 0 : view.page + 1,
      search: selected.length ? "" : view.search, selected },
  });

  function update(patch: Partial<Ranking>) {
    if ("label" in patch || "filters" in patch) setSelected([]);
    const metric = patch.metric !== view.metric ? patch.metric : undefined;
    setView(current => ({ ...current, page: 0, ...(metric && { percentage: undefined }), ...patch }));
  }
  function clearComparison() {
    const target = list.current?.querySelector<HTMLInputElement>("input:checked") ?? limit.current;
    setSelected([]);
    target?.focus();
  }
  function toggle(name: string) {
    setSelected(list => list.includes(name) ? list.filter(item => item !== name) : [...list, name]);
  }

  const start = view.page * view.limit;
  const end = start + visible.length;
  const save = <SaveAnalysis source={source} title={heading} disabled={!!missing.length || (!selected.length && !visible.length)}
    cells={() => researchCells(source, view, selected)} />;
  return <>
    {header(save)}
    {saved && <AnalysisOrigin saved={saved} changed={changed}>
      <Button size="sm" variant="quiet" disabled={!changed} aria-label="Reset" title="Reset" className="@max-md:ml-auto @max-md:w-11 @max-md:p-0"
        onClick={() => { setView(saved.link.view); setSelected(saved.link.selected); }}>
        <ArrowCounterClockwiseIcon size={16} aria-hidden="true" /><span className="hidden @md:inline">Reset</span>
      </Button>
    </AnalysisOrigin>}
    <div className="grid min-w-0 grid-cols-2 gap-3 @xl:grid-cols-[repeat(auto-fit,minmax(min(100%,10rem),1fr))]">
      {columns.labels.length > 1 && <SelectField label="Names" options={fields(columns.labels)}
        value={view.label} onValueChange={label => update({ label, search: "" })} />}
      <SelectField label="Rank by" options={fields(columns.metrics)} value={view.metric} onValueChange={metric => update({ metric })} />
      {format.rawPercentage && <SelectField label="Percentage values" value={view.percentage ?? "raw"}
        options={[{ value: "raw", label: "As stored" }, { value: "fraction", label: "0.42 as 42%" }, { value: "points", label: "42 as 42%" }]}
        onValueChange={scale => update({ percentage: scale === "fraction" || scale === "points" ? scale : undefined })} />}
      {filters.length > 0 && <SelectField label="Filter" value="-1"
        options={[{ value: "-1", label: view.filters.length ? "Add filter" : "All rows" },
          ...filters.map(({ column, value }, i) => ({ value: String(i), label: `${column} · ${value}` }))]}
        onValueChange={i => {
          const next = filters[Number(i)];
          if (next) update({ filters: [...view.filters, next] });
        }} />}
      <label className="col-span-2 grid min-w-0 gap-1 text-meta font-medium text-ink-2 @xl:col-auto">Find by name
        <TextField className="text-ink" placeholder={`Search ${view.label.toLowerCase()}`} type="search" maxLength={100}
          value={view.search} onChange={event => update({ search: event.target.value })} />
      </label>
    </div>
    {view.filters.length > 0 && <div className="mt-3 flex flex-wrap gap-2">
      {view.filters.map(filter => <Button key={filter.column} size="sm" variant="accentTint" className="max-w-full [&>span]:min-w-0"
        aria-label={`Remove filter ${filter.column} · ${filter.value}`}
        onClick={() => update({ filters: view.filters.filter(item => item !== filter) })}>
        <span className="truncate">{filter.column} · {filter.value}</span><XIcon size={16} aria-hidden="true" className="shrink-0" />
      </Button>)}
    </div>}
    <div className="mt-4 grid min-w-0 gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SegmentedControl value={view.order} label="Ranking order" options={["Highest", "Lowest"] as const} onChange={order => update({ order })} />
        <span id="ranking-count" className="sr-only">Row limit</span>
        <Select ref={limit} aria-labelledby="ranking-count" className="w-auto" value={String(view.limit)}
          options={counts.map(count => ({ value: String(count), label: `${count} rows` }))}
          onValueChange={n => update({ limit: counts.find(value => value === Number(n)) ?? 10 })} />
      </div>
      {active.length > 0 && <Comparison active={active} missing={missing} columns={columns} metric={view.metric} spec={spec} remove={toggle} clear={clearComparison} />}
      <p className="text-meta text-ink-2" role="status">
        {matches.length > 0 && (matches.length > view.limit ? `${start + 1}–${end} of ${matches.length}. ` : "")}
        {selected.length === 4 ? "Remove a name to compare another." : "Choose up to four names to compare."}
        {omitted > 0 && ` ${omitted} ${omitted === 1 ? "row has" : "rows have"} no name or value.`}
        {totals > 0 && ` Excluded ${totals} ${totals === 1 ? "row labeled as a total" : "rows labeled as totals"}.`}
        {visible.some(item => !item.unique) && (filters.length ? " Filter repeated names to a single row before comparing."
          : "Comparisons need one row per name. Check repeated names in the source.")}
      </p>
      {!visible.length ? <div className="border-y border-line py-6 text-ui text-ink-2">No rows match this search.</div> :
        <div>
          <div className="flex justify-between gap-4 px-2 pb-2 text-meta font-medium text-ink-2 [overflow-wrap:anywhere]">
            <span className="max-w-40 shrink-0">{view.label}</span><span className="min-w-0 text-right">{spec.heading}</span>
          </div>
          <ol ref={list} aria-label={`Ranked by ${view.metric}`} className="divide-y divide-line-soft border-y border-line">
            {visible.map(item => {
              const checked = selected.includes(item.name);
              const disabled = !item.unique || (!checked && selected.length >= 4);
              return <li key={item.rank}>
                <label className="group grid min-h-11 cursor-pointer grid-cols-[auto_auto_minmax(0,1fr)_minmax(0,auto)] items-center gap-3 px-2 py-2 text-ui transition-colors duration-150 hover:bg-hover has-checked:bg-accent-tint has-disabled:cursor-default motion-reduce:transition-none @md:grid-cols-[auto_auto_minmax(0,2fr)_minmax(0,3fr)_minmax(7rem,1fr)]">
                  <Checkbox aria-label={`Compare ${item.name}`} checked={checked} disabled={disabled} onChange={() => toggle(item.name)} />
                  <span className="w-6 text-right text-meta text-ink-2 tabular-nums">{item.rank}</span>
                  <span className="min-w-0 [overflow-wrap:anywhere]">{item.name}</span>
                  <div aria-hidden="true" className="hidden @md:block"><DataBar value={item.value} domain={[min, max || (min === 0 ? 1 : 0)]} signed={min < 0} tone="accent" /></div>
                  <span className="text-right font-medium tabular-nums [overflow-wrap:anywhere]">{formatted(spec, item.value)}</span>
                </label>
              </li>;
            })}
          </ol>
          {matches.length > view.limit && <div className="mt-4 flex items-center gap-2 text-meta">
            <span className="mr-auto text-ink-2 tabular-nums">{start + 1}–{end} of {matches.length}</span>
            <Button size="sm" disabled={!start} onClick={() => update({ page: view.page - 1 })}>Previous</Button>
            <Button size="sm" disabled={end >= matches.length} onClick={() => update({ page: view.page + 1 })}>Next</Button>
          </div>}
        </div>}
    </div>
  </>;
}

function Comparison({ active, missing, columns, metric, spec, remove, clear }: {
  active: ComparisonRow[]; missing: string[]; columns: Columns; metric: string; spec: Metric; remove: (name: string) => void; clear: () => void;
}) {
  const buttons = useRef<(HTMLButtonElement | null)[]>([]);
  function removeAt(index: number) {
    if (active.length === 1) return clear();
    (buttons.current[index + 1] ?? buttons.current[index - 1])?.focus();
    remove(active[index].name);
  }
  const gap = active.length === 2 && active[0].value !== undefined && active[1].value !== undefined
    ? Math.abs(active[0].value - active[1].value) : undefined;
  const difference = gap === undefined ? null : spec.unit === "%"
    ? `${number.format(gap)} percentage ${number.format(gap) === "1" ? "point" : "points"}` : formatted(spec, gap);
  return <section aria-label="Comparison" className="min-w-0 overflow-hidden rounded-control border border-line bg-surface">
    <div className="flex min-h-11 items-center justify-between gap-2 bg-inset px-2 text-ui">
      <p role="status" className="py-2 pl-1 tabular-nums [overflow-wrap:anywhere]">
        {missing.length ? `Missing ${metric} for ${missing.join(", ")}. Change the metric or remove ${missing.length === 1 ? "that name" : "those names"} to save.`
          : difference ? `${spec.heading} difference · ${difference}` : `${active.length} selected`}
      </p>
      <Button size="sm" variant="quiet" onClick={clear}>Clear</Button>
    </div>
    <div className="max-h-72 overflow-auto" tabIndex={0} role="region" aria-label="Selected rows">
      <table className="w-full border-collapse text-right text-ui tabular-nums">
        <thead className="sticky top-0 z-10 bg-surface">
          <tr>
            <th scope="col" className="sticky left-0 bg-surface px-2 py-2 text-left font-medium @md:px-3">Metric</th>
            {active.map((item, i) => <th key={item.name} scope="col" className="min-w-24 p-1 font-medium">
              <button type="button" className="ml-auto flex min-h-8 max-w-48 items-center justify-end gap-1 rounded-control px-1 text-right hover:bg-hover any-pointer-coarse:min-h-11"
                ref={node => { buttons.current[i] = node; }} aria-label={`Remove ${item.name}`} onClick={() => removeAt(i)}>
                <span className="line-clamp-2 [overflow-wrap:anywhere]" title={item.name}>{item.name}</span><XIcon size={16} className="shrink-0 text-ink-2" aria-hidden="true" />
              </button>
            </th>)}
          </tr>
        </thead>
        <tbody>{[metric, ...columns.metrics.filter(item => item !== metric)].map(column => {
          const format = column === metric ? spec : columns.formats.get(column)!;
          return <tr key={column} className="border-t border-line-soft">
            <th scope="row" className="sticky left-0 max-w-40 bg-surface px-2 py-2 text-left font-normal text-ink-2 [overflow-wrap:anywhere] @md:px-3">
              <span className="line-clamp-3" title={format.heading}>{format.heading}</span>
            </th>
            {active.map(item => {
              const value = column === metric ? item.value : metricValue(item.row[column]);
              return <td key={item.name} className="px-2 py-2 @md:px-3">
                {value === undefined ? "—" : formatted(format, value)}
              </td>;
            })}
          </tr>;
        })}</tbody>
      </table>
    </div>
  </section>;
}
