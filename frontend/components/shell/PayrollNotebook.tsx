"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
import { Checkbox } from "@/components/motion/checkbox";
import { Button } from "@/components/ds/Button";
import { ContractFields, SelectField, SpendingLimitField } from "@/components/analysis/ContractFields";
import { useSpreadsheet } from "@/components/analysis/useSpreadsheet";
import { contractMapping, contractPreview, money, spendingLimit, type ContractMapping } from "@/lib/contracts";
import { SourceForm } from "@/components/sources/SourceForm";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { bostonTax } from "@/lib/boston-tax";
import { getSource, type SourceSnapshot } from "@/lib/integrations";
import { createPayrollNotebook } from "@/lib/payroll-notebook";
import { bostonContractsTitle, importBostonContracts, isBostonExample } from "@/lib/example-spreadsheets";
import { openSourceTool, openWorkLocation } from "@/lib/open-work";
import { notifyProjectItemsChanged } from "@/lib/project-selection";

const { payrollDollars: signedPayroll, optionDollars: optionTotal } = bostonTax;

type Props = { projectId: string; trigger: ReactElement; startWithExample?: "signed" | "all" };

export function PayrollNotebook({ projectId, trigger, startWithExample }: Props) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [addedSource, setAddedSource] = useState(false);
  function close() {
    setOpen(false);
    if (addedSource) notifyProjectItemsChanged();
    setAddedSource(false);
  }
  return <Dialog open={open} onOpenChange={show => {
    if (busy) return;
    if (show) setOpen(true);
    else close();
  }}>
    <DialogTrigger asChild>{trigger}</DialogTrigger>
    <DialogContent className="p-4 sm:p-6">
      <PayrollForm key={projectId} projectId={projectId} startWithExample={startWithExample} busy={busy}
        setBusy={setBusy} onAdded={() => setAddedSource(true)} close={close} />
    </DialogContent>
  </Dialog>;
}

type FormProps = Omit<Props, "trigger"> & {
  busy: boolean;
  setBusy: (value: boolean) => void;
  onAdded: () => void;
  close: () => void;
};

