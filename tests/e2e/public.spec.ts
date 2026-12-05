import { expect, test } from "@playwright/test";

import { APPLICANT_TYPES } from "../../src/content/applicant-types";
import { listPublicPages } from "../../src/content/pages";

const PUBLIC_ROUTES = listPublicPages().map((page) => page.path);

test.describe("public routes", () => {
  test("every public route renders with one h1 and a unique title", async ({ page }) => {
    const titles = new Map<string, string>();

    for (const route of PUBLIC_ROUTES) {
      const response = await page.goto(route);
      expect(response?.status(), `${route} should return 200`).toBe(200);

      await expect(page.locator("h1")).toHaveCount(1);

      const title = await page.title();
      expect(title.length, `${route} needs a title`).toBeGreaterThan(10);
      expect(titles.has(title), `${route} reuses the title "${title}"`).toBe(false);
      titles.set(title, route);
    }
  });

  test("unknown routes return a real 404 page with recovery links", async ({ page }) => {
    const response = await page.goto("/this-route-does-not-exist");
    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { name: "Page not found" })).toBeVisible();
    await expect(
      page.getByRole("main").getByRole("link", { name: "Opportunities" }),
    ).toBeVisible();
  });

  test("every internal link on the public pages resolves", async ({ page, request }) => {
    const hrefs = new Set<string>();

    for (const route of ["/", "/who-we-serve", "/about", "/how-it-works", "/contact"]) {
      await page.goto(route);
      const found = await page
        .locator('a[href^="/"]')
        .evaluateAll((anchors) =>
          anchors.map((anchor) => anchor.getAttribute("href") ?? ""),
        );
      for (const href of found) {
        if (href.startsWith("/")) hrefs.add(href.split("#")[0] ?? href);
      }
    }

    expect(hrefs.size).toBeGreaterThan(10);
    for (const href of hrefs) {
      const response = await request.get(href);
      expect(response.status(), `${href} should resolve`).toBeLessThan(400);
    }
  });
});

test.describe("SEO", () => {
  test("pages carry canonical, Open Graph and Twitter metadata", async ({ page }) => {
    for (const route of ["/", "/about", "/opportunities", "/contact"]) {
      await page.goto(route);
      const canonical = page.locator('link[rel="canonical"]');
      await expect(canonical).toHaveCount(1);
      const href = await canonical.getAttribute("href");
      expect(href, `${route} canonical`).toBeTruthy();
      expect(new URL(href ?? "").pathname).toBe(route);

      await expect(page.locator('meta[property="og:title"]')).toHaveCount(1);
      await expect(page.locator('meta[property="og:image"]')).toHaveCount(1);
      await expect(page.locator('meta[name="twitter:card"]')).toHaveCount(1);
      await expect(page.locator('meta[name="description"]')).toHaveCount(1);
    }
  });

  test("sitemap lists public routes and excludes operational ones", async ({
    request,
  }) => {
    const response = await request.get("/sitemap.xml");
    expect(response.status()).toBe(200);
    const xml = await response.text();

    for (const route of PUBLIC_ROUTES) {
      expect(xml, `${route} missing from sitemap`).toContain(route);
    }
    expect(xml).not.toContain("/status");
    expect(xml).not.toContain("/api/");
  });

  test("robots blocks private routes and points to the sitemap", async ({ request }) => {
    const response = await request.get("/robots.txt");
    expect(response.status()).toBe(200);
    const text = await response.text();

    expect(text).toContain("Disallow: /api/");
    expect(text).toContain("Disallow: /status");
    expect(text).toContain("Sitemap:");
  });

  test("the status page is not indexable", async ({ page }) => {
    await page.goto("/status");
    await expect(page.locator('meta[name="robots"]')).toHaveAttribute(
      "content",
      /noindex/,
    );
  });
});

