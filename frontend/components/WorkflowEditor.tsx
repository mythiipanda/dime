"use client";

import { useState, type FormEvent } from "react";
import { ArrowLeftIcon, PlusIcon, XIcon } from "@phosphor-icons/react";
import { Button } from "./ds/Button";
import { TextField } from "./ds/TextField";
import type { CustomWorkflowPayload } from "../lib/custom-workflows";
import type { WorkflowField } from "../lib/workflows";

const fieldKinds: readonly { value: WorkflowField["kind"]; label: string }[] = [
  { value: "text", label: "Text" },
  { value: "team", label: "Team" },
  { value: "player", label: "Players" },
  { value: "select", label: "Choice list" },
];

const categorySuggestions = ["Game prep", "Roster", "Player evaluation", "Cap planning", "Draft"];

interface FieldDraft {
  id: string;
  label: string;
  kind: WorkflowField["kind"];
  placeholder: string;
  required: boolean;
  options: string;
}

function slugify(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 40);
}

function uniqueId(base: string, taken: Set<string>): string {
  const root = base || "field";
  if (!taken.has(root)) return root;
  for (let index = 2; index < 50; index += 1) {
    const candidate = `${root}_${index}`;
    if (!taken.has(candidate)) return candidate;
  }
  return `${root}_${Date.now() % 1000}`;
}

function blankDraft(taken: Set<string>): FieldDraft {
  return { id: uniqueId("input", taken), label: "", kind: "text", placeholder: "", required: true, options: "" };
}

export function payloadFromEditor(title: string, summary: string, category: string, deliverableText: string, drafts: FieldDraft[]): { payload: CustomWorkflowPayload | null; error: string } {
  if (!title.trim()) return { payload: null, error: "Name the workflow." };
  const deliverable = deliverableText.split("\n").map(line => line.trim()).filter(Boolean);
  if (!deliverable.length) return { payload: null, error: "List at least one deliverable section, one per line." };
  if (!category.trim()) return { payload: null, error: "Choose a category." };
  const ids = new Set<string>();
  const fields: WorkflowField[] = [];
  for (const draft of drafts) {
    if (!draft.label.trim()) return { payload: null, error: "Every input needs a label." };
    const id = slugify(draft.label) ? (draft.id || slugify(draft.label)) : "";
    if (!id) return { payload: null, error: `The input '${draft.label}' needs letters or numbers in its label.` };
    if (ids.has(id)) return { payload: null, error: `Two inputs share the id '${id}'. Rename one of them.` };
    ids.add(id);
    const field: WorkflowField = { id, label: draft.label.trim(), kind: draft.kind, placeholder: draft.placeholder.trim(), required: draft.required };
    if (draft.kind === "select") {
      const options = draft.options.split(",").map(option => option.trim()).filter(Boolean);
      if (options.length < 2) return { payload: null, error: `The choice list '${draft.label}' needs at least two comma-separated options.` };
      field.options = options;
    }
    fields.push(field);
  }
  return { payload: { summary: summary.trim(), category: category.trim(), deliverable, fields }, error: "" };
}

