"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactElement } from "react";
import { Button } from "@/components/ds/Button";
import { Select } from "@/components/ds/Select";
import { TextField } from "@/components/ds/TextField";
import { SourceForm } from "@/components/sources/SourceForm";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { bostonTax } from "@/lib/boston-tax";
import { getSource, listSources, type SourceSnapshot, type SourceSummary } from "@/lib/integrations";
import { createPayrollNotebook, importBostonContracts } from "@/lib/payroll-notebook";
import { openWorkLocation } from "@/lib/open-work";
import { notifyProjectItemsChanged } from "@/lib/project-selection";

const signedPayroll = bostonTax.rows.reduce((sum, row) => sum + (row.option ? 0 : row.amount), 0);
const dollars = (value: number) => "$" + value.toLocaleString("en-US");

function payrollTable(source: SourceSummary) {
  return source.columns.length >= 2 && ["csv", "tsv", "xlsx", "sheets", "drive"].includes(source.kind);
}

export function BostonPayrollStart({ projectId }: { projectId: string }) {
  return <div className="project-notice">
    <div className="grid gap-1">
      <strong className="font-medium text-ink">Boston payroll example · {bostonTax.date}</strong>
      <p>Compare signed salaries with a spending limit you set. No model required.</p>
    </div>
    <PayrollNotebook projectId={projectId} startWithExample trigger={
      <Button size="sm" variant="accent">Try Boston payroll</Button>
    } />
  </div>;
}