function PayrollForm({ projectId, startWithExample, busy, setBusy, onAdded, close }: FormProps) {
  const sheet = useSpreadsheet(projectId, startWithExample ? { id: "sample" } : undefined);
  const [includeOptions, setIncludeOptions] = useState(startWithExample === "all");
  const [sample, setSample] = useState<SourceSnapshot>();
  const [fields, setFields] = useState<ContractMapping>();
  const [threshold, setThreshold] = useState("");
  const [exampleLimit, setExampleLimit] = useState(() => money(bostonTax.taxDollars));
  const [failure, setFailure] = useState("");
  const [waiting, setWaiting] = useState(0);
  const running = useRef<AbortController | null>(null);
  useEffect(() => () => running.current?.abort(), []);

  const table = sheet.source;
  const example = !sheet.error && !sheet.loading && (sheet.selected === "sample" || !sheet.tables?.length);
  const mapping = table && (fields ?? contractMapping(table));
  const preview = mapping && table && contractPreview(table, mapping);
  const limit = example ? exampleLimit : threshold;
  const amount = spendingLimit(limit);
  const validLimit = amount !== null && (!example || amount !== undefined);
  const candidate = sheet.tables?.find(entry => entry.title === bostonContractsTitle && entry.row_count === bostonTax.rows.length);
  const difference = (amount ?? 0) - signedPayroll - (includeOptions ? optionTotal : 0);
  const ready = validLimit && (example || preview?.error === null);

  function saved(source: SourceSnapshot) {
    onAdded();
    setFields(undefined);
    setFailure("");
    sheet.add(source);
  }

  async function exampleContracts(signal: AbortSignal) {
    if (candidate) {
      const saved = await getSource(candidate.id, candidate.revision, signal);
      signal.throwIfAborted();
      if (saved.project_id === projectId && saved.id === candidate.id && saved.revision === candidate.revision && isBostonExample(saved)) return saved;
    }
    return importBostonContracts(projectId);
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy || running.current || !ready) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    setFailure("");
    try {
      const snapshot = table ?? sample ?? await exampleContracts(controller.signal);
      if (!table && !sample) {
        if (controller.signal.aborted) { notifyProjectItemsChanged(); return; }
        setSample(snapshot);
        onAdded();
      }
      const id = await createPayrollNotebook(snapshot, mapping
        ? { ...mapping, threshold: amount ?? undefined }
        : { player: "Player", salary: "Salary", threshold: amount ?? undefined, example: includeOptions ? "all" : "signed" }, controller.signal, setWaiting);
      if (controller.signal.aborted) return;
      close();
      openWorkLocation("dashboards", "nb", id);
    } catch (cause) {
      if (!controller.signal.aborted) setFailure(cause instanceof Error ? cause.message : "Couldn’t create the notebook.");
    } finally {
      running.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <div className="grid min-w-0 gap-4 text-ui">
    <div>
      <DialogTitle className="text-body font-semibold">Payroll notebook</DialogTitle>
      <DialogDescription className="mt-1 text-ink-2">Create a dashboard and save its calculations in an editable notebook.</DialogDescription>
    </div>
    {sheet.tables && <div className="grid min-w-0 gap-2">
      {(sheet.tables.length > 0 || sheet.error) && <SelectField label="Contracts" disabled={busy} value={sheet.selected ?? ""}
        options={[...sheet.options, { value: "sample", label: "Boston example" }]}
        onValueChange={id => { setFields(undefined); setFailure(""); sheet.select(id); }} />}
      {example && <div className="grid gap-1 rounded-control bg-inset p-3">
        <div className="flex flex-wrap items-baseline gap-x-2">
          <strong className="font-medium">Boston example</strong>
          <span className="text-meta text-ink-2">{bostonTax.season} · {bostonTax.date}</span>
        </div>
        <p className="text-ink-2">{sample ? "Contracts saved in Sources." : candidate
          ? "Reuses the copy in Sources if the contracts match."
          : `Adds ${bostonTax.rows.length} contracts to Sources.`} Signed salaries total {money(signedPayroll)}.</p>
        <Checkbox className="min-h-11" checked={includeOptions} disabled={busy} onCheckedChange={setIncludeOptions}
          label={`Include all three team options (+${money(optionTotal)})`} />
      </div>}
      <SourceForm projectId={projectId} spreadsheetsOnly onSaved={saved} trigger={
        <Button className="justify-self-start" variant="secondary" size="sm" disabled={busy}>{table ? "Add another spreadsheet" : "Use my own spreadsheet"}</Button>
      } />
    </div>}
    {sheet.loading && <p role="status" className="text-ink-2">Loading spreadsheet…</p>}
    {sheet.error && <div className="flex items-center justify-between gap-2">
      <p role="alert" className="text-red">{sheet.error}</p>
      {(!sheet.tables || sheet.selected) && <Button variant="quiet" size="sm" onClick={sheet.retry}>Retry</Button>}
    </div>}
    <form onSubmit={create} className="grid min-w-0 gap-4">
      {table && mapping && preview && <div className="grid min-w-0 gap-3">
        <ContractFields source={table} mapping={mapping} disabled={busy} change={next => { setFields(next); setFailure(""); }} />
        {preview.error !== null ? <p className="text-meta text-ink-2" role="status">{preview.error}</p> :
          <div className="grid gap-1 rounded-control bg-inset p-3">
            <strong role="status" className="font-medium tabular-nums">{money(preview.cents / 100)} · {preview.items.length} {preview.items.length === 1 ? "contract" : "contracts"}</strong>
            <p className="text-meta text-ink-2">Includes every listed salary{preview.items.some(row => row.option) ? ", including options" : ""}.{" "}
              <button type="button" className="text-accent-ink underline underline-offset-4" disabled={busy}
                onClick={() => { close(); openSourceTool("cap", table); }}>Choose individual contracts</button>
            </p>
          </div>}
      </div>}
      {(example || table) && <div className="grid gap-2">
        <label className="grid gap-2">Spending limit in dollars{table ? " (optional)" : ""}
          <SpendingLimitField value={limit} change={example ? setExampleLimit : setThreshold}
            disabled={busy} required={example} describedBy="payroll-limit-help" />
        </label>
        <div id="payroll-limit-help" className="text-meta text-ink-2">
          {!validLimit ? <p className="text-red" role="status">Enter a positive whole-dollar amount.</p> : table ? <p>{amount ? "Room is the limit minus the listed salaries." : "Leave blank to show payroll without a limit."}</p>
            : <p role="status">{difference === 0 ? "Payroll matches this limit." : `Payroll is ${money(Math.abs(difference))} ${difference > 0 ? "below" : "above"} this limit.`}</p>}
          {example && (amount === bostonTax.taxDollars
            ? <p>The starting limit is the example’s tax line.</p>
            : <Button variant="quiet" size="sm" disabled={busy} onClick={() => setExampleLimit(money(bostonTax.taxDollars))}>Reset to {money(bostonTax.taxDollars)} tax line</Button>)}
        </div>
      </div>}
      {waiting > 0 && <p role="status" className="text-ink-2">The server is busy. Saving will resume in up to {waiting} seconds.</p>}
      {failure && <p role="alert" className="text-red">{failure}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="quiet" disabled={busy && !waiting} onClick={() => { running.current?.abort(); setBusy(false); close(); }}>Cancel</Button>
        <Button variant="primary" size="sm" type="submit" disabled={!ready} loading={busy}>Create dashboard</Button>
      </div>
    </form>
  </div>;
}
