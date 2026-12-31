import "../test-dom";
import assert from "node:assert/strict";
import test from "node:test";
import { fetchOwnedObject, listObjectVersions, updateObjectDetailed } from "./objects-client";

test("opening a notebook and its history at once requests just one replacement credential", async t => {
  let grants = 0;
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    if (url.endsWith("/regrant")) return Response.json({ object_id: "obj-open", owner_token: `key-${++grants}` });
    assert.equal(new Headers(init.headers).get("x-owner-token"), "key-1");
    return Response.json(url.endsWith("/versions") ? { versions: [], revision: 4 } : { object_id: "obj-open", revision: 4 });
  });
  const [book, history] = await Promise.all([fetchOwnedObject("obj-open"), listObjectVersions("obj-open")]);
  assert.equal(grants, 1);
  assert.equal(book?.revision, 4);
  assert.equal(history.revision, 4);
});

test("an owner credential rotated elsewhere can refresh once without bypassing revision conflicts", async t => {
  window.localStorage.setItem("dime_object_token:obj-conflict", "old");
  const calls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    const token = new Headers(init.headers).get("x-owner-token");
    if (url.endsWith("/regrant")) {
      calls.push("renew");
      return Response.json({ object_id: "obj-conflict", owner_token: "fresh" });
    }
    assert.equal(JSON.parse(String(init.body)).expected_revision, 2);
    calls.push(String(token));
    return Response.json({}, { status: token === "old" ? 403 : 409 });
  });
  const saved = await updateObjectDetailed("obj-conflict", { title: "New", expected_revision: 2 });
  assert.equal(saved.conflict, true);
  assert.deepEqual(calls, ["old", "renew", "fresh"]);
});

test("a failed regrant cannot change another analyst’s notebook", async t => {
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string) => {
    requests.push(new URL(url).pathname);
    return new Response(null, { status: 403 });
  });
  assert.equal(await fetchOwnedObject("obj-restricted"), null);
  assert.deepEqual(requests, ["/api/objects/obj-restricted/regrant"]);
});
