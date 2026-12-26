import type { Page } from "playwright/test";
import { expect, installTheme, settle, test } from "../../support/harness";

const fillerParagraph = "Possession-by-possession the halfcourt shape held steady across the stretch, with the corner volume feeding off drive-and-kick actions and the long-midrange share staying quiet. Possession-by-possession the halfcourt shape held steady across the stretch, with the corner volume feeding off drive-and-kick actions and the long-midrange share staying quiet. Possession-by-possession the halfcourt shape held steady across the stretch, with the corner volume feeding off drive-and-kick actions and the long-midrange share staying quiet. Possession-by-possession the halfcourt shape held steady across the stretch, with the corner volume feeding off drive-and-kick actions and the long-midrange share staying quiet. Possession-by-possession the halfcourt shape held steady across the stretch, with the corner volume feeding off drive-and-kick actions and the long-midrange share staying quiet. Possession-by-possession the halfcourt shape held steady across the stretch, with the corner volume feeding off drive-and-kick actions and the long-midrange share staying quiet. Possession-by-possession the halfcourt shape held steady across the stretch, with the corner volume feeding off drive-and-kick actions and the long-midrange share staying quiet. Possession-by-possession the halfcourt shape held steady across the stretch, with the corner volume feeding off drive-and-kick actions and the long-midrange share staying quiet. Possession-by-possession the halfcourt shape held steady across the stretch, with the corner volume feeding off drive-and-kick actions and the long-midrange share staying quiet. Possession-by-possession the halfcourt shape held steady across the stretch, with the corner volume feeding off drive-and-kick actions and the long-midrange share staying quiet. Possession-by-possession the halfcourt shape held steady across the stretch, with the corner volume feeding off drive-and-kick actions and the long-midrange share staying quiet. Possession-by-possession the halfcourt shape held steady across the stretch, with the corner volume feeding off drive-and-kick actions and the long-midrange share staying quiet.";
const longTail = Array.from({ length: 6 }, () => fillerParagraph).join("\n\n");
const ANSWER_TEXT = "## Boston shot profile\n\nBoston leaned on above-break threes through the playoff run in this fixture answer, with the midrange share falling off in halfcourt possessions. The playoff focus you asked for shows the same shape with a small rim-rate bump.\n\n" + longTail + "\n\nThe second exhibit breaks the volume down by zone for the same stretch.\n\n" + longTail;

const ARTIFACTS = [{"kind":"chart","title":"Playoff shot mix by zone","unit":"attempts/game","xLabels":["Rim","Short mid","Long mid","Corner 3","Above-break 3"],"series":[{"name":"Boston","values":[6.2,3.1,2.4,4.8,11.6],"tone":"accent"}]},{"kind":"table","title":"Zone volume detail","columns":[{"key":"zone","label":"Zone"},{"key":"attempts","label":"Attempts","numeric":true},{"key":"accuracy","label":"Accuracy"}],"rows":[["Rim","6.2","64%"],["Short mid","3.1","46%"],["Long mid","2.4","41%"],["Corner 3","4.8","39%"],["Above-break 3","11.6","37%"]]}];

const STREAM_BODY = [
  'event: token\ndata: ' + JSON.stringify({ text: '## Boston shot profile\n\n' }) + '\n\n',
  'event: token\ndata: ' + JSON.stringify({ text: 'Boston leaned on above-break threes through the playoff run in this fixture answer, with the midrange share falling off in halfcourt possessions. The playoff focus you asked for shows the same shape with a small rim-rate bump.\n\n' }) + '\n\n',
  'event: token\ndata: ' + JSON.stringify({ text: longTail + '\n\n' }) + '\n\n',
  'event: token\ndata: ' + JSON.stringify({ text: 'The second exhibit breaks the volume down by zone for the same stretch.\n\n' + longTail }) + '\n\n',
  'event: custom_data\ndata: {"artifacts": [{"kind":"chart","title":"Playoff shot mix by zone","unit":"attempts/game","xLabels":["Rim","Short mid","Long mid","Corner 3","Above-break 3"],"series":[{"name":"Boston","values":[6.2,3.1,2.4,4.8,11.6],"tone":"accent"}]},{"kind":"table","title":"Zone volume detail","columns":[{"key":"zone","label":"Zone"},{"key":"attempts","label":"Attempts","numeric":true},{"key":"accuracy","label":"Accuracy"}],"rows":[["Rim","6.2","64%"],["Short mid","3.1","46%"],["Long mid","2.4","41%"],["Corner 3","4.8","39%"],["Above-break 3","11.6","37%"]]}]}\n\n',
  'event: final_answer\ndata: ' + JSON.stringify({ text: ANSWER_TEXT, artifacts: ARTIFACTS }) + '\n\n',
  'event: graph_end\ndata: {}\n\n',
].join("");

