"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, BarChart3, Check, ChevronDown, Users } from "lucide-react";
import { BasketballIcon } from "@/components/ds/BasketballIcon";
import { TEAM_ABBR_BY_FULL_NAME } from "../lib/teams";
import { currentSeasonLabel, workflows, validateWorkflow, type Workflow, type WorkflowValues } from "../lib/workflows";
import { mintWorkflowTemplate } from "../lib/workflow-templates";
import { SavedWorkflowTemplates } from "./WorkflowTemplates";
import { Button } from "./ds/Button";
import { SegmentedControl } from "./ds/SegmentedControl";
import { TextField } from "./ds/TextField";

const categories = ["All tasks", "Game prep", "Roster", "Player evaluation"] as const;
const categoryIcons = { "Game prep": BasketballIcon, Roster: Users, "Player evaluation": BarChart3 };
const countLabel = (count: number, label: string) => `${count} ${label}${count === 1 ? "" : "s"}`;

function cleanValues(values: WorkflowValues): WorkflowValues {
  return Object.fromEntries(Object.entries(values).map(([key, value]) => [key, value.trim()]).filter(([, value]) => value));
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
      <div className="mb-8 flex items-start justify-between gap-6">
        <div>
          <h1 className="font-head text-[19px] font-semibold tracking-[-0.015em] text-ink">Guided analysis for roster decisions.</h1>
          <p className="mt-3 max-w-md text-ui leading-relaxed text-ink-2">Choose a task, enter the teams or players, and Dime builds a cited analysis from the warehouse.</p>
        </div>
        <span className="mt-9 hidden text-meta text-ink-3 sm:block">{countLabel(workflows.length, "workflow")}</span>
      </div>
      <SavedWorkflowTemplates refreshToken={refreshToken} onInstantiate={instantiate} />
      <div className="mb-8 overflow-x-auto pb-1"><SegmentedControl options={categories} value={category} onChange={setCategory} /></div>
      {categories.slice(1).filter((c) => category === "All tasks" || category === c).map((c) => <section key={c} className="mb-8"><h2 className="mb-3 text-[10px] font-semibold uppercase tracking-[0.07em] text-ink-3">{c}</h2><div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{workflows.filter((w) => w.category === c).map((w) => { const Icon = categoryIcons[w.category]; return <button key={w.id} className="workflow-card group" onClick={() => chooseWorkflow(w)}>
        <div className="mb-4 flex w-full items-center justify-between"><Icon width={17} height={17} className="text-ink-3" /><ArrowRight width={15} height={15} className="text-ink-3 group-hover:text-ink" /></div>
        <h3 className="text-[13px] font-semibold text-ink">{w.title}</h3><p className="mt-1.5 mb-5 text-[11.5px] leading-[16.5px] text-ink-2">{w.summary}</p><span className="mt-auto text-[11px] text-ink-3">{countLabel(w.deliverable.length, "section")} <span className="mx-1.5">·</span> {countLabel(w.fields.filter((f) => f.required).length, "required field")} <span className="mx-1.5">·</span> cited analysis</span>
      </button>; })}</div></section>)}
      <div className="mt-10 pt-5 text-meta text-ink-3">Workflows use warehouse sources and label missing data.</div>
    </> : <>
      <Button size="xs" variant="quiet" onClick={() => setSelected(null)}><ArrowLeft width={13} height={13} />All workflows</Button>
      <div className="mt-7 mb-8"><h1 className="font-head text-[19px] font-semibold tracking-[-0.015em] text-ink">{selected.title}</h1><p className="mt-2 text-ui text-ink-2">{selected.summary}</p></div>
      {loadedTemplate ? <p role="status" className="mb-5 text-ui text-ink-2">Template '{loadedTemplate}' loaded. Edits here do not change the saved template.</p> : null}
      <form onSubmit={(e) => { e.preventDefault(); if (!issues.length) onRun(selected.buildRequest(values)); }}>
        <div className="grid gap-8 lg:grid-cols-[1.35fr_1fr]">
          <div><div className="rounded-xl bg-surface p-6"><div className="mb-6 flex items-center justify-between"><h2 className="text-ui font-bold">Set the context</h2><span className="text-meta text-ink-3">{currentSeasonLabel()} season</span></div><div className="grid gap-5">{selected.fields.map((f) => <label key={f.id} className="workflow-field"><span>{f.label}{!f.required && <span className="ml-1 text-ink-3">(optional)</span>}</span>{f.kind === "team" || f.kind === "select" ? <select required={f.required} aria-invalid={issues.some(issue => issue.field.id === f.id && issue.kind === "same-team") || undefined} aria-describedby={issues.some(issue => issue.field.id === f.id && issue.kind === "same-team") ? `workflow-error-${f.id}` : undefined} className="ds-field" value={values[f.id] || ""} onChange={(e) => setValues(current => ({ ...current, [f.id]: e.target.value }))}><option value="">{f.placeholder}</option>{f.kind === "team" ? Object.entries(TEAM_ABBR_BY_FULL_NAME).map(([name, abbr]) => <option key={abbr} value={abbr}>{name} ({abbr})</option>) : f.options?.map((o) => <option key={o}>{o}</option>)}</select> : <input className="ds-field" required={f.required} placeholder={f.placeholder} value={values[f.id] || ""} onChange={(e) => setValues(current => ({ ...current, [f.id]: e.target.value }))} />}</label>)}</div>{issues.filter(issue => issue.kind === "same-team").map(issue => <p key={issue.field.id} id={`workflow-error-${issue.field.id}`} role="alert" className="mt-3 text-meta text-red">{issue.message}</p>)}</div>
            <details className="mt-4 rounded-xl bg-surface"><summary className="flex list-none items-center justify-between px-5 py-4 text-meta text-ink-2">Preview request<ChevronDown width={13} height={13} /></summary><pre className="workflow-request-preview whitespace-pre-wrap p-5 font-sans text-meta leading-[1.8] text-ink-2">{selected.buildRequest(values)}</pre></details>
          </div>
          <div className="pt-1"><h2 className="mb-4 text-ui font-bold">What you’ll get</h2><ol className="grid gap-4">{selected.deliverable.map((section, i) => <li key={section} className="flex items-center gap-3 text-meta text-ink-2"><span className="shrink-0 font-bold tabular-nums text-ink">{i + 1}.</span>{section}</li>)}</ol><div className="mt-6 pt-5"><p className="flex items-center gap-2 text-meta text-ink-2"><Check width={13} height={13} />Warehouse sources and citations</p><p className="mt-2 text-meta leading-relaxed text-ink-3">Dime labels missing data. You can continue the analysis in chat.</p></div></div>
        </div>
        <div className="mt-8 flex flex-wrap items-center justify-between gap-4 pt-6"><span className="text-meta text-ink-3">{missing.length ? `${missing.length} required ${missing.length === 1 ? "field" : "fields"} left` : issues.length ? "Choose different teams" : "Ready to start"}</span><div className="flex flex-wrap gap-2"><Button variant="secondary" size="md" disabled={issues.length > 0} onClick={() => { setSaveOpen(value => !value); setSaveError(""); setSaveStatus(""); }}>Save as template</Button><Button type="submit" variant="primary" size="md" disabled={issues.length > 0}>Start analysis<ArrowRight width={14} height={14} /></Button></div></div>
      </form>
      {saveOpen ? <div className="mt-5 max-w-xl rounded-xl bg-surface p-5"><form className="grid gap-4" onSubmit={saveTemplate}>
        <div className="grid gap-2"><label className="text-meta font-bold text-ink" htmlFor="workflow-template-name">Template name</label><TextField id="workflow-template-name" value={saveName} maxLength={160} onChange={event => setSaveName(event.target.value)} placeholder="BOS opponent scouting packet" autoFocus /></div>
        <p className="text-ui leading-relaxed text-ink-2">Saving keeps the current fields as a reusable copy. Editing this run later does not change the saved template.</p>
        {saveError ? <p role="alert" className="text-ui text-red">{saveError}</p> : null}
        <div className="flex flex-wrap gap-2"><Button type="submit" size="sm" loading={saveBusy}>Save template</Button><Button size="sm" variant="quiet" onClick={() => { setSaveOpen(false); setSaveError(""); }}>Cancel</Button></div>
      </form></div> : null}
      {saveStatus ? <p role="status" className="mt-4 text-ui text-ink-2">{saveStatus}</p> : null}
    </>}
  </div>;
}
