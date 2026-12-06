"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronDown } from "lucide-react";
import { TEAM_ABBR_BY_FULL_NAME } from "../lib/teams";
import { currentSeasonLabel, workflows, validateWorkflow, type Workflow, type WorkflowValues } from "../lib/workflows";
import { mintWorkflowTemplate } from "../lib/workflow-templates";
import { SavedWorkflowTemplates } from "./WorkflowTemplates";
import { Button } from "./ds/Button";
import { SegmentedControl } from "./ds/SegmentedControl";
import { TextField } from "./ds/TextField";

const categories = ["All tasks", "Game prep", "Roster", "Player evaluation"] as const;
const countLabel = (count: number, label: string) => `${count} ${label}${count === 1 ? "" : "s"}`;
const maxSections = Math.max(...workflows.map(workflow => workflow.deliverable.length));

function cleanValues(values: WorkflowValues): WorkflowValues {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value));
}

function WorkflowCard({ workflow, onChoose }: { workflow: Workflow; onChoose: (workflow: Workflow) => void }) {
  const requiredFields = workflow.fields.filter(field => field.required).length;
  const sectionWidth = `${Math.round((workflow.deliverable.length / maxSections) * 100)}%`;
  return <button className="workflow-card group w-full text-left transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" style={{ borderRadius: "var(--radius-card)", padding: "var(--space-panel)" }} onClick={() => onChoose(workflow)}>
    <span className="flex items-center justify-between gap-4">
      <span className="text-meta text-ink-3">{workflow.category}</span>
      <ArrowRight aria-hidden="true" width={15} height={15} className="shrink-0 text-ink-3 opacity-0 transition-opacity group-hover:text-ink group-hover:opacity-100 group-focus-visible:text-ink group-focus-visible:opacity-100" />
    </span>
    <h3 className="mt-4 font-head text-body font-semibold tracking-tight text-ink">{workflow.title}</h3>
    <p className="mt-2 max-w-[32ch] text-meta leading-5 text-ink-2">{workflow.summary}</p>
    <span className="sr-only">{countLabel(workflow.deliverable.length, "section")} · {countLabel(requiredFields, "required field")} · {requiredFields}/{workflow.fields.length} inputs</span>
    <span aria-hidden="true" className="mt-auto block pt-6">
      <span className="flex items-baseline justify-between gap-3 text-meta text-ink-3"><span>Sections</span><span className="font-semibold tabular-nums text-ink">{workflow.deliverable.length}</span></span>
      <span className="mt-2 block h-1 bg-field"><span className="ml-auto block h-full bg-ink-2" style={{ width: sectionWidth }} /></span>
      <span className="mt-3 flex items-center justify-between gap-3 text-meta text-ink-3"><span>{countLabel(requiredFields, "required field")}</span><span className="tabular-nums">{requiredFields}/{workflow.fields.length} inputs</span></span>
    </span>
  </button>;
}

