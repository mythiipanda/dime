"use client";

import { useEffect, useMemo, useState } from "react";
import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { Checkbox } from "@/components/ds/Checkbox";
import { DataBar } from "@/components/ds/DataBar";
import { SegmentedControl } from "@/components/ds/SegmentedControl";
import { TextField } from "@/components/ds/TextField";
import { useToolSelection } from "@/components/shell/ToolAgent";
import { bostonTax } from "@/lib/boston-tax";
import { contractMapping, contractPreview, money, salaryUnits, type contracts, type ContractMapping } from "@/lib/contracts";
import { sourceContext } from "@/lib/integrations";
import { loadStoredNotebook } from "@/lib/notebook-store";
import type { PayrollLink } from "@/lib/notebooks";
import { openSourceTool, openWorkLocation, type PlanLocation } from "@/lib/open-work";
import { validThread } from "@/lib/shell-navigation";
import { payrollCells, payrollSql } from "@/lib/payroll-notebook";
import { isBostonExample } from "@/lib/example-spreadsheets";
import { folded } from "@/lib/table-analysis";
import { ContractFields } from "./ContractFields";
import type { AnalysisProps } from "./SpreadsheetWorkspace";
import { SaveAnalysis } from "@/components/notebooks/SaveEvidence";
import { useSheetDraft } from "./useSheetDraft";

function spendingLimit(text: string) {
  if (!text.trim()) return;
  const value = Number(text.replace(/[$,]/g, ""));
  if (/^\$?\s*(?:\d+|\d{1,3}(?:,\d{3})+)$/.test(text.trim()) && value > 0 && Number.isSafeInteger(value * 100)) return value;
  return null;
}

type SavedPlan = { book: string; title: string; revision?: number; link: PayrollLink };

export function PayrollPlan({ plan, ...props }: AnalysisProps & { plan?: PlanLocation }) {
  if (plan) return <SavedPayroll {...props} plan={plan} />;
  return <NewPayroll {...props} />;
}

function SavedPayroll({ source, header, plan }: AnalysisProps & { plan: PlanLocation }) {
  const [saved, setSaved] = useState<SavedPlan>();
  const [error, setError] = useState("");
  const { book, group } = plan;
  useEffect(() => {
    let active = true;
    if (!validThread(book) || !validThread(group)) {
      setError("This payroll plan link is incomplete.");
      return;
    }
    loadStoredNotebook(book).then(current => {
      if (!active) return;
      const link = current.cells.find(cell => cell.payroll?.group === group && cell.result?.sources?.some(row =>
        row.id === source.id && row.project_id === source.project_id && row.revision === source.revision))?.payroll;
      if (!link) {
        setError("The saved plan changed. Reopen it from the current dashboard.");
        return;
      }
      setSaved({ book, title: current.title, revision: current.revision, link });
    }).catch(() => { if (active) setError("Couldn’t open this plan. Check the dashboard or its version history."); });
    return () => { active = false; };
  }, [source, book, group]);
  const mapping = useMemo(() => {
    if (!saved) return;
    const { player, salary, units, filters } = saved.link;
    return { player, salary, units, filters };
  }, [saved]);
  const roster = useMemo(() => mapping && contractPreview(source, mapping), [source, mapping]);
  const back = () => openWorkLocation("dashboards", "nb", validThread(book) ? book : null);
  if (error || roster?.error) return <>
    {header()}
    <p role="alert" className="text-ui text-red">{error || roster?.error}</p>
    <div className="mt-4 flex flex-wrap gap-2">
      <Button size="sm" onClick={back}>View dashboard</Button>
      <Button size="sm" variant="quiet" onClick={() => openSourceTool("cap", source)}>Start a new plan</Button>
    </div>
  </>;
  if (!saved || !mapping || !roster || roster.error !== null)
    return <>{header()}<p role="status" className="text-ui text-ink-2">Opening payroll plan…</p></>;
  return <Roster source={source} header={header} mapping={mapping} roster={roster} saved={saved} />;
}

function NewPayroll({ source, header }: AnalysisProps) {
  const example = isBostonExample(source);
  const [mapping, setMapping] = useSheetDraft(source, "mapping", contractMapping(source), saved =>
    !example && source.columns.includes(saved.player) && source.columns.includes(saved.salary) &&
    salaryUnits.some(unit => unit.value === saved.units) && !!saved.filters && typeof saved.filters === "object");
  const preview = useMemo(() => contractPreview(source, mapping), [source, mapping]);
  const intro: AnalysisProps["header"] = action => <>
    {header(action)}
    {!example && <div className="mb-6"><ContractFields source={source} mapping={mapping} disabled={false} change={setMapping} /></div>}
  </>;
  if (preview.error !== null) return <>
    {intro()}
    <p className="border-y border-line py-4 text-ui text-ink-2 [overflow-wrap:anywhere]" role="status">{preview.error}</p>
  </>;
  return <Roster key={JSON.stringify(mapping)} source={source} header={intro} mapping={mapping} roster={preview} example={example} />;
}

