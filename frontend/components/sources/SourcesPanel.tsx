"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowLeftIcon, ArrowUpRightIcon, CaretRightIcon, CheckIcon, CopyIcon, DownloadSimpleIcon, FilesIcon, FileTextIcon, FilmStripIcon, NotebookIcon, TableIcon } from "@phosphor-icons/react";
import { Button } from "@/components/ds/Button";
import { DataState } from "@/components/ds/DataState";
import { RecordsTable } from "@/components/ds/RecordsTable";
import { downloadText, rowsCsv } from "@/lib/dashboard";
import { useCopy } from "@/components/motion/vendor-lib/hooks/use-copy";
import { AgentDisclosure } from "@/components/motion/agents/agent-disclosure";
import { SearchableList } from "@/components/shell/SearchableList";
import { useToolSelection } from "@/components/shell/ToolAgent";
import { getSource, listSources, sourceContext, sourceLabels, type SourceSnapshot, type SourceSummary } from "@/lib/integrations";
import { openSourceTool, openWorkLocation } from "@/lib/open-work";
import { spreadsheet } from "@/lib/table-analysis";
import { SourceForm } from "./SourceForm";
import { filmExport } from "./film";
import { ExportButton } from "./ExportButton";

type Props = {
  projectId: string;
  sourceId?: string | null;
  sourceRevision?: string | null;
  onOpen?: (id: string | null) => void;
  onNotebook?: (source: SourceSnapshot) => void;
  onChange?: () => void;
};

function metadata(source: SourceSummary) {
  const date = new Date(source.updated_at).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  const selection = source.kind === "pdf" && source.selection
    ? `${source.selection.includes("-") ? "Pages" : "Page"} ${source.selection.replace("-", "–")}` : source.selection;
  return [sourceLabels[source.kind], selection, `Version ${source.revision}`, date].filter(Boolean).join(" · ");
}

function isDocument(source: SourceSummary) {
  return source.kind === "pdf" || source.kind === "md" || source.kind === "txt";
}

function DocumentPreview({ rows }: { rows: SourceSnapshot["rows"] }) {
  return <div className="max-w-prose space-y-6 [overflow-wrap:anywhere]">{rows.map((row, index) => {
    const lines = row.line_start === row.line_end ? `Line ${row.line_start}` : `Lines ${row.line_start}–${row.line_end}`;
    const label = row.page ? `Page ${row.page}${row.part === 1 ? "" : ` · Part ${row.part}`}` : [row.section, lines].filter(Boolean).join(" · ");
    return <section key={index}>
      <h2 className="mb-2 text-meta font-semibold text-ink-2">{label}</h2>
      <p className="whitespace-pre-wrap text-body leading-relaxed">{row.text ?? "No selectable text on this page."}</p>
    </section>;
  })}</div>;
}

function isNote(source: SourceSummary) {
  return source.kind === "film" || source.kind === "note" || source.kind === "slack" || source.kind === "notion" ||
    (source.kind === "drive" && source.columns.length === 1 && source.columns[0] === "notes" && source.row_count === 1);
}

function TableName({ label, name }: { label: string; name: string }) {
  const [error, setError] = useState(false);
  const { copy, copied } = useCopy({ onCopy: async () => {
    setError(false);
    try { await navigator.clipboard.writeText(name); }
    catch (cause) { setError(true); throw cause; }
  } });
  return <div className="flex min-w-0 flex-wrap items-center gap-x-2 text-meta">
    <span className="w-20 text-ink-2">{label}</span>
    <div className="flex min-w-0 max-w-full items-center gap-1">
      <code className="min-w-0 select-all [overflow-wrap:anywhere]">{name}</code>
      <Button variant="quiet" size="icon" onClick={copy} aria-label={`Copy ${label.toLowerCase()} table name`} title={copied ? "Copied" : "Copy table name"}>
        {copied ? <CheckIcon size={16} aria-hidden="true" /> : <CopyIcon size={16} aria-hidden="true" />}
      </Button>
    </div>
    <span role="status" className={error ? "text-red" : "sr-only"}>{error ? "Select the table name to copy it manually." : copied ? "Table name copied" : ""}</span>
  </div>;
}

