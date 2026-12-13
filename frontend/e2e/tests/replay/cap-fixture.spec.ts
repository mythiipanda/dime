import { evidenceShot, expect, installBackendStub, installTheme, settle, screenshotsEnabled, test, type ThemeName } from "../../support/harness";

const matrix: { name: string; width: number; height: number; theme: ThemeName }[] = [
  { name: "desktop-light", width: 1440, height: 900, theme: "light" },
  { name: "mobile-dark", width: 390, height: 844, theme: "dark" },
];

for (const entry of matrix) {
  test(`cap fixture grid renders ${entry.name}`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width: entry.width, height: entry.height });
    await installTheme(page, entry.theme);
    await installBackendStub(page);
    await page.goto("/?tab=cap&fixture=cap");
    await expect(page.getByRole("button", { name: "Team, Boston Celtics", exact: true })).toContainText("Boston Celtics");
    await expect(page.getByRole("group", { name: /payroll compared with cap thresholds/i })).toBeVisible();
    await expect(page.getByText("Jayson Tatum")).toBeVisible();
    if (entry.width > 400) {
      await expect(page.getByRole("button", { name: "Sign a free agent", exact: true })).toBeVisible();
      await expect(page.getByLabel("Player", { exact: true })).toHaveCount(0);
    }
    await expect(page.getByText(/fetched Nov 20, 2026/)).toBeVisible();
    await settle(page);
    await evidenceShot(page, testInfo, "cap-fixture");
    if (screenshotsEnabled()) await expect(page).toHaveScreenshot(`cap-fixture-${entry.name}.png`);
  });
}

test("cap grid pins money rhythm and interactive typography", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "dark");
  await installBackendStub(page);
  await page.goto("/?tab=cap&fixture=cap");
  await expect(page.getByText("Jayson Tatum")).toBeVisible();
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  const measurement = await page.evaluate(() => {
    const row = [...document.querySelectorAll("tbody tr")].find((entry) =>
      entry.textContent?.includes("Jayson Tatum"),
    );
    const cells = [...(row?.querySelectorAll("td") ?? [])].slice(1, 6);
    const leafMoney = (cell: Element) =>
      [...cell.querySelectorAll("span")].find(
        (span) => span.children.length === 0 && /^\$\d/.test(span.textContent?.trim() ?? ""),
      );
    const money = cells.map((cell) => {
      const value = leafMoney(cell);
      const box = value?.getBoundingClientRect();
      const style = value ? getComputedStyle(value) : null;
      return {
        top: box?.top ?? 0,
        fontWeight: style?.fontWeight,
        color: style?.color,
        fontSize: style?.fontSize,
        lineHeight: style?.lineHeight,
        interactive: !!cell.querySelector("button"),
      };
    });
    const rows = [...document.querySelectorAll('[aria-label="Cap sheet season grid"] tbody tr')];
    const columns = new Map<number, number[]>();
    for (const entry of rows) {
      [...entry.querySelectorAll("td")].slice(1).forEach((cell, column) => {
        const value = [...cell.querySelectorAll("span")].find((span) =>
          span.children.length === 0 && (/^\$/.test(span.textContent?.trim() ?? "") || span.textContent?.trim() === "–"),
        );
        if (!value) return;
        columns.set(column, [...(columns.get(column) ?? []), value.getBoundingClientRect().right]);
      });
    }
    const rowHeights = rows.map((entry) => entry.getBoundingClientRect().height);
    const grid = document.querySelector('[aria-label="Cap sheet season grid"]');
    return {
      money,
      rowSpread: Math.max(...rowHeights) - Math.min(...rowHeights),
      moneySpread: Math.max(...money.map((entry) => entry.top)) - Math.min(...money.map((entry) => entry.top)),
      numericEdgeSpread: Math.max(...[...columns.values()].map((rights) => Math.max(...rights) - Math.min(...rights))),
      tableInset: (grid?.clientWidth ?? 0) - (grid?.querySelector("table")?.getBoundingClientRect().width ?? 0),
    };
  });
  expect(measurement.moneySpread).toBeLessThanOrEqual(0.5);
  expect(measurement.rowSpread).toBeLessThanOrEqual(1.5);
  expect(measurement.numericEdgeSpread).toBeLessThanOrEqual(0.5);
  expect(Math.abs(measurement.tableInset)).toBeLessThanOrEqual(1);
  const interactive = measurement.money.find((entry) => entry.interactive);
  const staticMoney = measurement.money.find((entry) => !entry.interactive);
  expect(interactive?.fontWeight).toBe(staticMoney?.fontWeight);
  expect(interactive?.color).toBe(staticMoney?.color);
  expect(interactive?.fontSize).toBe(staticMoney?.fontSize);
  expect(interactive?.lineHeight).toBe(staticMoney?.lineHeight);
  const marginColor = await page.getByText("$2.4M room", { exact: true }).evaluate((element) => {
    const probe = document.createElement("span");
    probe.style.color = "var(--orange)";
    document.body.appendChild(probe);
    const reference = getComputedStyle(probe).color;
    probe.remove();
    return { actual: getComputedStyle(element).color, reference };
  });
  expect(marginColor.actual).toBe(marginColor.reference);
});

