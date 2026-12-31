"use client";

import { useEffect, useState, type FormEvent } from "react";
import { Button } from "./ds/Button";
import { OverflowMenu, OverflowMenuItem, OverflowMenuSeparator } from "./ds/OverflowMenu";
import { TextField } from "./ds/TextField";
import { deleteWorkflowTemplate, listWorkflowTemplates, loadWorkflowTemplate, renameWorkflowTemplate, type WorkflowTemplateRecord } from "../lib/workflow-templates";
import { desktopApp } from "../lib/desktop";
import { fetchOwnedObject, pinShare, readTokenFor, shareLink } from "../lib/objects-client";
import { copyToClipboard } from "./dime/MintedLink";
import { workflows, type Workflow, type WorkflowValues } from "../lib/workflows";
import { customObjectId, loadCustomWorkflow, workflowFromCustom } from "../lib/custom-workflows";

const loadError = "Could not load saved templates. Check your connection and try again.";

type State =
  | { phase: "loading" }
  | { phase: "error" }
  | { phase: "ready"; templates: WorkflowTemplateRecord[] };

export function SavedWorkflowTemplates({ refreshToken, onInstantiate }: {
  refreshToken: number;
  onInstantiate: (workflow: Workflow, values: WorkflowValues, templateTitle: string) => void;
}) {
  const [state, setState] = useState<State>({ phase: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [busyId, setBusyId] = useState("");
  const [actionError, setActionError] = useState("");
  const [status, setStatus] = useState("");
  const [renaming, setRenaming] = useState<WorkflowTemplateRecord | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [confirming, setConfirming] = useState<string>("");
  const [shares, setShares] = useState<Record<string, string>>({});
  const [copiedShare, setCopiedShare] = useState("");

  useEffect(() => {
    let active = true;
    setState(current => current.phase === "ready" ? current : { phase: "loading" });
    listWorkflowTemplates().then(result => {
      if (!active) return;
      if (result.error) setState({ phase: "error" });
      else setState({ phase: "ready", templates: result.templates });
    });
    return () => { active = false; };
  }, [refreshToken, attempt]);

  async function instantiate(template: WorkflowTemplateRecord) {
    if (busyId) return;
    setBusyId(template.object_id);
    setActionError("");
    setStatus("");
    const loaded = await loadWorkflowTemplate(template.object_id);
    if (!loaded?.payload) {
      setBusyId("");
      setActionError(`Could not load '${template.title}'. It may belong to another browser, or the saved data is unavailable.`);
      return;
    }
    let workflow = workflows.find(item => item.id === loaded.payload?.workflow_id) ?? null;
    if (!workflow && loaded.payload?.workflow_id) {
      const objectId = customObjectId(loaded.payload.workflow_id);
      if (objectId) {
        const record = await loadCustomWorkflow(objectId);
        workflow = record ? workflowFromCustom(record) : null;
      }
    }
    if (!workflow) {
      setBusyId("");
      setActionError(`'${template.title}' uses a workflow that is no longer available.`);
      return;
    }
    const allowed = new Set(workflow.fields.map(field => field.id));
    const values = Object.fromEntries(Object.entries(loaded.payload.values).filter(([key]) => allowed.has(key)));
    setBusyId("");
    onInstantiate(workflow, values, template.title);
  }

  async function saveRename(event: FormEvent) {
    event.preventDefault();
    if (!renaming || busyId) return;
    const title = renameValue.trim();
    if (!title) {
      setActionError("Template name is required.");
      return;
    }
    setBusyId(renaming.object_id);
    setActionError("");
    const ok = await renameWorkflowTemplate(renaming.object_id, title);
    if (!ok) {
      setBusyId("");
      setActionError(`Could not rename '${renaming.title}'. Check your connection and try again.`);
      return;
    }
    setState(current => current.phase === "ready" ? { phase: "ready", templates: current.templates.map(item => item.object_id === renaming.object_id ? { ...item, title } : item) } : current);
    setBusyId("");
    setRenaming(null);
    setConfirming("");
    setStatus(`Template renamed to '${title}'.`);
  }

  async function share(template: WorkflowTemplateRecord) {
    if (busyId) return;
    setBusyId(template.object_id);
    setActionError("");
    setStatus("");
    const pinned = await pinShare(template.object_id);
    let token = readTokenFor(template.object_id);
    if (pinned && !token) token = (await fetchOwnedObject(template.object_id))?.read_token ?? null;
    if (!pinned || !token) {
      setBusyId("");
      setActionError(`Could not create a share link for '${template.title}'. Check your connection and try again.`);
      return;
    }
    setShares(current => ({ ...current, [template.object_id]: shareLink(token) }));
    setBusyId("");
    setCopiedShare("");
    setStatus(`Share link created for '${template.title}'.`);
  }

  async function remove(template: WorkflowTemplateRecord) {
    if (busyId) return;
    setBusyId(template.object_id);
    setActionError("");
    setStatus("");
    const ok = await deleteWorkflowTemplate(template.object_id);
    if (!ok) {
      setBusyId("");
      setActionError(`Could not delete '${template.title}'. Check your connection and try again.`);
      return;
    }
    setState(current => current.phase === "ready" ? { phase: "ready", templates: current.templates.filter(item => item.object_id !== template.object_id) } : current);
    setBusyId("");
    setConfirming("");
    setStatus(`'${template.title}' deleted.`);
  }

  return <section aria-labelledby="saved-workflow-templates" className="mb-8">
    <div className="mb-3 flex flex-wrap items-baseline justify-between gap-3">
      <h2 id="saved-workflow-templates" className="text-meta font-medium text-ink-3">Saved templates</h2>
      {state.phase === "ready" && state.templates.length > 0 ? <span className="text-meta text-ink-3">{state.templates.length} {state.templates.length === 1 ? "template" : "templates"}</span> : null}
    </div>
    {state.phase === "loading" ? <p role="status" className="text-ui text-ink-2">Loading saved templates…</p> : null}
    {state.phase === "error" ? <div role="alert" className="flex flex-wrap items-center gap-3"><p className="text-ui text-red">{loadError}</p><Button size="sm" onClick={() => setAttempt(value => value + 1)}>Retry</Button></div> : null}
    {state.phase === "ready" && state.templates.length === 0 ? <div className="py-2"><p className="text-ui font-bold text-ink-2">No saved templates yet</p><p className="mt-1 max-w-md text-meta leading-relaxed text-ink-3">Complete a workflow below and choose Save as template. The saved configuration lands here.</p></div> : null}
    {state.phase === "ready" && state.templates.length > 0 ? <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-3 [&>*]:min-w-0">
      {state.templates.map(template => {
        const busy = busyId === template.object_id;
        const isRenaming = renaming?.object_id === template.object_id;
        const isConfirming = confirming === template.object_id;
        return <li key={template.object_id} className="rounded-card border border-line-soft bg-surface p-4">
          <h3 className="break-words text-meta font-medium text-ink">{template.title}</h3>
          {isRenaming ? <form className="mt-4 grid gap-3" onSubmit={saveRename}>
            <label className="grid gap-2 text-meta font-bold text-ink" htmlFor={`rename-template-${template.object_id}`}>Template name</label>
            <TextField id={`rename-template-${template.object_id}`} value={renameValue} maxLength={160} onChange={event => setRenameValue(event.target.value)} autoFocus />
            <div className="flex flex-wrap gap-2"><Button type="submit" size="sm" loading={busy}>Save name</Button><Button size="sm" variant="quiet" onClick={() => { setRenaming(null); setActionError(""); }}>Cancel</Button></div>
          </form> : isConfirming ? <div className="mt-4"><p className="break-words text-ui text-ink-2">Delete '{template.title}'?</p><div className="mt-3 flex flex-wrap gap-2"><Button size="sm" variant="destructive" loading={busy} onClick={() => void remove(template)}>Delete template</Button><Button size="sm" variant="quiet" onClick={() => setConfirming("")}>Cancel</Button></div></div> : <div className="mt-4 flex flex-wrap items-center gap-2"><Button size="sm" variant="quiet" loading={busy} onClick={() => void instantiate(template)}>Use template</Button><OverflowMenu label={`Actions for ${template.title}`}>{!desktopApp && <OverflowMenuItem disabled={busy} onSelect={() => void share(template)}>Share</OverflowMenuItem>}<OverflowMenuItem onSelect={() => { setRenaming(template); setRenameValue(template.title); setConfirming(""); setActionError(""); setStatus(""); }}>Rename</OverflowMenuItem><OverflowMenuSeparator /><OverflowMenuItem destructive onSelect={() => { setConfirming(template.object_id); setRenaming(null); setActionError(""); setStatus(""); }}>Delete template</OverflowMenuItem></OverflowMenu></div>}
          {shares[template.object_id] ? <div className="mt-4 flex max-w-full items-center gap-2">
            <input readOnly aria-label={`Share link for ${template.title}`} className="min-w-0 flex-1 rounded-control border border-line bg-field px-2 py-1 text-meta text-ink-2" value={shares[template.object_id]} onFocus={event => event.target.select()} />
            <button className="shrink-0 text-meta text-ink-2 underline decoration-line underline-offset-2 hover:text-ink" onClick={() => copyToClipboard(shares[template.object_id], () => setCopiedShare(template.object_id))}>{copiedShare === template.object_id ? "Copied" : "Copy"}</button>
          </div> : null}
        </li>;
      })}
    </ul> : null}
    {actionError ? <p role="alert" className="mt-3 text-ui text-red">{actionError}</p> : null}
    {status ? <p role="status" className="mt-3 text-ui text-ink-2">{status}</p> : null}
  </section>;
}
