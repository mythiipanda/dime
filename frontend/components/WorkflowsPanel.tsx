"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowLeftIcon, ArrowRightIcon, CheckIcon, CaretDownIcon, PlusIcon } from "@phosphor-icons/react";
import { TEAM_ABBR_BY_FULL_NAME } from "../lib/teams";
import { currentSeasonLabel, workflows, validateWorkflow, type Workflow, type WorkflowValues } from "../lib/workflows";
import { mintWorkflowTemplate } from "../lib/workflow-templates";
import { customObjectId, deleteCustomWorkflow, listCustomWorkflows, mintCustomWorkflow, updateCustomWorkflow, workflowFromCustom, type CustomWorkflowRecord } from "../lib/custom-workflows";
import { SavedWorkflowTemplates } from "./WorkflowTemplates";
import { WorkflowEditor } from "./WorkflowEditor";
import { Button } from "./ds/Button";
import { OverflowMenu, OverflowMenuItem, OverflowMenuSeparator } from "./ds/OverflowMenu";
import { SegmentedControl } from "./ds/SegmentedControl";
import { TextField } from "./ds/TextField";

const baseCategories = ["All tasks", "Game prep", "Roster", "Player evaluation"] as const;
const countLabel = (count: number, label: string) => `${count} ${label}${count === 1 ? "" : "s"}`;
const maxSections = Math.max(...workflows.map(workflow => workflow.deliverable.length));

function cleanValues(values: WorkflowValues): WorkflowValues {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value));
}

function WorkflowCard({ workflow, custom, onChoose }: { workflow: Workflow; custom?: boolean; onChoose: (workflow: Workflow) => void }) {
  const requiredFields = workflow.fields.filter(field => field.required).length;
  const sectionWidth = `${Math.round((workflow.deliverable.length / maxSections) * 100)}%`;
  return <button className="workflow-card group w-full text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" style={{ borderRadius: "var(--radius-card)", padding: "var(--space-panel)" }} onClick={() => onChoose(workflow)}>
    <span className="flex items-center justify-between gap-4">
      <span className="text-meta text-ink-3">{workflow.category}{custom ? ", Yours" : ""}</span>
      <ArrowRightIcon aria-hidden="true" width={16} height={16} className="shrink-0 text-ink-3 opacity-0 transition-opacity group-hover:text-ink group-hover:opacity-100 group-focus-visible:text-ink group-focus-visible:opacity-100" />
    </span>
    <h3 className="mt-4 font-head text-body font-semibold tracking-tight text-ink">{workflow.title}</h3>
    <p className="mt-2 max-w-[32ch] text-meta leading-5 text-ink-2">{workflow.summary}</p>
    <span className="sr-only">{countLabel(workflow.deliverable.length, "section")}, {countLabel(requiredFields, "required field")}, {requiredFields}/{workflow.fields.length} inputs</span>
    <span aria-hidden="true" className="mt-auto block pt-6">
      <span className="flex items-baseline justify-between gap-3 text-meta text-ink-3"><span>Sections</span><span className="font-semibold tabular-nums text-ink">{workflow.deliverable.length}</span></span>
      <span className="mt-2 block h-1 bg-field"><span className="ml-auto block h-full bg-ink-2" style={{ width: sectionWidth }} /></span>
      <span className="mt-3 flex items-center justify-between gap-3 text-meta text-ink-3"><span>{countLabel(requiredFields, "required field")}</span><span className="tabular-nums">{requiredFields}/{workflow.fields.length} inputs</span></span>
    </span>
  </button>;
}

type View =
  | { kind: "index" }
  | { kind: "run"; workflow: Workflow }
  | { kind: "create" }
  | { kind: "edit"; record: CustomWorkflowRecord };

type CustomState =
  | { phase: "loading" }
  | { phase: "error" }
  | { phase: "ready"; records: CustomWorkflowRecord[] };

