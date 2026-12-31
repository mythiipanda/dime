import assert from "node:assert/strict";
import test from "node:test";
import { JSDOM } from "jsdom";
import { clearChatDraft, listChatDrafts, loadChatDraft, saveChatDraft } from "./chat-drafts";
import { loadChatContinuity, patchChatContinuity } from "./chat-continuity";
import { createWorkflowDraft, loadWorkflowDraft } from "./workflow-drafts";
import { recentItems, type Project } from "./analyst-projects";

const home = "1".repeat(32);
const away = "2".repeat(32);

function openProject(t: test.TestContext) {
  const { window } = new JSDOM("", { url: `http://localhost/project?project=${home}` });
  Object.assign(globalThis, { window });
  t.after(() => {
    Reflect.deleteProperty(globalThis, "window");
    window.close();
  });
  return window;
}

test("unsent questions follow their project and analyst across navigation, including after clearing", t => {
  const window = openProject(t);
  window.localStorage.setItem("dime_client", "anon:alex");
  saveChatDraft("first", "  Compare centers.\nInclude foul rates. ", true);
  saveChatDraft("blank", "   ", true);
  patchChatContinuity("first", { queuedMessage: { text: "Check the matchups" } });
  createWorkflowDraft("first", "Compare upcoming matchups");
  window.history.pushState({}, "", "?project=" + away);
  assert.equal(loadChatDraft("first"), null);
  assert.deepEqual(listChatDrafts(away), []);
  assert.equal(loadChatContinuity("first"), null);
  assert.equal(loadWorkflowDraft("first"), null);
  saveChatDraft("first", "Other project", true);
  window.history.replaceState({}, "", "?project=" + home);
  window.localStorage.setItem("dime_client", "anon:lin");
  assert.equal(loadChatDraft("first"), null);
  assert.deepEqual(listChatDrafts(home), []);
  assert.equal(loadChatContinuity("first"), null);
  assert.equal(loadWorkflowDraft("first"), null);
  window.localStorage.setItem("dime_client", "anon:alex");
  assert.equal(loadChatContinuity("first")?.queuedMessage?.text, "Check the matchups");
  assert.equal(loadWorkflowDraft("first")?.request, "Compare upcoming matchups");
  assert.equal(loadChatDraft("first"), "  Compare centers.\nInclude foul rates. ");
  assert.deepEqual(listChatDrafts(home).map(d => d.title), ["Compare centers. Include foul rates."]);
  clearChatDraft("first");
  assert.deepEqual(listChatDrafts(home), []);
  window.history.replaceState({}, "", "?project=" + away);
  assert.equal(loadChatDraft("first"), "Other project");
  saveChatDraft("first", "", true);
  assert.equal(loadChatDraft("first"), null);
});

test("a pending reply marks the existing conversation and never brings archived chats back", t => {
  openProject(t);
  const project: Project = { id: home, member_thread_ids: ["prior", "hidden"], member_object_ids: [], name: "East", created_at: "", updated_at: "" };
  saveChatDraft("prior", "Why?", false);
  saveChatDraft("hidden", "Hidden text", false);
  saveChatDraft("forgotten", "Follow-up to an unavailable chat", false);
  saveChatDraft("new", "Fresh question", true);
  const result = recentItems(project, [project], [
    { id: "prior", turns: 2, title: "Existing title", updated: "2021-01-01" },
    { id: "hidden", turns: 4, title: "Archived", updated: "", archived: true },
  ], [], [], listChatDrafts(home));
  assert.deepEqual(result.map(item => [item.id, item.title, item.draft]).sort(), [
    ["new", "Fresh question", true], ["prior", "Existing title", true],
  ]);
});

test("older text can be resumed by link and upgraded without indexing unknown drafts", t => {
  const window = openProject(t);
  window.localStorage.setItem("dime.chat-draft:legacy", "Original");
  assert.equal(loadChatDraft("legacy"), "Original");
  assert.deepEqual(listChatDrafts(home), []);
  saveChatDraft("legacy", "Edited", true);
  assert.equal(loadChatDraft("legacy"), "Edited");
  assert.equal(listChatDrafts(home).length, 1);
  clearChatDraft("legacy");
  assert.equal(loadChatDraft("legacy"), null);
});

test("a full device reports unsaved changes and retains the last readable draft", t => {
  openProject(t);
  assert.equal(saveChatDraft("first", "Previous draft", true), true);
  assert.equal(saveChatDraft("first", "X".repeat(5_000_001), true), false);
  assert.equal(loadChatDraft("first"), "Previous draft");
  assert.equal(saveChatDraft("first", "Now saved", true), true);
  assert.equal(loadChatDraft("first"), "Now saved");
});
