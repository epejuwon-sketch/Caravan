import { expect, test } from "@playwright/test";

/**
 * Responsive checks at the seven widths the programme must support.
 *
 * The assertion is deliberately mechanical: no page may be wider than the
 * viewport, and the primary heading must be visible. Both are cheap and both
 * catch the failures that matter most on a phone, which is where most Nigerian
 * traffic arrives.
 */
const WIDTHS = [360, 390, 430, 768, 1024, 1280, 1440] as const;

const PAGES = [
  "/",
  "/opportunities",
  "/how-it-works",
  "/pricing",
  "/who-we-serve",
  "/login",
  "/register",
] as const;

for (const width of WIDTHS) {
  test.describe(`${width}px`, () => {
    test.use({ viewport: { width, height: 900 } });

    for (const path of PAGES) {
      test(`${path} fits without horizontal scrolling`, async ({ page }) => {
        const response = await page.goto(path);
        expect(response?.status()).toBeLessThan(400);

        const heading = page.locator("h1").first();
        await expect(heading).toBeVisible();
        await expect(heading).not.toBeEmpty();

        const overflow = await page.evaluate(() => {
          const doc = document.documentElement;
          return { scroll: doc.scrollWidth, viewport: window.innerWidth };
        });
        expect(
          overflow.scroll,
          `${path} is ${overflow.scroll}px wide in a ${overflow.viewport}px viewport`,
        ).toBeLessThanOrEqual(overflow.viewport + 1);
      });
    }
  });
}
