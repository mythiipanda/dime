import { backendUrl, evidenceShot, expect, installTheme, settle, test } from "../../support/harness";

for (const width of [1440, 320]) {
  test(`clearing a future option-only draft archives that draft before reload at ${width}px`, async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    await page.setViewportSize({ width, height: width === 320 ? 844 : 900 });
    await installTheme(page, "light");
    await page.goto("/?tab=cap&fixture=cap");
    await expect(page.getByText("Jayson Tatum")).toBeVisible();
    const toggle = page.locator("button[title^='player option']").first();
    await toggle.click();
    await expect(page.getByText(/decline Jayson Tatum/)).toBeVisible();
    await expect(page.getByText(/Evaluation season 2028-29/)).toBeVisible();
    await page.waitForTimeout(1_200);
    const objectId = await page.evaluate(() => window.localStorage.getItem("dime_cap_draft:BOS:2028-29"));
    expect(objectId, "the future option draft is keyed to its option season").toBeTruthy();
    if (width === 320) {
      await page.getByText(/Evaluation season 2028-29/).scrollIntoViewIfNeeded();
      await settle(page);
    }
    await evidenceShot(page, testInfo, "future-draft-before-clear", width === 320);
    const archiveRequest = page.waitForRequest(
      request => request.method() === "PATCH" && request.url().includes(`/api/objects/${encodeURIComponent(objectId ?? "")}`),
      { timeout: 4_000 },
    ).catch(() => null);
    await toggle.click();
    await expect(page.getByText(/decline Jayson Tatum/)).toHaveCount(0);
    const archived = await archiveRequest;
    expect(archived, "clearing the draft archives the future-season object").not.toBeNull();
    expect(archived?.postDataJSON()).toEqual({ archived: true });
    await page.waitForTimeout(1_000);
    expect(await page.evaluate(() => window.localStorage.getItem("dime_cap_draft:BOS:2028-29"))).toBeNull();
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
  await page.goto("/?tab=cap&fixture=cap");
  await expect(page.getByText("Jayson Tatum")).toBeVisible();
  const toggle = page.locator("button[title^='player option']").first();
  await toggle.click();
  await expect(page.getByText(/decline Jayson Tatum/)).toBeVisible();
  await page.waitForTimeout(1_200);
  const futureObjectId = await page.evaluate(() => window.localStorage.getItem("dime_cap_draft:BOS:2028-29"));
  expect(futureObjectId, "the future option draft is keyed to its option season").toBeTruthy();
  const currentObjectId = await page.evaluate(async backend => {
    const client = window.localStorage.getItem("dime_client");
    if (!client) throw new Error("missing dime client identity");
    const response = await fetch(`${backend}/api/objects`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-dime-owner": client },
      body: JSON.stringify({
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
    window.localStorage.setItem("dime_cap_draft:BOS:2026-27", body.object_id);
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
  const futureArchive = page.waitForRequest(
    request => request.method() === "PATCH" && request.url().includes(`/api/objects/${encodeURIComponent(futureObjectId ?? "")}`),
    { timeout: 4_000 },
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
  await page.goto("/?tab=cap&fixture=cap");
  await expect(page.getByText("Jayson Tatum")).toBeVisible();
  const toggle = page.locator("button[title^='player option']").first();
  await toggle.click();
  await expect(page.getByText(/decline Jayson Tatum/)).toBeVisible();
  await page.waitForTimeout(1_200);
  expect(await page.evaluate(() => window.localStorage.getItem("dime_cap_draft:BOS:2028-29"))).toBeTruthy();
  await page.route(/\/api\/objects\/[^/]+$/, async route => {
    if (route.request().method() === "GET")
      await new Promise(resolve => setTimeout(resolve, 1_500));
    await route.continue();
  });
  await page.reload();
  await expect(page.getByText("Jayson Tatum")).toBeVisible();
  await toggle.click();
  await expect(page.getByText(/decline Jayson Tatum/)).toBeVisible();
  await toggle.click();
  await expect(page.getByText(/decline Jayson Tatum/)).toHaveCount(0);
  await page.waitForTimeout(2_000);
  await expect(page.getByText(/decline Jayson Tatum/)).toHaveCount(0);
  await expect(page.getByText(/Evaluation season 2028-29/)).toHaveCount(0);
});