export function WorkflowEditor({ initialTitle, initialPayload, busy, error, onSave, onCancel }: {
  initialTitle?: string;
  initialPayload?: CustomWorkflowPayload;
  busy: boolean;
  error: string;
  onSave: (title: string, payload: CustomWorkflowPayload) => void;
  onCancel: () => void;
}) {
  const [title, setTitle] = useState(initialTitle ?? "");
  const [summary, setSummary] = useState(initialPayload?.summary ?? "");
  const [category, setCategory] = useState(initialPayload?.category ?? "");
  const [deliverableText, setDeliverableText] = useState((initialPayload?.deliverable ?? []).join("\n"));
  const [drafts, setDrafts] = useState<FieldDraft[]>(() => initialPayload?.fields.map(field => ({
    id: field.id,
    label: field.label,
    kind: field.kind,
    placeholder: field.placeholder,
    required: field.required,
    options: (field.options ?? []).join(", "),
  })) ?? []);
  const [localError, setLocalError] = useState("");

  function updateDraft(index: number, patch: Partial<FieldDraft>) {
    setDrafts(current => current.map((draft, position) => position === index ? { ...draft, ...patch } : draft));
  }

  function addDraft() {
    setDrafts(current => [...current, blankDraft(new Set(current.map(draft => draft.id)))]);
  }

  function removeDraft(index: number) {
    setDrafts(current => current.filter((_, position) => position !== index));
  }

  function relabelDraft(index: number, label: string) {
    setDrafts(current => {
      const others = new Set(current.map((draft, position) => position !== index ? draft.id : "").filter(Boolean));
      return current.map((draft, position) => {
        if (position !== index) return draft;
        const wasAuto = draft.id === slugify(draft.label) || draft.id === "input" || !draft.label;
        const nextId = wasAuto || !initialPayload ? uniqueId(slugify(label), others) : draft.id;
        return { ...draft, label, id: nextId || draft.id };
      });
    });
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    const result = payloadFromEditor(title, summary, category, deliverableText, drafts);
    if (!result.payload) {
      setLocalError(result.error);
      return;
    }
    setLocalError("");
    onSave(title.trim(), result.payload);
  }

  return <form onSubmit={submit}>
    <Button size="xs" variant="quiet" onClick={onCancel} type="button"><ArrowLeftIcon width={14} height={14} />All workflows</Button>
    <div className="mt-6 mb-8 max-w-2xl">
      <h1 className="font-head text-title font-semibold tracking-tight text-ink">{initialPayload ? "Edit workflow" : "New workflow"}</h1>
      <p className="mt-2 text-body text-ink-2">Define the analysis once. Every run asks for the inputs you choose and delivers the sections you list, with warehouse sources and citations.</p>
    </div>
    <div className="grid max-w-3xl gap-6">
      <div className="rounded-card border border-line-soft bg-surface p-6">
        <h2 className="mb-6 text-ui font-semibold text-ink">The analysis</h2>
        <div className="grid gap-4">
          <label className="workflow-field"><span>Name</span>
            <TextField required maxLength={120} placeholder="Weekly injury impact scan" value={title} onChange={event => setTitle(event.target.value)} />
          </label>
          <label className="workflow-field"><span>Summary <span className="ml-1 text-ink-3">(optional)</span></span>
            <TextField maxLength={200} placeholder="What this analysis answers and when to run it" value={summary} onChange={event => setSummary(event.target.value)} />
          </label>
          <label className="workflow-field"><span>Category</span>
            <TextField required maxLength={60} placeholder="Roster" list="workflow-category-suggestions" value={category} onChange={event => setCategory(event.target.value)} />
            <datalist id="workflow-category-suggestions">{categorySuggestions.map(suggestion => <option key={suggestion} value={suggestion} />)}</datalist>
          </label>
          <label className="workflow-field"><span>Deliverable sections, one per line</span>
            <textarea required rows={5} className="ds-field min-h-28 resize-y" placeholder={"Rotation impact of the injury\nReplacement options on the roster\nExternal targets\nRecommendation"} value={deliverableText} onChange={event => setDeliverableText(event.target.value)} />
          </label>
        </div>
      </div>
      <div className="rounded-card border border-line-soft bg-surface p-6">
        <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-ui font-semibold text-ink">Inputs</h2>
          <Button size="xs" variant="secondary" type="button" onClick={addDraft} disabled={drafts.length >= 10}><PlusIcon width={14} height={14} />Add input</Button>
        </div>
        {drafts.length === 0 ? <p className="text-meta text-ink-3">No inputs — the workflow runs the same analysis every time. Add inputs for anything that changes run to run, like the team or the player.</p> : null}
        <div className="grid gap-3">
          {drafts.map((draft, index) => <div key={index} className="border-t border-line-soft pt-3 first:border-t-0 first:pt-0">
            <div className="grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <label className="workflow-field"><span>Label</span>
                <TextField required maxLength={80} placeholder="Opponent" value={draft.label} onChange={event => relabelDraft(index, event.target.value)} />
              </label>
              <label className="workflow-field"><span>Kind</span>
                <select className="ds-field" value={draft.kind} onChange={event => updateDraft(index, { kind: event.target.value as WorkflowField["kind"] })}>
                  {fieldKinds.map(kind => <option key={kind.value} value={kind.value}>{kind.label}</option>)}
                </select>
              </label>
            </div>
            <div className="mt-3 grid gap-3 sm:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
              <label className="workflow-field"><span>Placeholder <span className="ml-1 text-ink-3">(optional)</span></span>
                <TextField maxLength={120} placeholder="New York Knicks" value={draft.placeholder} onChange={event => updateDraft(index, { placeholder: event.target.value })} />
              </label>
              <label className="mt-6 flex min-h-11 items-center gap-2 text-ui text-ink-2">
                <input type="checkbox" className="size-4 accent-[var(--accent)]" checked={draft.required} onChange={event => updateDraft(index, { required: event.target.checked })} />
                Required
              </label>
            </div>
            {draft.kind === "select" ? <label className="workflow-field mt-3"><span>Options, comma-separated</span>
              <TextField placeholder="50 minutes, 100 minutes, 200 minutes" value={draft.options} onChange={event => updateDraft(index, { options: event.target.value })} />
            </label> : null}
            <div className="mt-3 flex justify-end">
              <Button size="xs" variant="quiet" type="button" onClick={() => removeDraft(index)}><XIcon width={14} height={14} />Remove</Button>
            </div>
          </div>)}
        </div>
      </div>
      {localError || error ? <p role="alert" className="text-ui text-red">{localError || error}</p> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" variant="accent" size="sm" loading={busy}>{initialPayload ? "Save workflow" : "Create workflow"}</Button>
        <Button size="sm" variant="quiet" type="button" onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  </form>;
}
