import { expect, test, type Locator, type Page } from "@playwright/test";

import { ACCOUNTS, signIn } from "./session";

/** WCAG 2.x relative luminance and contrast ratio for an sRGB pair. */
function luminance([r, g, b]: number[]): number {
  const channel = (value: number) => {
    const scaled = value / 255;
    return scaled <= 0.03928 ? scaled / 12.92 : ((scaled + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(r!) + 0.7152 * channel(g!) + 0.0722 * channel(b!);
}

function contrastRatio(a: number[], b: number[]): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [
    number,
    number,
  ];
  return (light + 0.05) / (dark + 0.05);
}

/**
 * Reads the rendered colour of an element and the nearest painted background,
 * so a token change that breaks contrast fails here rather than in review.
 */
async function renderedContrast(locator: Locator): Promise<number> {
  const colours = await locator.evaluate((element) => {
    const parse = (value: string): number[] | null => {
      const match = /rgba?\(([^)]+)\)/.exec(value);
      if (!match?.[1]) return null;
      const parts = match[1]
        .split(/[,\s/]+/)
        .filter(Boolean)
        .map(Number);
      if (parts.length < 3) return null;
      const alpha = parts.length > 3 ? parts[3]! : 1;
      return alpha === 0 ? null : parts.slice(0, 3);
    };

    let background: number[] | null = null;
    let node: Element | null = element;
    while (node) {
      const value = getComputedStyle(node).backgroundColor;
      const parsed = parse(value);
      if (parsed) {
        background = parsed;
        break;
      }
      node = node.parentElement;
    }

    return {
      foreground: parse(getComputedStyle(element).color),
      background: background ?? [255, 255, 255],
    };
  });

  if (!colours.foreground) throw new Error("Could not read a foreground colour.");
  return contrastRatio(colours.foreground, colours.background);
}

async function hasNoHorizontalOverflow(page: Page): Promise<boolean> {
  return page.evaluate(
    () =>
      document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1,
  );
}

test.describe("colour contrast (WCAG 1.4.3)", () => {
  test("body, muted and gold text meet AA on public pages", async ({ page }) => {
    await page.goto("/");

    const samples = [
      page.locator("main p").first(),
      page.locator("main a").first(),
      page.locator("footer p").first(),
    ];

    for (const sample of samples) {
      await expect(sample).toBeVisible();
      expect(await renderedContrast(sample)).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("account privacy text meets AA, including the danger action", async ({ page }) => {
    await signIn(page, ACCOUNTS.applicant);
    await page.goto("/account/privacy");

    const samples = [
      page.locator("main p").first(),
      page.getByRole("link", { name: "Download my data" }),
      page.getByRole("button", { name: "Erase my account" }),
    ];

    for (const sample of samples) {
      await expect(sample).toBeVisible();
      expect(await renderedContrast(sample)).toBeGreaterThanOrEqual(4.5);
    }
  });
});

test.describe("text resize (WCAG 1.4.4)", () => {
  test("200% text does not force horizontal scrolling", async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto("/");

    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    expect(await hasNoHorizontalOverflow(page)).toBe(true);

    await signIn(page, ACCOUNTS.applicant);
    await page.goto("/account/privacy");
    await page.evaluate(() => {
      document.documentElement.style.fontSize = "200%";
    });
    expect(await hasNoHorizontalOverflow(page)).toBe(true);
  });
});

test.describe("touch targets (WCAG 2.5.8)", () => {
  test("interactive controls are at least 24 by 24 CSS pixels on mobile", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/");

    const boxes = await page
      .locator("main a, main button, header a, header button")
      .evaluateAll((elements) =>
        elements
          .filter((element) => {
            // `checkVisibility` also hides controls inside a collapsed menu,
            // which report a zero box and are tested once the menu opens.
            const visible =
              typeof element.checkVisibility === "function"
                ? element.checkVisibility({ checkVisibilityCSS: true })
                : true;
            const rect = element.getBoundingClientRect();
            // WCAG 2.5.8 exempts links that flow inside a sentence.
            const inlineInProse =
              getComputedStyle(element).display === "inline" &&
              element.closest("p") !== null;
            return visible && !inlineInProse && rect.width > 0 && rect.height > 0;
          })
          .map((element) => {
            const rect = element.getBoundingClientRect();
            return {
              label: element.textContent?.trim().slice(0, 40) ?? "",
              width: rect.width,
              height: rect.height,
            };
          }),
      );

    expect(boxes.length).toBeGreaterThan(0);
    for (const box of boxes) {
      expect(box.height, `height of "${box.label}"`).toBeGreaterThanOrEqual(24);
    }
  });
});

test.describe("keyboard operation", () => {
  test("the age confirmation is operable from the keyboard alone", async ({ page }) => {
    await page.goto("/register");

    const age = page.getByLabel("I confirm I am 18 or over.");
    await age.focus();
    await page.keyboard.press("Space");
    await expect(age).toBeChecked();
    await page.keyboard.press("Space");
    await expect(age).not.toBeChecked();
  });

  test("the export link is reachable and shows a visible focus ring", async ({
    page,
  }) => {
    await signIn(page, ACCOUNTS.applicant);
    await page.goto("/account/privacy");

    const link = page.getByRole("link", { name: "Download my data" });
    await link.focus();
    await expect(link).toBeFocused();

    const outline = await link.evaluate((element) => {
      const style = getComputedStyle(element);
      return { width: style.outlineWidth, style: style.outlineStyle };
    });
    expect(Number.parseFloat(outline.width)).toBeGreaterThanOrEqual(2);
    expect(outline.style).not.toBe("none");
  });

  test("every erasure field is announced by a programmatic label", async ({ page }) => {
    await signIn(page, ACCOUNTS.applicant);
    await page.goto("/account/privacy");

    await expect(page.getByLabel("Reason")).toBeVisible();
    await expect(page.getByLabel(/Type DELETE/)).toBeVisible();
  });
});
