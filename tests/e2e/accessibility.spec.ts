import { expect, test } from "@playwright/test";

import { listPublicPages } from "../../src/content/pages";

const ROUTES = listPublicPages().map((page) => page.path);

test.describe("document structure", () => {
  test("has landmarks and one h1 on every public route", async ({ page }) => {
    for (const route of ROUTES) {
      await page.goto(route);
      await expect(page.locator("header").first()).toBeVisible();
      await expect(page.getByRole("main")).toHaveCount(1);
      await expect(page.getByRole("contentinfo")).toHaveCount(1);
      await expect(page.locator("h1")).toHaveCount(1);
    }
  });

  test("never skips heading levels", async ({ page }) => {
    for (const route of ["/", "/about", "/how-it-works", "/opportunities", "/contact"]) {
      await page.goto(route);
      const levels = await page
        .locator("h1, h2, h3, h4, h5, h6")
        .evaluateAll((nodes) => nodes.map((node) => Number(node.tagName.slice(1))));

      let previous = 0;
      for (const level of levels) {
        expect(
          level,
          `${route} jumps from h${previous} to h${level}`,
        ).toBeLessThanOrEqual(previous + 1);
        previous = level;
      }
    }
  });

  test("skip link is the first focus stop and becomes visible", async ({ page }) => {
    await page.goto("/");
    await page.keyboard.press("Tab");
    const skip = page.getByRole("link", { name: "Skip to main content" });
    await expect(skip).toBeFocused();
    await expect(skip).toBeVisible();
  });

  test("focus outline is visible on keyboard focus", async ({ page }) => {
    await page.goto("/about");
    const link = page
      .getByRole("navigation", { name: "Primary" })
      .getByRole("link")
      .first();
    await link.focus();
    const outline = await link.evaluate((element) => {
      const style = getComputedStyle(element);
      return { width: style.outlineWidth, style: style.outlineStyle };
    });
    expect(Number.parseFloat(outline.width)).toBeGreaterThan(0);
    expect(outline.style).not.toBe("none");
  });
});

test.describe("forms", () => {
  test("every contact field has a programmatic label", async ({ page }) => {
    await page.goto("/contact");
    const unlabelled = await page.locator("main form").evaluate((form) => {
      const fields = Array.from(form.querySelectorAll("input, select, textarea"));
      return fields
        .filter((field) => {
          const id = field.getAttribute("id");
          if (!id) return true;
          return form.querySelectorAll(`label[for="${id}"]`).length === 0;
        })
        .map(
          (field) => field.getAttribute("name") ?? field.getAttribute("id") ?? "unknown",
        );
    });

    expect(unlabelled).toEqual([]);
  });

  test("validation errors are announced in a live region", async ({ page }) => {
    await page.goto("/contact");
    await page.getByRole("button", { name: "Submit message" }).click();
    await expect(page.locator("main form").getByRole("alert")).toBeVisible();
    await expect(page.getByRole("status")).toHaveCount(1);
  });
});

test.describe("mobile navigation (390x844)", () => {
  test.use({ viewport: { width: 390, height: 844 } });

  test("opens, exposes links, and closes with Escape", async ({ page }) => {
    await page.goto("/");

    const menuButton = page.getByRole("button", { name: "Menu" });
    await expect(menuButton).toBeVisible();
    await expect(page.getByRole("navigation", { name: "Primary" })).toBeHidden();

    await menuButton.click();
    await expect(page.getByRole("button", { name: "Close" })).toHaveAttribute(
      "aria-expanded",
      "true",
    );

    const mobileNav = page.getByRole("navigation", { name: "Mobile primary" });
    await expect(mobileNav).toBeVisible();
    for (const label of [
      "Opportunities",
      "How it works",
      "Who we serve",
      "About",
      "Contact",
    ]) {
      await expect(
        mobileNav.getByRole("link", { name: label, exact: true }),
      ).toBeVisible();
    }

    await page.keyboard.press("Escape");
    await expect(mobileNav).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Menu" })).toBeFocused();
  });

  test("closes after navigating", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("button", { name: "Menu" }).click();
    await page
      .getByRole("navigation", { name: "Mobile primary" })
      .getByRole("link", { name: "About", exact: true })
      .click();

    await expect(page).toHaveURL(/\/about$/);
    await expect(page.getByRole("navigation", { name: "Mobile primary" })).toHaveCount(0);
  });

  test("has no horizontal overflow on public routes", async ({ page }) => {
    for (const route of ["/", "/about", "/opportunities", "/contact", "/for-ngos"]) {
      await page.goto(route);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${route} overflows horizontally`).toBeLessThanOrEqual(1);
    }
  });
});

test.describe("tablet layout (834x1112)", () => {
  test.use({ viewport: { width: 834, height: 1112 } });

  test("uses the mobile menu and keeps content readable", async ({ page }) => {
    await page.goto("/");
    await expect(page.getByRole("button", { name: "Menu" })).toBeVisible();
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });
});