function SourceDetail({ source, latest, selectRevision, onSaved, onNotebook, reload }: {
  source: SourceSnapshot; latest: number; selectRevision: (revision: number) => void;
  onSaved: (source: SourceSnapshot) => void; onNotebook: Props["onNotebook"]; reload: () => void;
}) {
  const [page, setPage] = useState(0);
  const [sqlOpen, setSqlOpen] = useState(false);
  const current = source.revision === latest;
  const count = 25;
  const first = count * page;
  const last = Math.min(first + count, source.row_count);
  const visible = source.rows.slice(first, last);
  function downloadCsv() {
    const rows = source.rows.map(row => source.columns.map(column => row[column]));
    const title = source.title.replace(/\.(csv|tsv|xlsx)$/i, "");
    downloadText(`${title} v${source.revision}.csv`, rowsCsv(source.columns, rows), "text/csv");
  }
  const notes = isNote(source) && typeof source.rows[0]?.notes === "string"
    ? source.rows[0].notes : null;
  const table = `src_${source.id}`;
  const pinned = `${table}_v${source.revision}`;
  useToolSelection(sourceContext(source));
  return <article className="min-w-0 space-y-6">
    <header className="flex flex-wrap items-center justify-between gap-3">
      <div className="min-w-0 [overflow-wrap:anywhere]">
        <h1 id={`source-${source.id}`} tabIndex={-1} aria-describedby={`source-meta-${source.id}`} className="font-head text-title leading-tight font-semibold tracking-tight">{source.title}</h1>
        <p id={`source-meta-${source.id}`} className="mt-2 text-ui text-ink-2">{metadata(source)}
          {source.kind === "film" && !source.url && typeof source.rows[0]?.file_name === "string" &&
            <> · <bdi>{source.rows[0].file_name}</bdi></>}
        </p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {source.url && <a href={source.url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-11 items-center gap-1 px-1 text-ui text-accent-ink hover:underline">
          {source.kind === "film" ? "Open video" : "Open original"}<ArrowUpRightIcon size={20} aria-hidden="true" /></a>}
        {!isNote(source) && !isDocument(source) && <Button size="sm" variant="quiet" onClick={downloadCsv}>
          <DownloadSimpleIcon size={16} aria-hidden="true" />Download CSV
        </Button>}
        {current && <SourceForm projectId={source.project_id} current={source} onSaved={onSaved} onConflictCancel={reload} />}
        {notes && <ExportButton title={source.title} text={source.kind === "film" ? filmExport(source) : notes} />}
      </div>
    </header>
    {latest > 1 && <div className="flex flex-wrap items-center gap-2 text-meta text-ink-2" aria-label="Version history">
      <Button size="sm" disabled={source.revision <= 1} onClick={() => selectRevision(source.revision - 1)}>Older</Button>
      <span>Version {source.revision} of {latest}</span>
      <Button size="sm" disabled={current} onClick={() => selectRevision(source.revision + 1)}>Newer</Button>
      {!current && <Button size="sm" variant="quiet" onClick={() => selectRevision(latest)}>Latest</Button>}
    </div>}
    <div className="flex flex-wrap items-center gap-2">
      {spreadsheet(source) && <>
        <Button size="sm" variant="primary" onClick={() => openSourceTool("compare", source)}>Rank and compare</Button>
        <Button size="sm" onClick={() => openSourceTool("cap", source)}>Plan payroll</Button>
      </>}
      {source.kind === "film" && <Button size="sm" onClick={() => openSourceTool("scout", source)}>Review in Scouting</Button>}
      {onNotebook && <Button size="sm" variant="quiet" onClick={() => onNotebook(source)}><NotebookIcon size={16} aria-hidden="true" />Open version {source.revision} in notebook</Button>}
    </div>
    {notes ? <p className="max-w-prose whitespace-pre-wrap text-body leading-relaxed [overflow-wrap:anywhere]">{notes}</p> : <>
      {isDocument(source) ? <DocumentPreview rows={visible} />
        : <RecordsTable rows={visible} sourceColumns={source.columns} title={source.title} showHeading={false} source={`${source.row_count} ${source.row_count === 1 ? "row" : "rows"} · ${source.columns.length} ${source.columns.length === 1 ? "column" : "columns"}`} />}
      {source.row_count > count && <div className="flex flex-wrap items-center justify-end gap-3 text-meta">
        <span aria-live="polite">{isDocument(source) ? "Passages" : "Rows"} {first + 1}–{last} of {source.row_count}</span>
        <Button size="sm" disabled={!first} onClick={() => setPage(page - 1)}>Previous</Button>
        <Button size="sm" disabled={last >= source.row_count} onClick={() => setPage(page + 1)}>Next</Button>
      </div>}
    </>}
    <section aria-label="SQL table names" className="border-t border-line pt-3">
      <Button size="sm" variant="quiet" className="text-ink-2" aria-expanded={sqlOpen} aria-controls={`table-names-${source.id}`}
        onClick={() => setSqlOpen(!sqlOpen)}>
        <CaretRightIcon size={16} aria-hidden="true" className={`transition-transform duration-[var(--motion-fast)] motion-reduce:transition-none ${sqlOpen ? "rotate-90" : ""}`} />
        SQL table names
      </Button>
      <AgentDisclosure open={sqlOpen} id={`table-names-${source.id}`}>
        <div className="grid min-w-0 gap-2 pt-2">
          <p className="text-meta text-ink-2">Latest follows refreshes. Use version {source.revision} to keep your results reproducible.</p>
          <TableName label="Latest" name={table} />
          <TableName label={`Version ${source.revision}`} name={pinned} />
        </div>
      </AgentDisclosure>
    </section>
  </article>;
}

export function SourcesPanel({ projectId, sourceId, sourceRevision, onOpen, onNotebook, onChange }: Props) {
  const [local, setLocal] = useState<string | null>(null);
  const selected = onOpen ? sourceId : local;
  const [sources, setSources] = useState<SourceSummary[]>([]);
  const [snapshot, setSnapshot] = useState<SourceSnapshot | null>(null);
  const [version, setVersion] = useState<{ id: string; revision: number }>();
  const localRevision = version?.id === selected ? version?.revision : undefined;
  const revision = sourceRevision == null ? localRevision : /^[1-9]\d*$/.test(sourceRevision) ? Number(sourceRevision) : NaN;
  const focusVersion = useRef(false);
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setLoading(true);
    setError("");
    if (!projectId) return;
    listSources(projectId, signal).then(async list => {
      if (signal.aborted) return;
      setSources(list);
      if (!selected) return;
      const item = list.find(entry => entry.id === selected && entry.project_id === projectId);
      if (!item) throw new Error("This source is unavailable in this project.");
      if (revision !== undefined && (!Number.isSafeInteger(revision) || revision > item.revision))
        throw new Error("The requested version is unavailable.");
      const saved = await getSource(selected, revision, signal);
      if (saved.id !== selected || saved.project_id !== projectId || (revision !== undefined && saved.revision !== revision))
        throw new Error("The requested source version could not be verified.");
      if (!signal.aborted) setSnapshot(saved);
    }).catch(cause => {
      if (!signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load sources.");
    }).finally(() => { if (!signal.aborted) setLoading(false); });
    return () => controller.abort();
  }, [projectId, selected, attempt, revision]);

  useEffect(() => {
    if (!focusVersion.current || loading) return;
    focusVersion.current = false;
    if (snapshot) document.getElementById(`source-${snapshot.id}`)?.focus();
  }, [loading, snapshot, error]);

  function open(id: string | null) {
    setVersion(undefined);
    if (onOpen) onOpen(id);
    else setLocal(id);
  }

  function selectRevision(next?: number) {
    focusVersion.current = true;
    if (sourceRevision !== undefined) openWorkLocation("sources", "sourceRevision", next ? String(next) : null);
    else setVersion(selected && next ? { id: selected, revision: next } : undefined);
  }

  function saved(next: SourceSnapshot) {
    focusVersion.current = true;
    setSnapshot(next);
    setSources(previous => [next, ...previous.filter(source => source.id !== next.id)]);
    if (selected !== next.id) open(next.id);
    else if (revision !== undefined) selectRevision();
    onChange?.();
  }

  function reload() {
    focusVersion.current = true;
    setAttempt(value => value + 1);
  }

  const latest = sources.find(source => source.id === selected && source.project_id === projectId)?.revision;
  const add = <SourceForm projectId={projectId} onSaved={saved} />;
  return <section className="workspace-page min-w-0 space-y-6 any-pointer-coarse:[--control-sm:2.75rem]" aria-label="Project sources">
    {selected ? <Button variant="quiet" size="sm" className="-ml-3" onClick={() => open(null)}><ArrowLeftIcon size={20} aria-hidden="true" />All sources</Button>
      : <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-head text-title leading-tight font-semibold tracking-tight">Sources</h1>
          <p className="mt-2 text-ui leading-relaxed text-ink-2">Dime can use sources saved here across all your projects.</p>
        </div>
        {sources.length > 0 && add}
      </header>}
    {loading ? <p className="text-ui text-ink-3" role="status">Loading sources…</p> : error ? <>
      <DataState tone="error" label={error} />
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={reload}>Try again</Button>
        {latest && revision !== undefined && <Button size="sm" onClick={() => selectRevision()}>Open latest version</Button>}
      </div>
    </> : selected ? snapshot && snapshot.project_id === projectId && snapshot.id === selected && latest && (revision === undefined || snapshot.revision === revision) &&
      <SourceDetail key={`${selected}:${snapshot.revision}`} source={snapshot} latest={latest} selectRevision={selectRevision} onSaved={saved} onNotebook={onNotebook} reload={reload} />
      : !sources.length ? <div className="flex flex-col items-center border-t border-line py-12 text-center sm:py-12">
        <FilesIcon size={24} className="mb-4 text-ink-2" aria-hidden="true" />
        <h2 className="font-head text-body font-semibold">No sources in this project</h2>
        <p className="mt-2 mb-4 max-w-sm text-ui leading-relaxed text-ink-2">Add a spreadsheet, document, scouting note or film link. You can also import from Drive, Sheets, Slack or Notion.</p>
        {add}
      </div>
      : <SearchableList key={projectId} items={sources.filter(item => item.project_id === projectId)} label="Search sources"
          searchText={source => [source.title, sourceLabels[source.kind], source.selection, ...source.columns].join(" ")}>
          {matches => <ul className="divide-y divide-line border-y border-line">{matches.map(source => {
            const Icon = source.kind === "film" ? FilmStripIcon : isDocument(source) || isNote(source) ? FileTextIcon : TableIcon;
            return <li key={source.id}>
              <button type="button" onClick={() => open(source.id)} className="flex min-h-14 w-full items-center gap-3 rounded-control px-2 py-3 text-left hover:bg-hover">
                <Icon className="shrink-0 text-ink-2" size={20} aria-hidden="true" />
                <span className="min-w-0 grow [overflow-wrap:anywhere]"><span className="block text-ui font-medium">{source.title}</span>
                  <span className="mt-0 block text-meta text-ink-3">{metadata(source)}</span></span>
                <CaretRightIcon className="shrink-0 text-ink-3" size={16} aria-hidden="true" />
              </button>
            </li>;
          })}</ul>}
        </SearchableList>}
  </section>;
}
