import { fetchOwnedObject, listObjectsDetailed, mintObject, updateObject, type ObjectMetadata } from "./objects-client";
import { buildWorkflowRequest, type Workflow, type WorkflowField } from "./workflows";

const CUSTOM_WORKFLOW_KIND = "custom_workflow";
const CUSTOM_ID_PREFIX = "custom:";

export interface CustomWorkflowPayload {
  summary: string;
  category: string;
  deliverable: string[];
  fields: WorkflowField[];
}

export interface CustomWorkflowRecord extends ObjectMetadata {
  payload?: CustomWorkflowPayload;
}

export function customWorkflowId(objectId: string): string {
  return `${CUSTOM_ID_PREFIX}${objectId}`;
}

export function customObjectId(workflowId: string): string | null {
  return workflowId.startsWith(CUSTOM_ID_PREFIX) ? workflowId.slice(CUSTOM_ID_PREFIX.length) : null;
}

const FIELD_KINDS = new Set(["team", "player", "text", "select"]);

function validField(raw: unknown): WorkflowField | null {
  if (!raw || typeof raw !== "object") return null;
  const shape = raw as Record<string, unknown>;
  if (typeof shape.id !== "string" || !/^[a-z][a-z0-9_]{0,40}$/.test(shape.id)) return null;
  if (typeof shape.label !== "string" || !shape.label.trim()) return null;
  if (typeof shape.kind !== "string" || !FIELD_KINDS.has(shape.kind)) return null;
  if (typeof shape.placeholder !== "string") return null;
  const field: WorkflowField = {
    id: shape.id,
    label: shape.label.trim(),
    kind: shape.kind as WorkflowField["kind"],
    placeholder: shape.placeholder,
    required: shape.required === true,
  };
  if (field.kind === "select") {
    if (!Array.isArray(shape.options) || shape.options.length === 0 || !shape.options.every(option => typeof option === "string" && option.trim())) return null;
    field.options = shape.options.map(option => (option as string).trim());
  }
  return field;
}

export function validCustomWorkflowPayload(payload: unknown): CustomWorkflowPayload | null {
  if (!payload || typeof payload !== "object") return null;
  const shape = payload as Record<string, unknown>;
  if (typeof shape.summary !== "string") return null;
  if (typeof shape.category !== "string" || !shape.category.trim()) return null;
  if (!Array.isArray(shape.deliverable) || shape.deliverable.length === 0 || shape.deliverable.length > 12) return null;
  if (!shape.deliverable.every(section => typeof section === "string" && section.trim())) return null;
  if (!Array.isArray(shape.fields) || shape.fields.length > 10) return null;
  const fields = shape.fields.map(validField);
  if (fields.some(field => field === null)) return null;
  const ids = new Set((fields as WorkflowField[]).map(field => field.id));
  if (ids.size !== fields.length) return null;
  return {
    summary: shape.summary.trim(),
    category: shape.category.trim(),
    deliverable: shape.deliverable.map(section => (section as string).trim()),
    fields: fields as WorkflowField[],
  };
}

export function workflowFromCustom(record: CustomWorkflowRecord): Workflow | null {
  const payload = record.payload;
  if (!payload) return null;
  return {
    id: customWorkflowId(record.object_id),
    title: record.title,
    summary: payload.summary,
    category: payload.category as Workflow["category"],
    deliverable: payload.deliverable,
    fields: payload.fields,
    buildRequest: (values) => buildWorkflowRequest({ ...payload, title: record.title }, values),
  };
}

export async function listCustomWorkflows(): Promise<{ records: CustomWorkflowRecord[]; error: string | null }> {
  const result = await listObjectsDetailed(CUSTOM_WORKFLOW_KIND);
  return {
    records: result.objects.filter(item => !item.archived) as CustomWorkflowRecord[],
    error: result.error,
  };
}

export async function mintCustomWorkflow(title: string, payload: CustomWorkflowPayload): Promise<{ object_id: string } | null> {
  try {
    const minted = await mintObject(CUSTOM_WORKFLOW_KIND, title, payload);
    return { object_id: minted.object_id };
  } catch {
    return null;
  }
}

export async function updateCustomWorkflow(objectId: string, title: string, payload: CustomWorkflowPayload): Promise<boolean> {
  return updateObject(objectId, { title, payload });
}

export async function loadCustomWorkflow(objectId: string): Promise<CustomWorkflowRecord | null> {
  const owned = await fetchOwnedObject(objectId);
  if (!owned || owned.kind !== CUSTOM_WORKFLOW_KIND || owned.archived) return null;
  const payload = validCustomWorkflowPayload(owned.payload);
  if (!payload) return null;
  return { ...owned, payload, object_id: objectId };
}

export async function deleteCustomWorkflow(objectId: string): Promise<boolean> {
  return updateObject(objectId, { archived: true });
}
