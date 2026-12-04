import { expect, test, type Page } from "@playwright/test";

/**
 * Carry-forward defect §3.1: the financial-instrument filter was never
 * exercised in a browser. These tests drive the real page against the real
 * database, so they also prove the filter reaches SQL rather than only the UI.
 *
 * Requires the labelled fixtures created by `scripts/e2e-fixtures.ts` in the
 * database the server is pointed at. Fixture titles all start "E2E Fixture".
 */

const FIXTURE = "E2E Fixture";

const EXPECTED: Record<string, string> = {
  grant: "E2E Fixture Grant for Community Enterprises",
  loan: "E2E Fixture Working Capital Loan",
  equity_investment: "E2E Fixture Equity Investment Programme",
};

const FIXTURE_TITLES = Object.values(EXPECTED);

async function visibleFixtureTitles(page: Page): Promise<string[]> {
  const headings = page.locator("h2, h3");
  const texts = await headings.allInnerTexts();
  return texts.filter((text) => text.includes(FIXTURE)).map((text) => text.trim());
}

test.describe("catalogue instrument filter", () => {
  test.beforeEach(async ({ page }) => {
    await page.goto("/opportunities");
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("lists the fixtures when no filter is applied", async ({ page }) => {
    const titles = await visibleFixtureTitles(page);
    for (const expected of FIXTURE_TITLES) {
      expect(titles.join(" | ")).toContain(expected);
    }
  });

  test("filters to a single instrument through the form", async ({ page }) => {
    await page.getByLabel("What you receive").selectOption("loan");
    await page.getByRole("button", { name: "Apply filters" }).click();

    await expect(page).toHaveURL(/instrument=loan/);
    await expect
      .poll(async () => (await visibleFixtureTitles(page)).join(" | "))
      .toContain(EXPECTED.loan!);
    expect((await visibleFixtureTitles(page)).join(" | ")).not.toContain(EXPECTED.grant!);
    expect((await visibleFixtureTitles(page)).join(" | ")).not.toContain(
      EXPECTED.equity_investment!,
    );
  });

  test("honours a filter supplied directly in the URL", async ({ page }) => {
    await page.goto("/opportunities?instrument=equity_investment");
    const titles = (await visibleFixtureTitles(page)).join(" | ");
    expect(titles).toContain(EXPECTED.equity_investment!);
    expect(titles).not.toContain(EXPECTED.loan!);
  });

  test("combines an instrument with a keyword", async ({ page }) => {
    await page.goto("/opportunities?instrument=loan&q=Working");
    const titles = (await visibleFixtureTitles(page)).join(" | ");
    expect(titles).toContain(EXPECTED.loan!);
    expect(titles).not.toContain(EXPECTED.grant!);
  });

  test("shows a real empty state instead of falling back to everything", async ({
    page,
  }) => {
    await page.goto("/opportunities?instrument=prize");
    const titles = await visibleFixtureTitles(page);
    expect(titles).toHaveLength(0);
    await expect(
      page
        .getByText("Nothing matches the filters you selected.", { exact: false })
        .first(),
    ).toBeVisible();
  });

  test("clears the filter and restores the full list", async ({ page }) => {
    await page.goto("/opportunities?instrument=loan");
    await page.getByRole("link", { name: "Clear filters" }).click();
    await expect(page).toHaveURL(/\/opportunities$/);
    const titles = (await visibleFixtureTitles(page)).join(" | ");
    expect(titles).toContain(EXPECTED.grant!);
    expect(titles).toContain(EXPECTED.loan!);
  });

  test("the filter is operable by keyboard alone", async ({ page }) => {
    await page.getByLabel("What you receive").focus();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("Enter");
    const submit = page.getByRole("button", { name: "Apply filters" });
    await submit.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/instrument=/);
  });

  test("stays usable at a narrow mobile viewport", async ({ page }) => {
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto("/opportunities?instrument=grant");
    await expect(page.getByLabel("What you receive")).toBeVisible();
    await expect(page.getByRole("button", { name: "Apply filters" })).toBeVisible();
    const titles = (await visibleFixtureTitles(page)).join(" | ");
    expect(titles).toContain(EXPECTED.grant!);
  });
});
