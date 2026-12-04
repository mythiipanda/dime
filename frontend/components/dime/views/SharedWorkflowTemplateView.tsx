import type { SharedWorkflowTemplateObject } from "@/lib/shared";
import { workflows } from "@/lib/workflows";
import { SharedFrame } from "./SharedScenarioView";

function sharedDate(value: string): string {
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? value : parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function SharedWorkflowTemplateView({ object, token }: { object: SharedWorkflowTemplateObject; token: string }) {
  const workflow = workflows.find(item => item.id === object.payload.workflow_id);
  const rows = workflow ? workflow.fields.map(field => ({ label: field.label, value: object.payload.values[field.id] ?? "" })).filter(row => row.value.trim()) : Object.entries(object.payload.values).map(([label, value]) => ({ label, value }));
  return (
    <SharedFrame label="shared workflow template" fork={{ readToken: token, kind: "workflow_template", payload: object.payload as unknown as Record<string, unknown> }}>
      <div className="mt-6">
        <h1 className="font-head text-[19px] font-semibold tracking-[-0.015em] text-ink">{object.title}</h1>
        <p className="mt-1 text-ui text-ink-3">{workflow?.title ?? object.payload.workflow_id} · shared {sharedDate(object.updated_at)}</p>
      </div>
      <section className="mt-6 rounded-[var(--radius-panel)] bg-surface p-5 shadow-hairline">
        {workflow ? <p className="text-ui leading-relaxed text-ink-2">{workflow.summary}</p> : <p className="text-ui leading-relaxed text-ink-2">This template uses a workflow that is not available in this version of Dime. The saved configuration is preserved.</p>}
        <dl className="mt-5 grid gap-3">
          {rows.length === 0 ? <p className="text-ui text-ink-3">This template does not have any saved values.</p> : rows.map(row => (
            <div key={row.label} className="grid gap-1 border-t border-line pt-3 first:border-t-0 first:pt-0">
              <dt className="text-meta font-bold text-ink-3">{row.label}</dt>
              <dd className="text-ui text-ink">{row.value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </SharedFrame>
  );
}