export default function WorkflowsPanel({ onRun }: { onRun: (request: string) => void }) {
  const [selected, setSelected] = useState<Workflow | null>(null);
  const [values, setValues] = useState<WorkflowValues>({});
  const [category, setCategory] = useState<typeof categories[number]>("All tasks");
  const [refreshToken, setRefreshToken] = useState(0);
  const [loadedTemplate, setLoadedTemplate] = useState("");
  const [saveOpen, setSaveOpen] = useState(false);
  const [saveName, setSaveName] = useState("");
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saveStatus, setSaveStatus] = useState("");
  const issues = selected ? validateWorkflow(selected, values) : [];
  const missing = issues.filter(issue => issue.kind === "required");
  const visibleWorkflows = workflows.filter(workflow => category === "All tasks" || workflow.category === category);

  function chooseWorkflow(workflow: Workflow) {
    setSelected(workflow);
    setValues({});
    setLoadedTemplate("");
    setSaveOpen(false);
    setSaveName(workflow.title);
    setSaveError("");
    setSaveStatus("");
  }

  function instantiate(workflow: Workflow, nextValues: WorkflowValues, templateTitle: string) {
    setSelected(workflow);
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

  return <div className="workflow-page">
    {!selected ? <>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <h1 className="font-head text-title font-semibold tracking-tight text-ink">Choose the analysis you need</h1>
        <span className="hidden pb-1 text-meta tabular-nums text-ink-3 sm:block">{category === "All tasks" ? countLabel(workflows.length, "workflow") : `${visibleWorkflows.length} of ${countLabel(workflows.length, "workflow")}`}</span>
      </div>
      <div className="mb-5 overflow-x-auto pb-1"><SegmentedControl options={categories} value={category} onChange={setCategory} /></div>
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
        {visibleWorkflows.map(workflow => <WorkflowCard key={workflow.id} workflow={workflow} onChoose={chooseWorkflow} />)}
      </div>
      <div className="mt-10"><SavedWorkflowTemplates refreshToken={refreshToken} onInstantiate={instantiate} /></div>
    </> : <>
      <Button size="xs" variant="quiet" onClick={() => setSelected(null)}><ArrowLeft width={13} height={13} />All workflows</Button>
      <div className="mt-7 mb-8 max-w-2xl">
        <h1 className="font-head text-title font-semibold tracking-tight text-ink">{selected.title}</h1>
        <p className="mt-2 text-body text-ink-2">{selected.summary}</p>
      </div>
      {loadedTemplate ? <p role="status" className="mb-5 text-ui text-ink-2">Template '{loadedTemplate}' loaded.</p> : null}
      <form onSubmit={(e) => { e.preventDefault(); if (!issues.length) onRun(selected.buildRequest(values)); }}>
        <div className="grid gap-8 lg:grid-cols-[minmax(0,1.35fr)_minmax(280px,1fr)]">
          <div className="min-w-0">
            <div className="rounded-2xl border border-line-soft bg-surface p-5">
              <div className="mb-5 flex items-center justify-between gap-4">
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
              </div>
              {issues.filter(issue => issue.kind === "same-team").map(issue => <p key={issue.field.id} id={`workflow-error-${issue.field.id}`} role="alert" className="mt-3 text-meta text-red">{issue.message}</p>)}
              <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
                <span className="text-meta text-ink-3">{missing.length ? `${missing.length} required ${missing.length === 1 ? "field" : "fields"} left` : issues.length ? "Choose different teams" : "Ready to start"}</span>
                <div className="flex flex-wrap gap-2">
                  <Button variant="secondary" size="sm" disabled={issues.length > 0} onClick={() => { setSaveOpen(value => !value); setSaveError(""); setSaveStatus(""); }}>Save as template</Button>
                  <Button type="submit" variant="accent" size="sm" disabled={issues.length > 0}>Start analysis<ArrowRight width={14} height={14} /></Button>
                </div>
              </div>
            </div>
            <details className="mt-4 rounded-2xl border border-line-soft bg-surface">
              <summary className="flex min-h-11 list-none items-center justify-between px-5 text-ui text-ink-2">Preview request<ChevronDown width={13} height={13} /></summary>
              <pre className="workflow-request-preview whitespace-pre-wrap border-t border-line p-5 font-sans text-meta leading-[1.8] text-ink-2">{selected.buildRequest(values)}</pre>
            </details>
          </div>
          <aside className="min-w-0 pt-1">
            <h2 className="text-ui font-semibold text-ink">What you’ll get</h2>
            <ol className="mt-4 grid gap-3">
              {selected.deliverable.map(section => <li key={section} className="text-ui text-ink-2">{section}</li>)}
            </ol>
            <p className="mt-6 flex items-center gap-2 text-meta text-ink-2"><Check width={13} height={13} />Warehouse sources and citations</p>
          </aside>
        </div>
      </form>
      {saveOpen ? <div className="mt-5 max-w-xl rounded-2xl border border-line-soft bg-surface p-5">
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
