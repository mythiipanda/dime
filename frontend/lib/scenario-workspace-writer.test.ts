import test from "node:test";
import assert from "node:assert/strict";
import { ScenarioWorkspaceWriter, type ScenarioWorkspacePayload } from "./scenario-workspace-writer";

function payload(player: string, moves = 1): ScenarioWorkspacePayload {
  return {
    team: "BOS",
    season: "2026-27",
    moves: Array.from({ length: moves }, (_, index) => ({ kind: "waive" as const, player: index ? `${player} ${index}` : player })),
    surface: "scenario_simulator",
  };
}

test("overlapping scenario writes mint once and update in serialized order", async () => {
  const events: string[] = [];
  let releaseMint!: () => void;
  const minted = new Promise<void>(resolve => { releaseMint = resolve; });
  let mintCalls = 0;
  const writer = new ScenarioWorkspaceWriter(
    async () => {
      mintCalls += 1;
      events.push("mint:start");
      await minted;
      events.push("mint:end");
      return { object_id: "obj-scenario", read_token: "read-token", owner_token: "owner-token" };
    },
    async objectId => {
      events.push(`update:${objectId}`);
      return true;
    },
  );
  const first = writer.write(payload("First Player"));
  const second = writer.write(payload("Second Player", 2));
  releaseMint();
  const [created, updated] = await Promise.all([first, second]);
  assert.equal(mintCalls, 1);
  assert.equal(created?.objectId, "obj-scenario");
  assert.equal(updated?.objectId, "obj-scenario");
  assert.deepEqual(events, ["mint:start", "mint:end", "update:obj-scenario"]);
});

test("scenario archive writes wait behind in-flight workspace updates", async () => {
  const events: string[] = [];
  let releaseUpdate!: () => void;
  const updating = new Promise<void>(resolve => { releaseUpdate = resolve; });
  const writer = new ScenarioWorkspaceWriter(
    async () => ({ object_id: "obj-unused", read_token: "read", owner_token: "owner" }),
    async (objectId, patch) => {
      events.push(`${objectId}:${patch.archived ? "archive" : "payload"}:start`);
      if (!patch.archived) await updating;
      events.push(`${objectId}:${patch.archived ? "archive" : "payload"}:end`);
      return true;
    },
  );
  writer.adopt({ objectId: "obj-scenario", readToken: "read-token" });
  const update = writer.write(payload("First Player"));
  const archive = writer.write(payload("Nobody", 0));
  releaseUpdate();
  const [updated, archived] = await Promise.all([update, archive]);
  assert.equal(updated?.objectId, "obj-scenario");
  assert.equal(archived, null);
  assert.equal(writer.peek(), null);
  assert.deepEqual(events, [
    "obj-scenario:payload:start",
    "obj-scenario:payload:end",
    "obj-scenario:archive:start",
    "obj-scenario:archive:end",
  ]);
});

test("a failed scenario write does not block a later save", async () => {
  let attempts = 0;
  const writer = new ScenarioWorkspaceWriter(
    async () => ({ object_id: "obj-unused", read_token: "read", owner_token: "owner" }),
    async () => {
      attempts += 1;
      return attempts > 1;
    },
  );
  writer.adopt({ objectId: "obj-scenario", readToken: "read-token" });
  await assert.rejects(writer.write(payload("First Player")), /save failed/);
  const saved = await writer.write(payload("Second Player"));
  assert.equal(saved?.objectId, "obj-scenario");
  assert.equal(attempts, 2);
});