function Roster({ source, header, mapping, roster, example, saved }: AnalysisProps & {
  mapping: ContractMapping; roster: ReturnType<typeof contracts>; example?: boolean; saved?: SavedPlan;
}) {
  const { items } = roster;
  const scope = saved ? `${saved.book}:${saved.link.group}` : JSON.stringify(mapping);
  const start = saved?.link;
  const initialToggles = useMemo(() => {
    if (!start) return [];
    const original = start.included && new Set(start.included);
    return items.filter(row => {
      const picked = original ? original.has(row.name) : start.example !== "signed" || row.status === "Signed";
      return row.option === picked;
    }).map(row => row.index);
  }, [items, start]);
  const [toggled, setToggled] = useSheetDraft<number[]>(source, "contracts:" + scope, initialToggles, list =>
    Array.isArray(list) && list.every(index => Number.isInteger(index) && !!items[index]));
  const changes = new Set(toggled);
  const [filter, setFilter] = useState<"All" | "Options">("All");
  const initial = start?.threshold ? money(start.threshold) : example ? money(bostonTax.taxDollars) : "";
  const [budget, setBudget] = useSheetDraft(source, "budget:" + scope, initial, text => typeof text === "string" && text.length <= 32);
  const [search, setSearch] = useState("");
  const selected = (item: (typeof items)[number]) => item.option === changes.has(item.index);
  const included = items.filter(selected);
  const initialSelection = new Set(initialToggles);
  const baseline = items.reduce((total, item) => item.option === initialSelection.has(item.index) ? total + item.cents : total, 0);
  const changed = toggled.length !== initialToggles.length || toggled.some(index => !initialSelection.has(index)) || budget !== initial;
  const total = included.reduce((sum, item) => sum + item.cents, 0);
  const threshold = spendingLimit(budget);
  const room = threshold ? threshold * 100 - total : undefined;
  const delta = total - baseline;
  const options = items.filter(item => item.option);
  const shown = filter === "Options" ? options : items;
  const term = folded(search);
  const visible = shown.filter(item => folded(item.name).includes(term))
    .sort((a, b) => Number(b.option) - Number(a.option) || b.cents - a.cents);
  const data = sourceContext(source);
  const names = included.map(row => row.name);
  const context = {
    ...data, summary: `Payroll plan · ${money(total / 100)} · ${data.summary}`,
    entities: { ...data.entities, analysis: "payroll_plan", ...mapping, amount_usd: total / 100,
      selection_sql: names.length ? payrollSql(source, roster, { player: mapping.player, included: names }).select : undefined,
      spending_limit_usd: threshold ?? null, included_count: names.length, rows: names },
  };
  useToolSelection(context);

  function toggle(index: number) {
    setToggled(current => current.includes(index) ? current.filter(item => item !== index) : [...current, index]);
  }

  const save = <SaveAnalysis source={source} disabled={!included.length || threshold === null}
    title={saved ? (saved.title.slice(0, 146) + " · Alternative") : example ? `Boston plan · ${bostonTax.season}` : `Payroll plan · ${source.title}`}
    cells={() => payrollCells(source, { ...mapping, included: names, threshold: threshold ?? undefined })} />;
  return <>
    {header(save)}
    {saved && <div className="mb-4 flex flex-wrap items-center gap-x-2 gap-y-1 text-ui text-ink-2">
      <span>Based on</span>
      <button type="button" className="text-left font-medium text-accent-ink underline-offset-4 hover:underline [overflow-wrap:anywhere]"
        onClick={() => openWorkLocation("dashboards", "nb", saved.book)}>{saved.title}</button>
      {saved.revision && <span className="text-meta">Version {saved.revision}</span>}
      {changed && <span className="text-meta">· Unsaved changes</span>}
    </div>}
    <section aria-label="Plan totals" className="grid min-w-0 gap-4 border-y border-line py-6">
      <div className="grid min-w-0 gap-4 @lg:grid-cols-[minmax(0,1fr)_minmax(12rem,auto)] @lg:items-end">
        <div role="status" className="grid min-w-0 gap-1 tabular-nums">
          <span className="text-ui text-ink-2">Projected payroll · {included.length} of {items.length} contracts</span>
          <strong className="font-head text-title font-semibold tracking-tight [overflow-wrap:anywhere]">{money(total / 100)}</strong>
          <span className="text-ui text-ink-2">{delta === 0
            ? (saved ? "Matches saved payroll" : options.length ? "Starting payroll excludes options" : "Starting payroll includes every contract")
            : `${delta > 0 ? "+" : "−"}${money(Math.abs(delta) / 100)} from ${money(baseline / 100)}`}</span>
        </div>
        <div className="grid min-w-0 gap-1">
          <label className="grid gap-1 text-meta font-medium text-ink-2">Spending limit (USD)
            <TextField className="tabular-nums text-ink" value={budget} aria-invalid={threshold === null}
              inputMode="numeric" maxLength={32} placeholder="Optional" aria-describedby="plan-room"
              onChange={event => setBudget(event.target.value)}
              onFocus={event => event.target.select()} onBlur={() => { if (threshold) setBudget(money(threshold)); }} />
          </label>
          <p id="plan-room" role="status" className={`text-ui tabular-nums ${threshold === null || (room ?? 0) < 0 ? "text-red" : "text-ink-2"}`}>
            {threshold === null ? "Enter a positive whole-dollar limit." : room === undefined ? "Set a limit to see remaining room."
              : room === 0 ? "At the limit" : `${money(Math.abs(room) / 100)} ${room > 0 ? "remaining" : "over the limit"}`}
          </p>
        </div>
      </div>
      {threshold && <DataBar value={total} domain={[0, Math.max(total, threshold * 100)]} tone="accent"
        markers={[{ value: threshold * 100, label: "Limit" }]} ariaLabel={`${money(total / 100)} of ${money(threshold)}`} />}
    </section>
    <section aria-label="Contracts" className="mt-6 min-w-0">
      <div className="mb-3 flex flex-wrap items-center gap-2">
        {options.length > 0 && <SegmentedControl label="Show contracts" options={["All", "Options"] as const} value={filter}
          onChange={setFilter} labels={{ All: "All players", Options: `Options (${options.length})` }} />}
        {items.length > 20 && <TextField className="max-w-48" type="search" value={search} aria-label="Find player" placeholder="Find player"
          onChange={event => setSearch(event.target.value)} />}
        <div className="ml-auto flex gap-2">
          <Button size="sm" variant="quiet" disabled={!changed}
            onClick={() => { setToggled(initialToggles); setBudget(initial); }}>
            <ArrowCounterClockwiseIcon size={16} aria-hidden="true" />Reset
          </Button>
        </div>
      </div>
      {options.length > 0 && <p className="mb-3 text-meta text-ink-2">
        {options.filter(selected).length} of {options.length} options included.{" "}
        <button type="button" className="font-medium text-accent-ink hover:underline" onClick={() => {
          const pick = !options.every(selected);
          const next = new Set(changes);
          for (const row of options) { if (pick) next.add(row.index); else next.delete(row.index); }
          setToggled([...next]);
        }}>{options.every(selected) ? "Exclude all options" : "Include all options"}</button>
      </p>}
      <ul className="divide-y divide-line-soft border-y border-line">
        {visible.map(item => <li key={item.name}>
          <label className="group grid min-h-11 cursor-pointer grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 px-2 py-2 text-ui transition-colors duration-150 hover:bg-hover motion-reduce:transition-none @md:grid-cols-[auto_minmax(0,1fr)_minmax(0,1fr)_auto]">
            <Checkbox aria-label={`Include ${item.name}`} checked={selected(item)} onChange={() => toggle(item.index)} />
            <span className="min-w-0 [overflow-wrap:anywhere]">
              {item.name}
              {item.status && <span className="block text-meta text-ink-2 @md:hidden">{item.status}</span>}
            </span>
            <span className="hidden text-meta text-ink-2 [overflow-wrap:anywhere] @md:block">{item.status}</span>
            <span className={`font-medium tabular-nums ${selected(item) ? "" : "text-ink-2"}`}>{money(item.cents / 100)}</span>
          </label>
        </li>)}
      </ul>
      {!visible.length && <p role="status" className="py-4 text-ui text-ink-2">No players match your search.</p>}
      <p className="mt-4 text-meta text-ink-2">{example && `Boston · ${bostonTax.date}. The starting limit is the ${bostonTax.season} tax line. `}
        Only checked salaries count. Actual cap charges can include holds, guarantees and other adjustments.
      </p>
    </section>
  </>;
}
