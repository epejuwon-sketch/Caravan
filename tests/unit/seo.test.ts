import { afterEach, describe, expect, it } from "vitest";

import robots from "@/app/robots";
import sitemap from "@/app/sitemap";
import { listPublicPages } from "@/content/pages";
import { resetEnvCache } from "@/modules/config/env";
import { absoluteUrl, pageMetadata, siteUrl } from "@/lib/seo";

const originalAppUrl = process.env.APP_URL;

afterEach(() => {
  if (originalAppUrl === undefined) delete process.env.APP_URL;
  else process.env.APP_URL = originalAppUrl;
  resetEnvCache();
});

describe("siteUrl", () => {
  it("reads the configured base URL", () => {
    expect(siteUrl()).toBe("http://localhost:3000");
  });

  it("removes a trailing slash instead of doubling it", () => {
    process.env.APP_URL = "https://caravan.example/";
    resetEnvCache();
    expect(siteUrl()).toBe("https://caravan.example");
    expect(absoluteUrl("/about")).toBe("https://caravan.example/about");
  });
});

describe("pageMetadata", () => {
  it("builds a canonical path, absolute Open Graph URL and Twitter card", () => {
    const metadata = pageMetadata({
      title: "About CARAVAN",
      description: "Why CARAVAN exists.",
      path: "/about",
    });

    expect(metadata.title).toBe("About CARAVAN");
    expect(metadata.description).toBe("Why CARAVAN exists.");
    expect(metadata.alternates?.canonical).toBe("/about");
    expect(metadata.openGraph?.url).toBe("http://localhost:3000/about");
    expect(metadata.openGraph?.siteName).toBe("CARAVAN");
    const twitter = metadata.twitter as { card?: string } | undefined;
    expect(twitter?.card).toBe("summary_large_image");
    expect(metadata.robots).toBeUndefined();
  });

  it("marks operational pages noindex when asked", () => {
    const metadata = pageMetadata({
      title: "Status",
      description: "Operational status.",
      path: "/status",
      noindex: true,
    });

    expect(metadata.robots).toEqual({ index: false, follow: false });
  });
});

describe("sitemap", () => {
  it("lists every public page with an absolute URL", () => {
    const entries = sitemap();
    const pages = listPublicPages();

    expect(entries).toHaveLength(pages.length);
    for (const entry of entries) {
      expect(entry.url.startsWith("http://localhost:3000/")).toBe(true);
    }

    const urls = new Set(entries.map((entry) => entry.url));
    for (const page of pages) {
      expect(urls.has(absoluteUrl(page.path))).toBe(true);
    }
  });

  it("excludes operational routes", () => {
    const urls = sitemap().map((entry) => entry.url);
    expect(urls.some((url) => url.endsWith("/status"))).toBe(false);
    expect(urls.some((url) => url.includes("/api/"))).toBe(false);
  });
});

describe("robots", () => {
  it("allows public pages and blocks operational routes", () => {
    const result = robots();
    const rules = Array.isArray(result.rules) ? result.rules : [result.rules];
    const disallow = rules.flatMap((rule) =>
      Array.isArray(rule.disallow) ? rule.disallow : rule.disallow ? [rule.disallow] : [],
    );

    expect(rules[0]?.allow).toBe("/");
    expect(disallow).toContain("/api/");
    expect(disallow).toContain("/status");
    expect(disallow).toContain("/admin");
    expect(result.sitemap).toBe("http://localhost:3000/sitemap.xml");
  });
});
