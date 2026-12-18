import { test } from "node:test";
import assert from "node:assert/strict";
import { customWorkflowId, customObjectId, validCustomWorkflowPayload, workflowFromCustom } from "./custom-workflows";
import { buildWorkflowRequest } from "./workflows";
import { payloadFromEditor } from "../components/WorkflowEditor";

const validPayload = {
  summary: "Weekly scan of injury impact.",
  category: "Roster",
  deliverable: ["Rotation impact", "Replacement options", "Recommendation"],
  fields: [
    { id: "team", label: "Team", kind: "team", placeholder: "Boston Celtics", required: true },
    { id: "minutes", label: "Minimum minutes", kind: "select", placeholder: "Choose minutes", required: false, options: ["50 minutes", "100 minutes"] },
  ],
};

test("valid payload round-trips through validation", () => {
  const result = validCustomWorkflowPayload(validPayload);
  assert.ok(result);
  assert.equal(result.category, "Roster");
  assert.equal(result.deliverable.length, 3);
  assert.equal(result.fields.length, 2);
  assert.deepEqual(result.fields[1].options, ["50 minutes", "100 minutes"]);
});

test("rejects broken payloads", () => {
  assert.equal(validCustomWorkflowPayload(null), null);
  assert.equal(validCustomWorkflowPayload({}), null);
  assert.equal(validCustomWorkflowPayload({ ...validPayload, deliverable: [] }), null);
  assert.equal(validCustomWorkflowPayload({ ...validPayload, deliverable: ["ok", ""] }), null);
  assert.equal(validCustomWorkflowPayload({ ...validPayload, fields: [{ ...validPayload.fields[0], id: "Has Spaces" }] }), null);
  assert.equal(validCustomWorkflowPayload({ ...validPayload, fields: [{ ...validPayload.fields[0], kind: "mystery" }] }), null);
  assert.equal(validCustomWorkflowPayload({ ...validPayload, fields: [{ id: "a", label: "A", kind: "select", placeholder: "", required: true, options: [] }] }), null);
  const duplicate = { ...validPayload, fields: [validPayload.fields[0], validPayload.fields[0]] };
  assert.equal(validCustomWorkflowPayload(duplicate), null);
});

test("custom workflow ids round-trip and never collide with built-ins", () => {
  const objectId = "abc123";
  const workflowId = customWorkflowId(objectId);
  assert.equal(customObjectId(workflowId), objectId);
  assert.equal(customObjectId("opponent-scouting"), null);
});

test("workflowFromCustom builds a runnable workflow with a fully formed request", () => {
  const record = {
    object_id: "obj1",
    kind: "custom_workflow",
    title: "Injury impact scan",
    payload: validCustomWorkflowPayload(validPayload)!,
    schema_version: 1,
    created_at: "",
    updated_at: "",
    archived: false,
    read_token: "",
  };
  const workflow = workflowFromCustom(record);
  assert.ok(workflow);
  assert.equal(workflow.id, "custom:obj1");
  assert.equal(workflow.title, "Injury impact scan");
  const request = workflow.buildRequest({ team: "BOS", minutes: "100 minutes" });
  assert.match(request, /Prepare an injury impact scan\./);
  assert.match(request, /Team: BOS/);
  assert.match(request, /Minimum minutes: 100 minutes/);
  assert.match(request, /1\. Rotation impact/);
  assert.match(request, /3\. Recommendation/);
  assert.match(request, /include citations/);
});

test("workflowFromCustom rejects invalid payloads instead of fabricating a workflow", () => {
  const record = {
    object_id: "obj1",
    kind: "custom_workflow",
    title: "Broken",
    payload: undefined,
    schema_version: 1,
    created_at: "",
    updated_at: "",
    archived: false,
    read_token: "",
  };
  assert.equal(workflowFromCustom(record as never), null);
});

test("buildWorkflowRequest omits unfilled optional fields", () => {
  const request = buildWorkflowRequest(
    { title: "Target shortlist", fields: [{ id: "team", label: "Team", kind: "team", placeholder: "", required: true }], deliverable: ["Overview"] },
    { team: "BOS", extra: "" },
  );
  assert.doesNotMatch(request, /extra/);
});

test("editor validation catches the analyst-facing mistakes", () => {
  const base = { title: "Scan", summary: "", category: "Roster", deliverableText: "Overview" };
  assert.equal(payloadFromEditor("", "", "Roster", "Overview", []).payload, null);
  assert.equal(payloadFromEditor("Scan", "", "Roster", "", []).payload, null);
  assert.equal(payloadFromEditor("Scan", "", "", "Overview", []).payload, null);
  const noLabel = payloadFromEditor("Scan", "", "Roster", "Overview", [{ id: "a", label: "", kind: "text", placeholder: "", required: true, options: "" }]);
  assert.equal(noLabel.payload, null);
  const thinSelect = payloadFromEditor("Scan", "", "Roster", "Overview", [{ id: "m", label: "Minutes", kind: "select", placeholder: "", required: true, options: "only one" }]);
  assert.equal(thinSelect.payload, null);
  assert.match(thinSelect.error, /at least two/);
  void base;
});

test("editor produces a valid persistable payload", () => {
  const result = payloadFromEditor("Injury scan", "Weekly scan.", "Roster", "Impact\nRecommendation", [
    { id: "team", label: "Team", kind: "team", placeholder: "Boston Celtics", required: true, options: "" },
    { id: "minutes", label: "Minutes", kind: "select", placeholder: "", required: false, options: "50 minutes, 100 minutes" },
  ]);
  assert.ok(result.payload);
  const validated = validCustomWorkflowPayload(result.payload);
  assert.ok(validated, "the editor payload must pass storage validation");
  assert.equal(validated.fields.length, 2);
  assert.deepEqual(validated.fields[1].options, ["50 minutes", "100 minutes"]);
});
