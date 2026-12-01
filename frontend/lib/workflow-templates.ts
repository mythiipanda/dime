import { fetchOwnedObject, listObjectsDetailed, mintObject, updateObject, type ObjectMetadata } from "./objects-client";
import type { WorkflowValues } from "./workflows";

export const WORKFLOW_TEMPLATE_KIND = "workflow_template";

export interface WorkflowTemplatePayload {
  workflow_id: string;
  values: WorkflowValues;
}

export interface WorkflowTemplateRecord extends ObjectMetadata {
  payload?: WorkflowTemplatePayload;
}

export function validWorkflowTemplatePayload(payload: unknown): WorkflowTemplatePayload | null {
  if (!payload || typeof payload !== "object") return null;
  const shape = payload as Record<string, unknown>;
  if (typeof shape.workflow_id !== "string" || !shape.workflow_id.trim()) return null;
  if (!shape.values || typeof shape.values !== "object" || Array.isArray(shape.values)) return null;
  const values: WorkflowValues = {};
  for (const [key, value] of Object.entries(shape.values as Record<string, unknown>)) {
    if (typeof value !== "string") return null;
    if (value.trim()) values[key] = value;
  }
  return { workflow_id: shape.workflow_id, values };
}

export async function listWorkflowTemplates(): Promise<{ templates: WorkflowTemplateRecord[]; error: string | null }> {
  const result = await listObjectsDetailed(WORKFLOW_TEMPLATE_KIND);
  return {
    templates: result.objects.filter(item => !item.archived) as WorkflowTemplateRecord[],
    error: result.error,
  };
}

export async function mintWorkflowTemplate(title: string, payload: WorkflowTemplatePayload): Promise<{ object_id: string } | null> {
  try {
    const minted = await mintObject(WORKFLOW_TEMPLATE_KIND, title, payload);
    return { object_id: minted.object_id };
  } catch {
    return null;
  }
}

export async function loadWorkflowTemplate(objectId: string): Promise<WorkflowTemplateRecord | null> {
  const owned = await fetchOwnedObject(objectId);
  if (!owned || owned.kind !== WORKFLOW_TEMPLATE_KIND || owned.archived) return null;
  const payload = validWorkflowTemplatePayload(owned.payload);
  if (!payload) return null;
  return { ...owned, payload, object_id: objectId };
}

export async function renameWorkflowTemplate(objectId: string, title: string): Promise<boolean> {
  return updateObject(objectId, { title });
}

export async function deleteWorkflowTemplate(objectId: string): Promise<boolean> {
  return updateObject(objectId, { archived: true });
}
