import "./test-dom";
import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { SearchParamsContext } from "next/dist/shared/lib/hooks-client-context.shared-runtime.js";
import { ComposerClient } from "./components/dime/ComposerClient";
import { BoardClient } from "./components/dime/BoardClient";
import { useDraftSave } from "./components/dime/useDraftSave";

type Kind = "report" | "ranked_board";
type Patch = { id: string; title: string; payload: { intro?: string; entries?: { note?: string }[] } };

function prepareClose() {
  const saves: Promise<boolean>[] = [];
  window.dispatchEvent(new CustomEvent("dime:prepare-close", {
    detail: { waitUntil: (save: Promise<boolean>) => saves.push(save) },
  }));
  return saves;
}

function canLeave() {
  return window.dispatchEvent(new Event("beforeunload", { cancelable: true }));
}

async function edit(selector: string, text: string) {
  const field = document.querySelector(selector);
  assert.ok(field);
  const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), "value")!.set!;
  await act(async () => {
    set.call(field, text);
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

async function mount(t: TestContext, kind: Kind) {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  document.body.innerHTML = "<div id='root'></div>";
  const root = createRoot(document.getElementById("root")!);
  const Editor = kind === "report" ? ComposerClient : BoardClient;
  const patches: Patch[] = [];
  const api = {
    read: async (id: string) => Response.json({ object_id: id, title: id, kind, revision: 1,
      payload: kind === "report" ? { sections: [{ kind: "text", body: "First" }] }
        : { population: "draft", season: "2026", entries: [{ name: "Player", tier: 1 }] },
    }),
    write: async (patch: Patch) => Response.json({ object_id: patch.id }),
  };
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const id = new URL(url, window.location.href).pathname.split("/").at(-1)!;
    if (init.method !== "PATCH") return api.read(id);
    const patch = { id, ...JSON.parse(String(init.body)) };
    patches.push(patch);
    return api.write(patch);
  });
  const title = kind === "report" ? "#report-title" : "[aria-label='Board title']";
  const note = kind === "report" ? "#report-intro" : "[aria-label='Note for rank 1']";
  async function open(id: string) {
    window.localStorage.setItem("dime_object_token:" + id, "test");
    await act(async () => root.render(
      <SearchParamsContext.Provider value={new URLSearchParams({ id })}><Editor /></SearchParamsContext.Provider>,
    ));
  }
  t.after(async () => {
    await act(async () => root.unmount());
    window.localStorage.clear();
  });
  await open("first");
  return { api, patches, open, title, note, unmount: () => act(async () => root.render(null)) };
}

for (const kind of ["report", "ranked_board"] as const) {
  test(`${kind} close flushes the current title and contents before the debounce`, async t => {
    const { patches, title, note } = await mount(t, kind);
    assert.deepEqual(prepareClose(), []);
    assert.equal(canLeave(), true);
    await edit(title, "Edited");
    await edit(note, "Latest text");
    assert.equal(patches.length, 0);
    await act(async () => assert.deepEqual(await Promise.all(prepareClose()), [true]));
    assert.equal(patches.length, 1);
    assert.equal(patches[0].title, "Edited");
    const { payload } = patches[0];
    assert.equal(kind === "report" ? payload.intro : payload.entries?.[0].note, "Latest text");
    assert.equal(canLeave(), true);
    assert.deepEqual(prepareClose(), []);
  });

  test(`${kind} failed save blocks close until an explicit retry succeeds`, async t => {
    const { api, patches, title } = await mount(t, kind);
    const write = api.write;
    api.write = async () => new Response(null, { status: 503 });
    await edit(title, "Keep me");
    await act(async () => { await new Promise(resolve => setTimeout(resolve, 650)); });
    assert.equal(patches.length, 1);
    assert.deepEqual(await Promise.all(prepareClose()), [false]);
    assert.equal(canLeave(), false);
    window.dispatchEvent(new Event("pagehide"));
    assert.equal(patches.length, 1);
    assert.equal(document.querySelector<HTMLInputElement>(title)?.value, "Keep me");
    const retry = [...document.querySelectorAll("button")].find(button => button.textContent === "Retry save");
    assert.ok(retry);
    api.write = write;
    await act(async () => retry.click());
    assert.deepEqual(patches.map(patch => patch.title), ["Keep me", "Keep me"]);
    assert.equal(canLeave(), true);
    assert.deepEqual(prepareClose(), []);
  });

  test(`${kind} close waits for a newer edit made during a write without overlapping requests`, async t => {
    const { api, patches, title } = await mount(t, kind);
    const first = Promise.withResolvers<Response>();
    const second = Promise.withResolvers<Response>();
    api.write = patch => patch.title === "Earlier" ? first.promise : second.promise;
    await edit(title, "Earlier");
    let closing: Promise<boolean>[];
    await act(async () => { closing = prepareClose(); });
    await edit(title, "Latest");
    assert.deepEqual(patches.map(patch => patch.title), ["Earlier"]);
    await act(async () => first.resolve(Response.json({})));
    assert.deepEqual(patches.map(patch => patch.title), ["Earlier", "Latest"]);
    assert.equal(canLeave(), false);
    await act(async () => second.resolve(new Response(null, { status: 503 })));
    assert.deepEqual(await Promise.all(closing!), [false]);
    assert.equal(canLeave(), false);
    assert.equal(document.querySelector<HTMLInputElement>(title)?.value, "Latest");
  });

  test(`${kind} route changes, pagehide and unmount flush only their own edits`, async t => {
    const { api, patches, title, open, unmount } = await mount(t, kind);
    const previous = Promise.withResolvers<Response>();
    const write = api.write;
    api.write = patch => patch.id === "first" ? previous.promise : write(patch);
    await edit(title, "First draft");
    await open("second");
    await edit(title, "Second draft");
    await act(async () => { window.dispatchEvent(new Event("pagehide")); });
    await act(async () => previous.resolve(new Response(null, { status: 503 })));
    assert.equal(canLeave(), true);
    assert.equal(document.querySelector<HTMLInputElement>(title)?.value, "Second draft");
    assert.doesNotMatch(document.body.textContent!, /Retry save/);
    await edit(title, "Final draft");
    await unmount();
    assert.deepEqual(patches.map(patch => [patch.id, patch.title]), [
      ["first", "First draft"], ["second", "Second draft"], ["second", "Final draft"],
    ]);
    assert.deepEqual(prepareClose(), []);
  });

  test(`${kind} ignores a late load from another document and never saves under a different owner`, async t => {
    const { api, open, title, patches } = await mount(t, kind);
    const earlier = Promise.withResolvers<Response>();
    const read = api.read;
    api.read = id => id === "slow" ? earlier.promise : read(id);
    await open("slow");
    await open("current");
    await act(async () => earlier.resolve(await read("slow")));
    assert.equal(document.querySelector<HTMLInputElement>(title)?.value, "current");
    await edit(title, "Private");
    window.localStorage.setItem("dime_client", "anon:different-owner");
    await act(async () => assert.deepEqual(await Promise.all(prepareClose()), [false]));
    await edit(title, "Continued after the owner changed");
    await act(async () => assert.deepEqual(await Promise.all(prepareClose()), [false]));
    assert.deepEqual(patches, []);
  });
}