async function installIntegrationBackend(page: Page, thread: string): Promise<{ streamBodies: () => string[] }> {
  const bodies: string[] = [];
  await page.route("**/api/**", async route => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET, POST, PATCH, OPTIONS", "access-control-allow-headers": "content-type" }, body: "" });
      return;
    }
    const url = new URL(route.request().url());
    const runsMatch = url.pathname.match(/^\/api\/threads\/([^/]+)\/runs$/);
    const body = url.pathname === "/api/threads"
      ? { threads: [{ id: "saved-lakers", title: "Lakers cap research", updated: "2026-12-12T10:10:00Z", turns: 3 }] }
      : url.pathname === "/api/models"
        ? { models: [{ id: "replay:model", engine: "replay", label: "Replay model", default: true, available: true }], available: { replay: true } }
        : runsMatch
          ? { runs: [] }
          : { ok: true };
    await route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(body) });
  });
  await page.route("**/api/v2/chat/stream**", async route => {
    if (route.request().method() === "OPTIONS") {
      await route.fulfill({ status: 200, headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type" }, body: "" });
      return;
    }
    bodies.push(route.request().postData() ?? "");
    await route.fulfill({ status: 200, contentType: "text/event-stream", headers: { "access-control-allow-origin": "*" }, body: STREAM_BODY });
  });
  return { streamBodies: () => bodies };
}

const STARTER = "Where did Boston take its shots in 2024-25?";
const EDIT = " with a playoff focus";

for (const entry of [{ name: "phone", width: 390, height: 844 }, { name: "desktop", width: 1440, height: 900 }]) {
  test(`the section-06 integration path holds together end to end ${entry.name}`, async ({ page }) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, "dark");
    const thread = `integration-${entry.name}`;
    const backend = await installIntegrationBackend(page, thread);
    await page.goto(`/ask?thread=${thread}`);
    const composer = page.getByRole("textbox", { name: "Message Dime" });
    await expect(composer).toBeVisible({ timeout: 15_000 });

    const starter = page.locator(".chat-prompt-row").first();
    await expect(starter, "starters render on the empty chat").toHaveText(STARTER, { timeout: 10_000 });
    await starter.locator("button").click();
    await expect(composer, "the starter fills the composer").toHaveValue(STARTER);
    await composer.pressSequentially(EDIT, { delay: 4 });
    const draft = STARTER + EDIT;
    await expect(composer).toHaveValue(draft);
    await composer.evaluate(el => {
      const input = el as HTMLTextAreaElement;
      input.focus();
      input.setSelectionRange(6, 11);
    });

    await page.locator('input[type="file"]').setInputFiles({ name: "rotations.csv", mimeType: "text/csv", buffer: Buffer.from("player,min\nPlayer One,32\n") });
    await expect(page.getByLabel("Attached context").getByText("rotations.csv"), "the attachment lands").toBeVisible();

    if (entry.width < 760) {
      await page.getByRole("button", { name: "Open navigation" }).click();
      const drawer = page.locator(".nav-drawer");
      await expect(drawer, "navigation opens for history inspection").toBeVisible({ timeout: 5_000 });
      await expect(drawer.getByText("Lakers cap research"), "saved history is visible inside navigation").toBeVisible({ timeout: 10_000 });
      await page.keyboard.press("Escape");
      await expect(drawer, "escape returns from history inspection").toHaveCount(0);
      await expect(page.getByRole("button", { name: "Open navigation" }), "focus returns to open navigation").toBeFocused({ timeout: 5_000 });
    } else {
      const search = page.locator(".dime-sidebar").getByRole("textbox", { name: "Search chats" });
      await search.fill("lakers");
      await expect(page.locator(".dime-sidebar").getByText("Lakers cap research"), "history search finds the saved chat").toBeVisible({ timeout: 10_000 });
      await search.fill("");
    }

    await expect(composer, "the draft survives history inspection").toHaveValue(draft);
    await expect(page.getByLabel("Attached context").getByText("rotations.csv"), "the attachment survives history inspection").toBeVisible();
    const caret = await composer.evaluate(el => ({ start: (el as HTMLTextAreaElement).selectionStart, end: (el as HTMLTextAreaElement).selectionEnd }));
    expect(caret, "the composer selection survives history inspection").toEqual({ start: 6, end: 11 });

    await composer.evaluate(el => (el as HTMLTextAreaElement).setSelectionRange((el as HTMLTextAreaElement).value.length, (el as HTMLTextAreaElement).value.length));
    await composer.press("Enter");

    await expect(page.getByText("playoff focus", { exact: false }).first(), "the user turn renders").toBeVisible({ timeout: 10_000 });
    await expect(composer, "the composer clears after send").toHaveValue("");
    await expect(page.getByText("Boston shot profile").first(), "the streamed answer arrives").toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Copy answer" }), "the stream completes").toBeVisible({ timeout: 20_000 });
    const bodies = backend.streamBodies();
    expect(bodies.length, "exactly one stream request fired").toBe(1);
    expect(bodies[0]).toContain("Where did Boston take its shots");
    expect(bodies[0]).toContain("playoff focus");
    expect(bodies[0], "the attachment travels with the send").toContain("rotations.csv");

    const transcript = page.locator(".conversation").first();
    await transcript.evaluate(el => { el.scrollTop = Math.min(400, el.scrollHeight - el.clientHeight); });
    const readingPosition = await transcript.evaluate(el => el.scrollTop);

    const inspectExhibit = async (title: string) => {
      if (entry.width < 760) {
        const trigger = page.locator(".artifact-header-slot .rail-strip-open");
        await expect(trigger).toBeVisible({ timeout: 10_000 });
        await trigger.click();
        const drawer = page.locator(".rail-drawer");
        await expect(drawer).toBeVisible({ timeout: 5_000 });
        await drawer.locator(".rail-item-main", { hasText: title }).click();
        await expect(drawer).toHaveCount(0, { timeout: 5_000 });
      } else {
        await page.locator(".artifact-rail .rail-item-main", { hasText: title }).first().click();
      }
      await settle(page, 500);
    };

    if (entry.width < 760) {
      await inspectExhibit("Playoff shot mix by zone");
      const backOne = page.getByRole("button", { name: "Back to reading" });
      await expect(backOne, "the first exhibit offers a return").toBeVisible({ timeout: 5_000 });
      await backOne.click();
      await settle(page, 1400);
      const afterFirst = await transcript.evaluate(el => el.scrollTop);
      expect(Math.abs(afterFirst - readingPosition), `reading position restored after the first exhibit (${readingPosition} vs ${afterFirst})`).toBeLessThanOrEqual(2);

      await inspectExhibit("Zone volume detail");
      const backTwo = page.getByRole("button", { name: "Back to reading" });
      await expect(backTwo, "the second exhibit offers a return").toBeVisible({ timeout: 5_000 });
      await backTwo.click();
      await settle(page, 1400);
      const afterSecond = await transcript.evaluate(el => el.scrollTop);
      expect(Math.abs(afterSecond - readingPosition), `reading position restored after the second exhibit (${readingPosition} vs ${afterSecond})`).toBeLessThanOrEqual(2);
    } else {
      const rail = page.locator(".artifact-rail");
      const chartItem = rail.locator(".rail-item-main", { hasText: "Playoff shot mix by zone" }).first();
      await chartItem.click();
      await expect(chartItem, "the first exhibit expands in the rail").toHaveAttribute("aria-expanded", "true");
      const tableItem = rail.locator(".rail-item-main", { hasText: "Zone volume detail" }).first();
      await tableItem.click();
      await expect.poll(async () => page.evaluate(() => {
        const el = document.activeElement;
        return el instanceof HTMLElement && el.hasAttribute("data-artifact-anchor") && (el.textContent ?? "").includes("Zone volume detail");
      }), "the second exhibit jumps focus to its inline evidence").toBe(true);
      await expect(chartItem, "the inline jump never disturbs the rail expansion").toHaveAttribute("aria-expanded", "true");
    }

    const navigate = async (label: string) => {
      if (entry.width < 760) {
        await page.getByRole("button", { name: "Open navigation" }).click();
        await expect(page.locator(".nav-drawer")).toBeVisible({ timeout: 5_000 });
      }
      const nav = page.getByRole("navigation", { name: "Main navigation" });
      const target = nav.getByRole("button", { name: label, exact: true });
      if (!await target.count()) await nav.getByRole("button", { name: "Tools", exact: true }).click();
      await target.click();
    };
    await navigate("Compare");
    await expect(page, "the compare surface is reachable").toHaveURL(/tab=compare|compare/, { timeout: 10_000 });
    await navigate("Ask");
    await expect(page).toHaveURL(new RegExp(`thread=${thread}`), { timeout: 10_000 });
    await expect(page.getByText("Boston shot profile").first(), "the reopened thread restores the answer").toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".conversation").getByText("Zone volume detail").first(), "the reopened thread restores the exhibits").toBeVisible({ timeout: 10_000 });
  });
}