for (const width of [390, 1440]) {
  test(`team switcher contains a long team name at ${width}px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await installTheme(page, width === 390 ? "dark" : "light");
    await installBackendStub(page);
    await page.goto("/?tab=cap&fixture=cap");
    const trigger = page.locator("#cap-team");
    await trigger.press("ArrowDown");
    await page.getByRole("option", { name: /Portland Trail Blazers/ }).press("Enter");
    await expect(trigger).toContainText("Portland Trail Blazers");
    const measurement = await trigger.evaluate((button) => {
      const box = button.getBoundingClientRect();
      const focusStyle = getComputedStyle(button);
      return {
        right: box.right,
        viewportWidth: document.documentElement.clientWidth,
        pageScrollWidth: document.documentElement.scrollWidth,
        focusVisible: button.matches(":focus-visible"),
        outlineWidth: focusStyle.outlineWidth,
        outlineStyle: focusStyle.outlineStyle,
      };
    });
    expect(measurement.right).toBeLessThanOrEqual(measurement.viewportWidth);
    expect(measurement.pageScrollWidth).toBeLessThanOrEqual(measurement.viewportWidth + 1);
    expect(measurement.focusVisible).toBe(true);
    expect(measurement.outlineStyle).not.toBe("none");
    expect(measurement.outlineWidth).not.toBe("0px");
  });
}

test("cap fixture scenario interactions reprice and explain payroll", async ({ page }, testInfo) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "light");
  await installBackendStub(page);
  await page.goto("/?tab=cap&fixture=cap");
  await expect(page.getByText("Jayson Tatum")).toBeVisible();
  await page.locator("button[title^='player option']").first().click();
  await expect(page.getByText(/decline Jayson Tatum/)).toBeVisible();
  await expect(page.getByText(/Evaluation season 2028-29/)).toBeVisible();
  await page.getByRole("button", { name: "Payroll math for 2027-28" }).click();
  await expect(page.getByRole("dialog")).toContainText("Roster payroll");
  await expect(page.getByRole("dialog")).toContainText("Dead money");
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: "Sign a free agent", exact: true }).click();
  await page.getByLabel("Player", { exact: true }).fill("Harness Signing");
  await page.getByLabel("Salary ($M per year)", { exact: true }).fill("1.5");
  await page.getByRole("button", { name: "Add signing", exact: true }).click();
  await expect(page.getByText(/sign Harness Signing/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Share scenario", exact: true })).toBeVisible();
  await settle(page);
  await evidenceShot(page, testInfo, "cap-scenario");
});

test("cap fixture player row menu adds a waiver", async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await installTheme(page, "light");
  await installBackendStub(page);
  await page.goto("/?tab=cap&fixture=cap");
  await expect(page.getByText("Jayson Tatum")).toBeVisible();
  await page.getByText("Jayson Tatum").hover();
  await page.getByRole("button", { name: "Actions for Jayson Tatum" }).click();
  await page.getByRole("button", { name: "Waive", exact: true }).click();
  await expect(page.getByText(/waive Jayson Tatum/)).toBeVisible();
  await expect(page.getByText("1 move")).toBeVisible();
});

for (const width of [1440, 320]) {
  test(`option toggle accessible action copy is state-aware at ${width}px`, async ({ page }, testInfo) => {
    await page.setViewportSize({ width, height: width === 320 ? 844 : 900 });
    await installTheme(page, "light");
    await installBackendStub(page);
    await page.goto("/?tab=cap&fixture=cap");
    await expect(page.getByText("Jayson Tatum")).toBeVisible();
    const decline = page.getByRole("button", {
      name: /player option for Jayson Tatum in 2028-29: mark declined in the scenario/,
    });
    await expect(decline).toBeVisible();
    await settle(page);
    await evidenceShot(page, testInfo, "option-before");
    await decline.click();
    await expect(page.getByRole("button", {
      name: /player option for Jayson Tatum in 2028-29: clear the decline from the scenario/,
    })).toBeVisible();
    await expect(page.getByText(/decline Jayson Tatum/)).toBeVisible();
    await settle(page);
    await evidenceShot(page, testInfo, "option-after", width === 320);
    if (width === 320) {
      await page.getByText(/Evaluation season 2028-29/).scrollIntoViewIfNeeded();
      await settle(page);
      await evidenceShot(page, testInfo, "option-after-scenario", true);
    }
  });
}