test.describe("opportunity empty state", () => {
  test("shows no invented records in the published catalogue", async ({ page }) => {
    await page.goto("/opportunities");

    const text = await page.locator("main").innerText();
    if (!text.includes("E2E Fixture")) {
      await expect(
        page.getByRole("heading", { name: "No verified opportunities published yet" }),
      ).toBeVisible();
      await expect(page.getByText(/0 verified opportunities/)).toBeVisible();
      await expect(page.getByText("No sample opportunities")).toBeVisible();
      await expect(page.getByRole("button", { name: "Apply filters" })).toBeVisible();
      expect(text).not.toMatch(/₦\s?\d/);
      expect(text).not.toMatch(/deadline:\s?\d/i);
      return;
    }

    // The fixture database is seeded, so the catalogue is not empty. Every
    // record it lists must still be a labelled fixture and nothing else.
    const hrefs = await page
      .locator('main a[href^="/opportunities/"]')
      .evaluateAll((nodes) => nodes.map((node) => node.getAttribute("href")));
    expect(hrefs.length).toBeGreaterThan(0);
    for (const href of hrefs) expect(href).toContain("e2e-fixture");
  });

  test("category filters render an honest category empty state", async ({ page }) => {
    await page.goto("/opportunities?category=grants");

    await expect(page.getByRole("heading", { level: 1, name: "Grants" })).toBeVisible();
    await expect(
      page.getByRole("heading", {
        name: "No verified opportunities match these filters",
      }),
    ).toBeVisible();
    await expect(page.getByRole("heading", { name: "About Grants" })).toBeVisible();
  });

  test("an unknown opportunity slug returns a real 404 page", async ({ page }) => {
    const response = await page.goto("/opportunities/not-a-real-programme");

    expect(response?.status()).toBe(404);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  });

  test("filters round-trip through the URL without inventing records", async ({
    page,
  }) => {
    await page.goto("/opportunities");

    await page.getByLabel("Search").fill("health");
    await page.getByRole("button", { name: "Apply filters" }).click();

    await expect(page).toHaveURL(/q=health/);
    await expect(page.getByLabel("Search")).toHaveValue("health");
    await expect(
      page.getByRole("heading", {
        name: "No verified opportunities match these filters",
      }),
    ).toBeVisible();
  });

  test("every applicant pathway renders its own content", async ({ page }) => {
    for (const applicant of APPLICANT_TYPES) {
      await page.goto(applicant.route);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(applicant.title);
      await expect(page.getByText("Eligibility is decided by the funder")).toBeVisible();
    }
  });
});

test.describe("contact form", () => {
  test("shows inline errors and never claims a message was sent", async ({ page }) => {
    await page.goto("/contact");

    await expect(
      page.getByText("Delivery is not connected in this build", { exact: true }),
    ).toBeVisible();

    await page.getByRole("button", { name: "Submit message" }).click();
    await expect(page.locator("main form").getByRole("alert")).toContainText(
      "Check the highlighted fields",
    );
    await expect(page.getByText("Enter your name")).toBeVisible();

    await page.getByLabel("Name").fill("Ada Lovelace");
    await page.getByLabel("Email").fill("not-an-email");
    await page.getByLabel("Subject").selectOption("general");
    await page
      .getByLabel("Message", { exact: true })
      .fill("I would like to know when the catalogue opens in Abuja.");
    await page.getByLabel(/I agree/).check();
    await page.getByRole("button", { name: "Submit message" }).click();
    await expect(page.getByText("Enter a valid email address.")).toBeVisible();

    await page.getByLabel("Email").fill("ada@example.com");
    await page.getByRole("button", { name: "Submit message" }).click();

    await expect(
      page.getByText("Not sent — delivery is not connected yet."),
    ).toBeVisible();
    await expect(
      page.getByRole("status").getByText(/Nothing was sent or stored/),
    ).toBeVisible();
    await expect(
      page.getByText(/thank you|message sent|we will be in touch/i),
    ).toHaveCount(0);
  });
});

test.describe("registration gate", () => {
  test("refuses to create an account without the adult confirmation", async ({
    page,
  }) => {
    await page.goto("/register");

    const age = page.getByLabel("I confirm I am 18 or over.");
    await expect(age).toBeVisible();
    await expect(age).not.toBeChecked();

    // The checkbox is a real constraint, not decoration.
    const validity = await age.evaluate(
      (element) => (element as HTMLInputElement).validity.valueMissing,
    );
    expect(validity).toBe(true);
  });
});

test.describe("legal drafts", () => {
  test("each legal page is labelled as a preliminary draft", async ({ page }) => {
    for (const route of ["/privacy", "/terms", "/cookies"]) {
      await page.goto(route);
      await expect(
        page.getByText("Preliminary draft — requires legal review"),
      ).toBeVisible();
      await expect(page.getByText(/Draft date: \d{4}-\d{2}-\d{2}/)).toBeVisible();
    }
  });
});