export default function WorkflowsPanel({ onRun }: { onRun: (request: string) => void }) {
  const [view, setView] = useState<View>({ kind: "index" });
  const [values, setValues] = useState<WorkflowValues>({});
  const [category, setCategory] = useState<string>("All tasks");
  const [refreshToken, setRefreshToken] = useState(0);
  const [loadedTemplate, setLoadedTemplate] = useState("");
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saveStatus, setSaveStatus] = useState("");
  const [customState, setCustomState] = useState<CustomState>({ phase: "loading" });
  const [customBusy, setCustomBusy] = useState(false);
  const [customError, setCustomError] = useState("");
  const [customStatus, setCustomStatus] = useState("");
  const [confirmingDelete, setConfirmingDelete] = useState("");
  const [customAttempt, setCustomAttempt] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (view.kind === "index") return;
    rootRef.current?.scrollIntoView?.({ block: "start", inline: "nearest" });
  }, [view.kind]);

  const selected = view.kind === "run" ? view.workflow : null;
  const issues = selected ? validateWorkflow(selected, values) : [];
  const missing = issues.filter(issue => issue.kind === "required");

  useEffect(() => {
    let active = true;
    listCustomWorkflows().then(result => {
      if (!active) return;
      if (result.error) setCustomState({ phase: "error" });
      else setCustomState({ phase: "ready", records: result.records });
    });
    return () => { active = false; };
  }, [refreshToken, customAttempt]);

  const customWorkflows: { record: CustomWorkflowRecord; workflow: Workflow }[] = customState.phase === "ready"
    ? customState.records.flatMap(record => {
      const workflow = workflowFromCustom(record);
      return workflow ? [{ record, workflow }] : [];
    })
    : [];
  const extraCategories = [...new Set(customWorkflows.map(item => item.workflow.category))]
    .filter(name => !(baseCategories as readonly string[]).includes(name));
  const categories = [...baseCategories, ...extraCategories];
  const allWorkflows = [
    ...customWorkflows.map(item => ({ workflow: item.workflow, custom: true })),
    ...workflows.map(workflow => ({ workflow, custom: false })),
  ];
  const visibleWorkflows = allWorkflows.filter(item => category === "All tasks" || item.workflow.category === category);

  function chooseWorkflow(workflow: Workflow) {
    setView({ kind: "run", workflow });
    setValues({});
    setLoadedTemplate("");
    setSaveOpen(false);
    setSaveName(workflow.title);
    setSaveError("");
    setSaveStatus("");
  }

  function instantiate(workflow: Workflow, nextValues: WorkflowValues, templateTitle: string) {
    setView({ kind: "run", workflow });
    setValues(nextValues);
    setLoadedTemplate(templateTitle);
    setSaveOpen(false);
    setSaveName(templateTitle);
    setSaveError("");
    setSaveStatus("");
  }

  async function saveTemplate(event: FormEvent) {
    event.preventDefault();
    if (!selected || saveBusy || issues.length) return;
    const title = saveName.trim();
    if (!title) {
      setSaveError("Template name is required.");
      return;
    }
    setSaveBusy(true);
    setSaveError("");
    setSaveStatus("");
    const created = await mintWorkflowTemplate(title, { workflow_id: selected.id, values: cleanValues(values) });
    setSaveBusy(false);
    if (!created) {
      setSaveError("Could not save the template. Check your connection and try again.");
      return;
    }
    setSaveOpen(false);
    setSaveStatus(`Template '${title}' saved.`);
    setRefreshToken(value => value + 1);
  }

  async function createWorkflow(title: string, payload: Parameters<typeof mintCustomWorkflow>[1]) {
    if (customBusy) return;
    setCustomBusy(true);
    setCustomError("");
    const created = await mintCustomWorkflow(title, payload);
    setCustomBusy(false);
    if (!created) {
      setCustomError("Could not save the workflow. Check your connection and try again.");
      return;
    }
    setView({ kind: "index" });
    setCustomStatus(`Workflow '${title}' created.`);
    setRefreshToken(value => value + 1);
  }

  async function editWorkflow(record: CustomWorkflowRecord, title: string, payload: Parameters<typeof mintCustomWorkflow>[1]) {
    if (customBusy) return;
    setCustomBusy(true);
    setCustomError("");
    const ok = await updateCustomWorkflow(record.object_id, title, payload);
    setCustomBusy(false);
    if (!ok) {
      setCustomError("Could not save the workflow. Check your connection and try again.");
      return;
    }
    setView({ kind: "index" });
    setCustomStatus(`Workflow '${title}' saved.`);
    setRefreshToken(value => value + 1);
  }

  async function removeWorkflow(record: CustomWorkflowRecord) {
    if (customBusy) return;
    setCustomBusy(true);
    setCustomError("");
    setCustomStatus("");
    const ok = await deleteCustomWorkflow(record.object_id);
    setCustomBusy(false);
    if (!ok) {
      setCustomError(`Could not delete '${record.title}'. Check your connection and try again.`);
      return;
    }
    setConfirmingDelete("");
    setCustomStatus(`'${record.title}' deleted.`);
    setRefreshToken(value => value + 1);
  }

  if (view.kind === "create") {
    return <div className="workflow-page" ref={rootRef}>
      <WorkflowEditor busy={customBusy} error={customError} onSave={(title, payload) => void createWorkflow(title, payload)} onCancel={() => { setView({ kind: "index" }); setCustomError(""); }} />
    </div>;
  }

  if (view.kind === "edit") {
    return <div className="workflow-page" ref={rootRef}>
      <WorkflowEditor busy={customBusy} error={customError} initialTitle={view.record.title} initialPayload={view.record.payload} onSave={(title, payload) => void editWorkflow(view.record, title, payload)} onCancel={() => { setView({ kind: "index" }); setCustomError(""); }} />
    </div>;
  }

  return <div className="workflow-page" ref={rootRef}>
    {!selected ? <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-head text-title font-semibold tracking-tight text-ink">Choose the analysis you need</h1>
        <div className="flex items-center gap-3 pb-1">
          <span className="hidden text-meta tabular-nums text-ink-3 sm:block">{category === "All tasks" ? countLabel(allWorkflows.length, "workflow") : `${visibleWorkflows.length} of ${countLabel(allWorkflows.length, "workflow")}`}</span>
          <Button size="sm" variant="secondary" onClick={() => { setView({ kind: "create" }); setCustomError(""); setCustomStatus(""); }}><PlusIcon width={14} height={14} />New workflow</Button>
        </div>
      </div>
      <div className="mb-6 overflow-x-auto pb-1"><SegmentedControl options={categories} value={category} onChange={setCategory} /></div>
      {customState.phase === "error" ? <div role="alert" className="mb-6 flex flex-wrap items-center gap-3"><p className="text-ui text-red">Could not load your workflows. Check your connection and try again.</p><Button size="sm" onClick={() => setCustomAttempt(value => value + 1)}>Retry</Button></div> : null}
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {visibleWorkflows.map(item => {
          const objectId = item.custom ? customObjectId(item.workflow.id) : null;
          const record = objectId && customState.phase === "ready" ? customState.records.find(candidate => candidate.object_id === objectId) : null;
          return <div key={item.workflow.id} className="relative min-w-0">
            <WorkflowCard workflow={item.workflow} custom={item.custom} onChoose={chooseWorkflow} />
            {record ? <span className="absolute right-3 top-3" onClick={event => event.stopPropagation()} onKeyDown={event => event.stopPropagation()}>
              {confirmingDelete === record.object_id ? <span className="flex items-center gap-2 rounded-control border border-line-soft bg-surface p-2 shadow-lg">
                <span className="text-meta text-ink-2">Delete?</span>
                <Button size="xs" variant="destructive" loading={customBusy} onClick={() => void removeWorkflow(record)}>Delete</Button>
                <Button size="xs" variant="quiet" onClick={() => setConfirmingDelete("")}>Cancel</Button>
              </span> : <OverflowMenu label={`Actions for ${record.title}`}>
                <OverflowMenuItem onSelect={() => { setView({ kind: "edit", record }); setCustomError(""); setCustomStatus(""); }}>Edit workflow</OverflowMenuItem>
                <OverflowMenuSeparator />
                <OverflowMenuItem destructive onSelect={() => setConfirmingDelete(record.object_id)}>Delete workflow</OverflowMenuItem>
              </OverflowMenu>}
            </span> : null}
          </div>;
        })}
      </div>
      {customError ? <p role="alert" className="mt-4 text-ui text-red">{customError}</p> : null}
      {customStatus ? <p role="status" className="mt-4 text-ui text-ink-2">{customStatus}</p> : null}
      <div className="mt-12"><SavedWorkflowTemplates refreshToken={refreshToken} onInstantiate={instantiate} /></div>
    </> : <>
      <Button size="xs" variant="quiet" onClick={() => setView({ kind: "index" })}><ArrowLeftIcon width={14} height={14} />All workflows</Button>
      <div className="mt-6 mb-8 max-w-2xl">
        <h1 className="font-head text-title font-semibold tracking-tight text-ink">{selected.title}</h1>
        <p className="mt-2 text-body text-ink-2">{selected.summary}</p>
      </div>
      {loadedTemplate ? <p role="status" className="mb-6 text-ui text-ink-2">Template '{loadedTemplate}' loaded.</p> : null}
      <form onSubmit={(e) => { e.preventDefault(); if (!issues.length) onRun(selected.buildRequest(values)); }}>
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.35fr)_minmax(280px,1fr)]">
          <div className="min-w-0">
            <div className="rounded-card border border-line-soft bg-surface p-6">
              <div className="mb-6 flex items-center justify-between gap-4">
                <h2 className="text-ui font-semibold text-ink">Set the context</h2>
                <span className="text-meta tabular-nums text-ink-3">{currentSeasonLabel()} season</span>
              </div>
              <div className="grid gap-4">
                {selected.fields.map(field => <label key={field.id} className="workflow-field">
                  <span>{field.label}{!field.required && <span className="ml-1 text-ink-3">(optional)</span>}</span>
                  {field.kind === "team" || field.kind === "select" ? <select required={field.required} aria-invalid={issues.some(issue => issue.field.id === field.id && issue.kind === "same-team") || undefined} aria-describedby={issues.some(issue => issue.field.id === field.id && issue.kind === "same-team") ? `workflow-error-${field.id}` : undefined} className="ds-field" value={values[field.id] || ""} onChange={(e) => setValues(current => ({ ...current, [field.id]: e.target.value }))}>
                    <option value="">{field.kind === "team" ? "Choose team" : field.placeholder}</option>
                    {field.kind === "team" ? Object.entries(TEAM_ABBR_BY_FULL_NAME).map(([name, abbr]) => <option key={abbr} value={abbr}>{name} ({abbr})</option>) : field.options?.map(option => <option key={option}>{option}</option>)}
                  </select> : <TextField required={field.required} placeholder={field.placeholder} value={values[field.id] || ""} onChange={(e) => setValues(current => ({ ...current, [field.id]: e.target.value }))} />}
                </label>)}
                {selected.fields.length === 0 ? <p className="text-meta text-ink-3">This workflow needs no inputs — it runs the same analysis every time.</p> : null}
              </div>
              {issues.filter(issue => issue.kind === "same-team").map(issue => <p key={issue.field.id} id={`workflow-error-${issue.field.id}`} role="alert" className="mt-3 text-meta text-red">{issue.message}</p>)}
              <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                <span className="text-meta text-ink-3">{missing.length ? `${missing.length} required ${missing.length === 1 ? "field" : "fields"} left` : issues.length ? "Choose different teams" : "Ready to start"}</span>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" disabled={issues.length > 0} onClick={() => { setSaveOpen(value => !value); setSaveError(""); setSaveStatus(""); }}>Save as template</Button>
                  <Button type="submit" variant="accent" size="sm" disabled={issues.length > 0}>Start analysis<ArrowRightIcon width={14} height={14} /></Button>
                </div>
              </div>
            </div>
            <details className="mt-4 rounded-card border border-line-soft bg-surface">
              <summary className="flex min-h-11 list-none items-center justify-between px-4 text-ui text-ink-2">Preview request<CaretDownIcon width={14} height={14} /></summary>
              <pre className="workflow-request-preview whitespace-pre-wrap border-t border-line p-6 font-sans text-meta leading-[1.8] text-ink-2">{selected.buildRequest(values)}</pre>
            </details>
          </div>
          <aside className="min-w-0 pt-1">
            <h2 className="text-ui font-semibold text-ink">What you’ll get</h2>
            <ol className="mt-4 grid gap-3">
              {selected.deliverable.map(section => <li key={section} className="text-ui text-ink-2">{section}</li>)}
            </ol>
            <p className="mt-6 flex items-center gap-2 text-meta text-ink-2"><CheckIcon width={14} height={14} />Warehouse sources and citations</p>
          </aside>
        </div>
      </form>
      {saveOpen ? <div className="mt-6 max-w-xl rounded-card border border-line-soft bg-surface p-6">
        <form className="grid gap-4" onSubmit={saveTemplate}>
          <div className="grid gap-2">
            <label className="text-meta font-semibold text-ink" htmlFor="workflow-template-name">Template name</label>
            <TextField id="workflow-template-name" value={saveName} maxLength={160} onChange={event => setSaveName(event.target.value)} placeholder="BOS opponent scouting packet" autoFocus />
          </div>
          {saveError ? <p role="alert" className="text-ui text-red">{saveError}</p> : null}
          <div className="flex flex-wrap gap-2"><Button type="submit" size="sm" loading={saveBusy}>Save template</Button><Button size="sm" variant="quiet" onClick={() => { setSaveOpen(false); setSaveError(""); }}>Cancel</Button></div>
        </form>
      </div> : null}
      {saveStatus ? <p role="status" className="mt-4 text-ui text-ink-2">{saveStatus}</p> : null}
    </>}
  </div>;
}