test("rotated report links show Copied only after the current link reaches the clipboard", async t => {
  const { api } = await mount(t, "report");
  const read = api.read;
  let rotation = 0;
  api.read = async id => id === "rotate-share"
    ? Response.json({ read_token: "rotated-" + ++rotation })
    : read(id);
  window.localStorage.setItem("dime_object_rtoken:first", "original");

  const delayed = Promise.withResolvers<void>();
  const writes: string[] = [];
  const original = Object.getOwnPropertyDescriptor(navigator, "clipboard");
  Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
    async writeText(link: string) {
      writes.push(link);
      if (writes.length === 1) return delayed.promise;
      if (writes.length === 2) throw new Error("Clipboard access denied");
    },
  } });
  t.after(() => {
    if (original) Object.defineProperty(navigator, "clipboard", original);
    else Reflect.deleteProperty(navigator, "clipboard");
  });

  const button = (label: string) => [...document.querySelectorAll("button")].find(node => node.textContent === label);
  async function press(label: string) {
    const target = button(label);
    assert.ok(target, label);
    await act(async () => target.click());
  }
  await press("Share report");
  await press("Rotate");
  assert.ok(button("Copy"), "the clipboard write is pending");
  await press("Rotate");
  assert.ok(button("Copy"), "the new link could not be copied");
  await act(async () => delayed.resolve());
  assert.ok(button("Copy"), "the previous link finished copying after it was retired");
  await press("Copy");
  assert.ok(button("Copied"));
  assert.deepEqual(writes, ["rotated-1", "rotated-2", "rotated-2"].map(token => window.location.origin + "/s/" + token));
});

test("a rejected save blocks close without automatic retries and stays isolated to its scope", async t => {
  document.body.innerHTML = "<div id='root'></div>";
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const root = createRoot(document.getElementById("root")!);
  t.after(async () => { await act(async () => root.unmount()); });
  let draft!: ReturnType<typeof useDraftSave>;
  function Editor({ scope }: { scope: string }) {
    draft = useDraftSave(scope);
    return <output>{draft.status}</output>;
  }
  await act(async () => root.render(<Editor scope="previous" />));
  const staleQueue = draft.queue;
  let attempts = 0;
  await act(async () => {
    draft.queue(async () => { attempts++; throw new Error("Connection interrupted"); });
    assert.deepEqual(await Promise.all(prepareClose()), [false]);
  });
  assert.equal(draft.status, "save-failed");
  assert.deepEqual(await Promise.all(prepareClose()), [false]);
  assert.equal(canLeave(), false);
  await act(async () => root.render(<Editor scope="current" />));
  staleQueue(async () => { attempts++; return true; });
  assert.equal(draft.status, "synced");
  assert.deepEqual(prepareClose(), []);
  assert.equal(canLeave(), true);
  assert.equal(attempts, 1);
});
