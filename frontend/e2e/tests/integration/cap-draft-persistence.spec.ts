import type { Locator, Page, Response as PlaywrightResponse } from "playwright/test";
import { backendUrl, evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

async function futureDraftId(page: Page) {
  return page.evaluate(() => {
    const client = window.localStorage.getItem("dime_client");
    const project = new URLSearchParams(window.location.search).get("project");
    if (!project || !client) return null;
    return window.localStorage.getItem(`dime_cap_draft:${client}:${project}:BOS:2028-29`);
  });
}

function objectPath(objectId: string): string {
  return `/api/objects/${encodeURIComponent(objectId)}`;
}

function isObjectArchive(response: PlaywrightResponse, objectId: string): boolean {
  if (response.request().method() !== "PATCH" || new URL(response.url()).pathname !== objectPath(objectId)) return false;
  try {
    return (response.request().postDataJSON() as { archived?: boolean }).archived === true;
  } catch {
    return false;
  }
}

async function mintFutureOptionDraft(page: Page): Promise<{ toggle: Locator; objectId: string }> {
  await expect(page.getByText("Jayson Tatum")).toBeVisible();
  const toggle = page.locator("button[title^='player option']").first();
  const minted = page.waitForResponse(
    response => response.ok() && response.request().method() === "POST" && new URL(response.url()).pathname === "/api/objects",
    { timeout: 8_000 },
  ).catch(() => null);
  await toggle.click();
  await expect(page.getByText(/decline Jayson Tatum/)).toBeVisible();
  expect(await minted, "the option draft mint reaches the backend").not.toBeNull();
  await expect.poll(
    () => futureDraftId(page),
    { timeout: 8_000 },
  ).not.toBeNull();
  const objectId = await futureDraftId(page);
  if (!objectId) throw new Error("the future option draft is keyed to its option season");
  return { toggle, objectId };
}

for (const width of [1440, 320]) {
  test(`clearing a future option-only draft archives that draft before reload at ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: width === 320 ? 844 : 900 });
    await installTheme(page, "light");
    await page.goto("/cap?fixture=cap");
    const { toggle, objectId } = await mintFutureOptionDraft(page);
    await expect(page.getByText(/Evaluation season 2028-29/)).toBeVisible();
    if (width === 320) {
      await page.getByText(/Evaluation season 2028-29/).scrollIntoViewIfNeeded();
      await settle(page);
    }
    await evidenceShot(page, testInfo, "future-draft-before-clear", width === 320);
    const archiveRequest = page.waitForResponse(
      response => isObjectArchive(response, objectId),
      { timeout: 8_000 },
    ).catch(() => null);
    await toggle.click();
    await expect(page.getByText(/decline Jayson Tatum/)).toHaveCount(0);
    const archived = await archiveRequest;
    expect(archived, "clearing the draft archives the future-season object").not.toBeNull();
    expect(archived?.request().postDataJSON()).toEqual({ archived: true });
    await expect.poll(
      () => futureDraftId(page),
      { timeout: 8_000 },
    ).toBeNull();
    await page.reload();
    await expect(page.getByText("Jayson Tatum")).toBeVisible();
    await expect(page.getByText(/decline Jayson Tatum/)).toHaveCount(0);
    await expect(page.getByText(/Evaluation season 2028-29/)).toHaveCount(0);
    await settle(page);
    await evidenceShot(page, testInfo, "future-draft-after-reload", width === 320);
  });
}

test("clearing a future-season draft does not archive the current-season object", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "light");
  await page.goto("/cap?fixture=cap");
  const { toggle, objectId: futureObjectId } = await mintFutureOptionDraft(page);
  const currentObjectId = await page.evaluate(async backend => {
    const client = window.localStorage.getItem("dime_client");
    const project = new URLSearchParams(window.location.search).get("project");
    if (!client || !project) throw new Error("missing project identity");
    const response = await fetch(`${backend}/api/objects`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-dime-owner": client },
      body: JSON.stringify({
        project_id: project,
        kind: "cap_scenario",
        title: "BOS working scenario · 2026-27",
        payload: {
          team: "BOS",
          season: "2026-27",
          moves: [{ kind: "signing", label: "Current Season Example", amount: 1_000_000 }],
        },
      }),
    });
    const body = await response.json().catch(() => null);
    if (!response.ok || !body?.object_id || !body?.owner_token) throw new Error(`current object mint failed with ${response.status}`);
    window.localStorage.setItem(`dime_cap_draft:${client}:${project}:BOS:2026-27`, body.object_id);
    window.localStorage.setItem(`dime_object_token:${body.object_id}`, body.owner_token);
    if (body.read_token) window.localStorage.setItem(`dime_object_rtoken:${body.object_id}`, body.read_token);
    return body.object_id as string;
  }, backendUrl);
  await page.reload();
  await expect(page.getByText("Jayson Tatum", { exact: true })).toBeVisible();
  await expect(page.getByText(/decline Jayson Tatum/)).toBeVisible();
  const patches: { url: string; body: unknown }[] = [];
  page.on("request", request => {
    if (request.method() === "PATCH" && request.url().includes("/api/objects/"))
      patches.push({ url: request.url(), body: request.postDataJSON() });
  });
  const futureArchive = page.waitForResponse(
    response => isObjectArchive(response, futureObjectId),
    { timeout: 8_000 },
  );
  await toggle.click();
  await futureArchive;
  await page.waitForTimeout(2_500);
  const archives = patches.filter(patch => (patch.body as { archived?: boolean }).archived === true);
  expect(archives.map(patch => patch.url)).toEqual([
    expect.stringContaining(`/api/objects/${encodeURIComponent(futureObjectId ?? "")}`),
  ]);
  expect(
    archives.some(patch => patch.url.includes(`/api/objects/${encodeURIComponent(currentObjectId)}`)),
    "the current-season object is never archived by the future-season clear",
  ).toBe(false);
  const currentObject = await page.evaluate(async ({ backend, objectId }) => {
    const client = window.localStorage.getItem("dime_client");
    const token = window.localStorage.getItem(`dime_object_token:${objectId}`);
    const response = await fetch(`${backend}/api/objects/${encodeURIComponent(objectId)}`, {
      headers: { "x-dime-owner": client ?? "", "x-owner-token": token ?? "" },
    });
    if (!response.ok) throw new Error(`current object read failed with ${response.status}`);
    return await response.json();
  }, { backend: backendUrl, objectId: currentObjectId });
  expect(currentObject.archived).toBe(false);
});

test("a slow draft bootstrap cannot resurrect moves after the user clears them", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "light");
  await page.goto("/cap?fixture=cap");
  const { toggle, objectId } = await mintFutureOptionDraft(page);
  let releaseBootstrap = () => {};
  const bootstrapGate = new Promise<void>(resolve => {
    releaseBootstrap = resolve;
  });
  await page.route(/\/api\/objects\/[^/]+$/, async route => {
    if (route.request().method() === "GET" && new URL(route.request().url()).pathname === objectPath(objectId))
      await bootstrapGate;
    await route.continue();
  });
  const bootstrapRequest = page.waitForRequest(
    request => request.method() === "GET" && new URL(request.url()).pathname === objectPath(objectId),
    { timeout: 8_000 },
  );
  const bootstrapResponse = page.waitForResponse(
    response => response.ok() && response.request().method() === "GET" && new URL(response.url()).pathname === objectPath(objectId),
    { timeout: 8_000 },
  ).catch(() => null);
  await page.reload();
  await bootstrapRequest;
  await expect(page.getByText("Jayson Tatum")).toBeVisible();
  await toggle.click();
  await expect(page.getByText(/decline Jayson Tatum/)).toBeVisible();
  const archiveResponse = page.waitForResponse(
    response => isObjectArchive(response, objectId),
    { timeout: 8_000 },
  ).catch(() => null);
  await toggle.click();
  releaseBootstrap();
  expect(await bootstrapResponse, "the delayed bootstrap reaches the page after the clear").not.toBeNull();
  await expect(page.getByText(/decline Jayson Tatum/)).toHaveCount(0);
  const archived = await archiveResponse;
  expect(archived, "clearing the locally edited draft archives the future-season object").not.toBeNull();
  await expect.poll(
    () => futureDraftId(page),
    { timeout: 8_000 },
  ).toBeNull();
  await expect(page.getByText(/decline Jayson Tatum/)).toHaveCount(0);
  await expect(page.getByText(/Evaluation season 2028-29/)).toHaveCount(0);
});