type Props = { projectId: string; trigger: ReactElement; startWithExample?: boolean };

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
  const [sources, setSources] = useState<SourceSummary[]>();
  const [table, setTable] = useState<SourceSummary>();
  const [sample, setSample] = useState<SourceSnapshot>();
  const [player, setPlayer] = useState("");
  const [salary, setSalary] = useState("");
  const [threshold, setThreshold] = useState("");
  const [exampleLimit, setExampleLimit] = useState(String(bostonTax.taxDollars));
  const [failure, setFailure] = useState("");
  const running = useRef<AbortController | null>(null);

  function choose(source?: SourceSummary) {
    setTable(source);
    setPlayer(source?.columns.find(name => /player|name/i.test(name)) ?? "");
    setSalary(source?.columns.find(name => /salary|cap hit/i.test(name)) ?? "");
    setFailure("");
  }

  useEffect(() => {
    const request = new AbortController();
    listSources(projectId, request.signal).then(sources => {
      if (request.signal.aborted) return;
      const tables = sources.filter(payrollTable);
      setSources(tables);
      choose(startWithExample ? undefined : tables[0]);
    }).catch(() => { if (!request.signal.aborted) setFailure("Couldn’t load sources. Reopen this form to try again."); });
    return () => {
      request.abort();
      running.current?.abort();
    };
  }, [projectId, startWithExample]);

  function saved(source: SourceSnapshot) {
    onAdded();
    if (!payrollTable(source)) {
      setFailure("Saved in Sources. To calculate payroll, choose a spreadsheet with separate player and salary columns.");
      return;
    }
    setSources(current => [source, ...(current ?? [])]);
    choose(source);
  }

  const limit = table ? threshold : exampleLimit;
  const validLimit = (!!table && !limit) || (Number.isSafeInteger(Number(limit)) && Number(limit) > 0);
  const difference = Number(limit) - signedPayroll;
  const ready = !!sources && validLimit && (!table || !!salary && !!player && player !== salary);

  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy || running.current || !ready) return;
    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    setFailure("");
    try {
      const snapshot = table ? await getSource(table.id, table.revision, controller.signal) : sample ?? await importBostonContracts(projectId);
      if (controller.signal.aborted) {
        if (!table && !sample) notifyProjectItemsChanged();
        return;
      }
      if (!table && !sample) {
        setSample(snapshot);
        onAdded();
      }
      const id = await createPayrollNotebook(snapshot, table
        ? { player, salary, threshold: limit ? Number(limit) : undefined }
        : { player: "Player", salary: "Salary", threshold: Number(limit), example: true }, controller.signal);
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

  const columns = table?.columns.map(value => ({ value, label: value })) ?? [];
  return <div className="grid min-w-0 gap-4 text-ui">
    <div>
      <DialogTitle className="text-body font-semibold">Payroll notebook</DialogTitle>
      <DialogDescription className="mt-1 text-ink-2">Create a dashboard and save its calculations in an editable notebook.</DialogDescription>
    </div>
    {!sources && !failure && <p role="status" className="text-ink-2">Loading spreadsheets…</p>}
    {sources && <div className="grid min-w-0 gap-2">
      {sources.length > 0 && <>
        <span id="contracts-source">Contracts</span>
        <Select aria-labelledby="contracts-source" disabled={busy} value={table?.id ?? "sample"}
          options={[...sources.map(source => ({ value: source.id, label: source.title + " · v" + source.revision })), { value: "sample", label: "Boston example" }]}
          onValueChange={id => choose(sources.find(source => source.id === id))} />
      </>}
      {!table && <div className="grid gap-1 rounded-control bg-inset p-3">
        <strong className="font-medium">Boston example · {bostonTax.season} · {bostonTax.date}</strong>
        <p className="text-ink-2">{sample ? "Contracts saved in Sources." : `Adds a copy of ${bostonTax.rows.length} contracts to Sources.`} Signed salaries total {dollars(signedPayroll)}. Team options appear separately.</p>
      </div>}
      <SourceForm projectId={projectId} onSaved={saved} trigger={
        <Button className="justify-self-start" variant="secondary" size="sm" disabled={busy}>{table ? "Add another spreadsheet" : "Use my own spreadsheet"}</Button>
      } />
    </div>}
    <form onSubmit={create} className="grid min-w-0 gap-4">
      {table && <>
        <div className="grid min-w-0 gap-2">
          <span id="payroll-player">Player column</span>
          <Select aria-labelledby="payroll-player" disabled={busy} options={columns} value={player} onValueChange={setPlayer} />
        </div>
        <div className="grid min-w-0 gap-2">
          <span id="payroll-salary">Salary column in dollars</span>
          <Select aria-labelledby="payroll-salary" disabled={busy} options={columns} value={salary} onValueChange={setSalary} />
          <p className="text-meta text-ink-2">{player && player === salary ? "Choose different columns for players and salaries." : "Includes every row in this version of the table."}</p>
        </div>
      </>}
      {sources && <div className="grid gap-2">
        <label className="grid gap-2">Spending limit in dollars{table ? " (optional)" : ""}
          <TextField type="number" disabled={busy} min={1} max={Number.MAX_SAFE_INTEGER} step={1} required={!table} inputMode="numeric"
            aria-describedby="payroll-limit-help" value={limit} onChange={event => (table ? setThreshold : setExampleLimit)(event.target.value)} />
        </label>
        <div id="payroll-limit-help" className="text-meta text-ink-2">
          {!validLimit ? <p>Enter a positive whole-dollar amount.</p> : table ? <p>{limit ? "Room is the spending limit minus all listed salaries." : "Leave blank to show payroll without a limit."}</p>
            : <p role="status">{difference === 0 ? "Signed payroll matches this limit." : `Signed payroll is ${dollars(Math.abs(difference))} ${difference > 0 ? "below" : "above"} this limit.`}</p>}
          {!table && (limit === String(bostonTax.taxDollars)
            ? <p>The starting limit is the example’s tax line.</p>
            : <Button variant="quiet" size="sm" disabled={busy} onClick={() => setExampleLimit(String(bostonTax.taxDollars))}>Reset to {dollars(bostonTax.taxDollars)} tax line</Button>)}
        </div>
      </div>}
      {failure && <p role="alert" className="text-red">{failure}</p>}
      <div className="flex flex-wrap justify-end gap-2">
        <Button size="sm" variant="quiet" onClick={() => { running.current?.abort(); setBusy(false); close(); }}>Cancel</Button>
        <Button variant="primary" size="sm" type="submit" disabled={!ready} loading={busy}>Create dashboard</Button>
      </div>
    </form>
  </div>;
}
