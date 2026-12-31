"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { FilePlusIcon, TableIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { Select } from "@/components/ds/Select";
import { Skeleton } from "@/components/ds/Skeleton";
import { SourceForm } from "@/components/sources/SourceForm";
import { bostonTax } from "@/lib/boston-tax";
import { bostonContractsTitle, finalsReport, importBostonContracts, importFinalsStarters } from "@/lib/example-spreadsheets";
import { openSourceTool, type AnalysisLocation } from "@/lib/open-work";
import { spreadsheet } from "@/lib/table-analysis";
import { notifyProjectItemsChanged } from "@/lib/project-selection";
import type { SourceSnapshot } from "@/lib/integrations";
import { PayrollPlan } from "./PayrollPlan";
import { SavedAnalysis } from "./SavedAnalysis";
import { Research } from "./Research";
import { useSpreadsheet } from "./useSpreadsheet";

export type AnalysisProps = {
  source: SourceSnapshot;
  header: (action?: ReactNode) => ReactNode;
};

type Props = {
  tab: "compare" | "cap";
  projectId: string;
  sourceId: string | null;
  analysis?: AnalysisLocation;
  revision: string | null;
};

export function SpreadsheetWorkspace({ tab, projectId, sourceId, revision, analysis }: Props) {
  const payroll = tab === "cap";
  const version = revision === null ? undefined : /^[1-9]\d*$/.test(revision) ? Number(revision) : NaN;
  const sheet = useSpreadsheet(projectId, sourceId === null ? undefined : { id: sourceId, revision: version }, tab);
  const { source, latest } = sheet;
  const invalid = latest && version !== undefined && (!Number.isSafeInteger(version) || version > latest.revision);
  const hasExample = sheet.tables?.some(entry => payroll ? entry.title === bostonContractsTitle : entry.url === finalsReport);
  const sampleName = payroll ? "Use Boston contracts" : "Use Finals box score";
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [sample, setSample] = useState<"idle" | "adding" | "failed">("idle");
  function added(file: SourceSnapshot) {
    notifyProjectItemsChanged();
    if (!active.current) return;
    setSample("idle");
    if (sheet.add(file)) openSourceTool(tab, file);
  }
  async function tryExample() {
    setSample("adding");
    try {
      const example = await (payroll ? importBostonContracts(projectId) : importFinalsStarters(projectId));
      added(example);
    } catch {
      setSample("failed");
    }
  }

  const loading = sheet.loading || (!!source && sample === "adding");
  const empty = sheet.tables?.length === 0 && !loading;
  const title = payroll ? "Payroll planner" : "Research";
  const upload = <SourceForm projectId={projectId} spreadsheetsOnly onSaved={added} trigger={
    <Button size="sm" variant={empty ? "primary" : "secondary"} disabled={sample === "adding"}
      aria-label="Add spreadsheet" title="Add spreadsheet">
      <FilePlusIcon size={16} aria-hidden="true" />
      <span className={empty ? undefined : "hidden @md:inline"}>Add spreadsheet</span>
    </Button>
  } />;

  const header = (action?: ReactNode) => <>
    <header className="mb-4 flex flex-wrap items-center justify-between gap-3 @md:mb-6">
      <h1 className="font-head text-title leading-tight font-semibold tracking-tight">{title}</h1>
      {action}
    </header>
    {!!sheet.options.length && !loading && <div className="mb-4 flex flex-wrap items-center gap-2">
      <span id="active-spreadsheet" className="sr-only">Spreadsheet</span>
      <Select aria-labelledby="active-spreadsheet" className="min-w-0 flex-1 @md:max-w-sm" value={source?.id ?? ""}
        title={source?.title} contentClassName="min-w-[min(24rem,calc(100vw-2rem))] [&_.truncate]:whitespace-normal [&_.truncate]:[overflow-wrap:anywhere]"
        placeholder={sample === "adding" ? "Adding example…" : "Choose a spreadsheet"} disabled={sample === "adding"}
        options={!source || hasExample ? sheet.options : [...sheet.options, { value: "example", label: sampleName }]} onValueChange={id => {
          if (id === source?.id) return;
          if (id === "example") { void tryExample(); return; }
          const next = sheet.tables?.find(row => row.id === id);
          if (next) openSourceTool(tab, next);
        }} />
      {source && <Button variant="quiet" size="sm" aria-label="View source" title="View source" onClick={() => openSourceTool("sources", source)}>
        <TableIcon size={16} aria-hidden="true" /><span className="hidden @md:inline">View source</span>
      </Button>}
      {upload}
      {source && latest && latest.revision !== source.revision &&
        <div className="flex basis-full flex-wrap items-center justify-between gap-2 text-meta text-ink-2 @lg:basis-auto">
          Viewing version {source.revision}
          {spreadsheet(latest)
            ? <Button size="sm" variant="accentTint" onClick={() => openSourceTool(tab, latest)}>Use version {latest.revision}</Button>
            : <Button size="sm" onClick={() => openSourceTool("sources", latest)}>View version {latest.revision} in Sources</Button>}
        </div>}
    </div>}
  </>;

  return <section aria-label={title} className="workspace-page @container mx-auto! min-w-0 max-w-5xl! px-4! py-6! sm:px-6! sm:py-8!">
    {(!source || loading) && header()}
    {sample === "failed" && <p role="alert" className="mb-4 text-ui text-red">Couldn’t add the example. Check your connection and try again.</p>}
    {sheet.error && <div role="alert" className="mb-4 flex flex-wrap items-center justify-between gap-2 text-ui text-red">
      {sheet.error}
      {invalid && latest ? <Button size="sm" onClick={() => openSourceTool(tab, latest)}>Use version {latest.revision}</Button>
        : (!sheet.tables || sheet.selected) && <Button size="sm" onClick={sheet.retry}>Retry</Button>}
    </div>}
    {(empty || (!source && !loading && !sheet.error)) && <div className="grid justify-items-start gap-4 border-y border-line py-8">
      <TableIcon size={24} aria-hidden="true" className="text-ink-2" />
      <div className="grid max-w-lg gap-1">
        <h2 className="text-body font-semibold">{payroll ? "Plan a roster against your budget" : "Rank and compare players"}</h2>
        <p className="text-ui text-ink-2">{payroll
          ? "Start with one contract per player. Choose who to include and see how much room you have left."
          : "Choose a stat, find the leaders and compare up to four players from your spreadsheet."}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        {empty && upload}
        <Button size="sm" variant={empty ? "secondary" : "primary"} onClick={tryExample} loading={sample === "adding"}>{sampleName}</Button>
      </div>
      <p className="text-meta text-ink-2">{payroll
        ? <>The example adds {bostonTax.rows.length} contracts from {bostonTax.date} to this project.</>
        : <>The example adds stats for both starting lineups from the <a className="text-accent-ink underline underline-offset-4"
            target="_blank" rel="noreferrer" href={finalsReport}>2024 Finals, Game 5</a>.</>}</p>
    </div>}
    {loading && <div className="grid gap-3" role="status" aria-label="Loading spreadsheet">
      <Skeleton className="h-8 w-64 max-w-full" /><Skeleton className="h-24" />
    </div>}
    {source && !loading && (analysis
      ? <SavedAnalysis key={source.id + source.revision} source={source} header={header} location={analysis} tab={tab}>
          {saved => saved.link.kind === "payroll"
            ? <PayrollPlan source={source} header={header} saved={{ ...saved, link: saved.link }} />
            : <Research source={source} header={header} saved={{ ...saved, link: saved.link }} />}
        </SavedAnalysis>
      : payroll ? <PayrollPlan key={source.id + source.revision} source={source} header={header} />
        : <Research key={source.id + source.revision} source={source} header={header} />)}
  </section>;
}
