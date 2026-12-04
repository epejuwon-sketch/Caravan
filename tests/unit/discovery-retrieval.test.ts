import { describe, expect, it, vi } from "vitest";

import {
  createFetcher,
  isPathAllowed,
  parseRobots,
} from "@/modules/discovery/retrieval/fetcher";
import {
  createNodeHttpClient,
  validateHop,
  type HttpClient,
  type HttpGetOptions,
  type Resolver,
} from "@/modules/discovery/retrieval/http-client";
import {
  assertSafeUrl,
  classifyAddress,
  hostMatchesDomain,
  isHostAllowed,
} from "@/modules/discovery/retrieval/url-safety";

const PUBLIC: Resolver = async () => [{ address: "93.184.216.34", family: 4 }];

function options(overrides: Partial<HttpGetOptions> = {}): HttpGetOptions {
  return {
    maxBytes: 100_000,
    timeoutMs: 1_000,
    maxRedirects: 3,
    allowedDomains: ["example.org"],
    userAgent: "CaravanTest/0.1",
    ...overrides,
  };
}

describe("address classification", () => {
  it.each([
    ["127.0.0.1", "loopback"],
    ["10.1.2.3", "private"],
    ["172.20.0.1", "private"],
    ["192.168.1.1", "private"],
    ["169.254.169.254", "link-local"],
    ["100.64.0.1", "cgnat"],
    ["0.0.0.0", "this-network"],
    ["224.0.0.1", "multicast"],
  ])("blocks %s as %s", (address, reason) => {
    expect(classifyAddress(address)).toBe(reason);
  });

  it.each([
    ["::1", "loopback"],
    ["fc00::1", "unique-local"],
    ["fe80::1", "link-local"],
    ["::ffff:127.0.0.1", "loopback"],
  ])("blocks IPv6 %s as %s", (address, reason) => {
    expect(classifyAddress(address)).toBe(reason);
  });

  it("allows a public address", () => {
    expect(classifyAddress("93.184.216.34")).toBeNull();
    expect(classifyAddress("2606:2800:220:1:248:1893:25c8:1946")).toBeNull();
  });
});

describe("URL policy", () => {
  it("accepts an https URL inside the allow-list", () => {
    expect(
      assertSafeUrl("https://grants.example.org/a", { allowedDomains: ["example.org"] })
        .hostname,
    ).toBe("grants.example.org");
  });

  it("refuses plain http", () => {
    expect(() => assertSafeUrl("http://example.org/a")).toThrow(
      RetrievalErrorLike("unsupported_scheme"),
    );
  });

  it("refuses credentials in the URL", () => {
    expect(() => assertSafeUrl("https://user:pass@example.org/")).toThrow(
      RetrievalErrorLike("credentials_in_url"),
    );
  });

  it("refuses a non-default port", () => {
    expect(() => assertSafeUrl("https://example.org:8443/")).toThrow(
      RetrievalErrorLike("unsupported_port"),
    );
  });

  it("refuses a literal private address", () => {
    expect(() => assertSafeUrl("https://169.254.169.254/latest/meta-data/")).toThrow(
      RetrievalErrorLike("blocked_address"),
    );
    expect(() => assertSafeUrl("https://[::1]/")).toThrow(
      RetrievalErrorLike("blocked_address"),
    );
  });

  it("refuses localhost and internal names", () => {
    expect(() => assertSafeUrl("https://localhost/")).toThrow(
      RetrievalErrorLike("blocked_hostname"),
    );
    expect(() => assertSafeUrl("https://metadata.google.internal/")).toThrow(
      RetrievalErrorLike("blocked_hostname"),
    );
  });

  it("refuses a domain outside the allow-list", () => {
    expect(() =>
      assertSafeUrl("https://evil.example.net/", { allowedDomains: ["example.org"] }),
    ).toThrow(RetrievalErrorLike("domain_not_allowed"));
  });

  it("matches subdomains but not look-alike suffixes", () => {
    expect(hostMatchesDomain("grants.example.org", "example.org")).toBe(true);
    expect(hostMatchesDomain("notexample.org", "example.org")).toBe(false);
    expect(isHostAllowed("evil-example.org", ["example.org"])).toBe(false);
  });
});

describe("hop validation", () => {
  it("refuses a hostname that resolves to loopback", async () => {
    await expect(
      validateHop(
        "https://example.org/",
        { allowedDomains: ["example.org"] },
        async () => [{ address: "127.0.0.1", family: 4 }],
      ),
    ).rejects.toMatchObject({ code: "unsafe_url" });
  });

  it("refuses a host that resolves to a public and a private address", async () => {
    await expect(
      validateHop(
        "https://example.org/",
        { allowedDomains: ["example.org"] },
        async () => [
          { address: "93.184.216.34", family: 4 },
          { address: "10.0.0.5", family: 4 },
        ],
      ),
    ).rejects.toMatchObject({ code: "unsafe_url" });
  });

  it("reports a DNS failure", async () => {
    await expect(
      validateHop(
        "https://example.org/",
        { allowedDomains: ["example.org"] },
        async () => {
          throw new Error("ENOTFOUND");
        },
      ),
    ).rejects.toMatchObject({ code: "dns_failure" });
  });

  it("pins the validated address", async () => {
    const hop = await validateHop(
      "https://example.org/a",
      { allowedDomains: ["example.org"] },
      PUBLIC,
    );
    expect(hop.address).toBe("93.184.216.34");
  });
});

describe("redirect handling", () => {
  it("revalidates a redirect target and refuses a metadata address", async () => {
    const calls: string[] = [];
    const client = createNodeHttpClient(PUBLIC, async (hop) => {
      calls.push(hop.url.toString());
      return {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data/" },
        body: "",
      };
    });

    await expect(client.get("https://example.org/", options())).rejects.toMatchObject({
      code: "unsafe_url",
    });
    expect(calls).toEqual(["https://example.org/"]);
  });

  it("refuses a redirect to a domain outside the allow-list", async () => {
    const client = createNodeHttpClient(PUBLIC, async () => ({
      status: 301,
      headers: { location: "https://evil.example.net/" },
      body: "",
    }));

    await expect(client.get("https://example.org/", options())).rejects.toMatchObject({
      code: "unsafe_url",
    });
  });

  it("stops at the redirect limit", async () => {
    const client = createNodeHttpClient(PUBLIC, async () => ({
      status: 302,
      headers: { location: "https://example.org/again" },
      body: "",
    }));

    await expect(
      client.get("https://example.org/", options({ maxRedirects: 2 })),
    ).rejects.toMatchObject({
      code: "too_many_redirects",
    });
  });

  it("returns the final document after an allowed redirect", async () => {
    const client = createNodeHttpClient(PUBLIC, async (hop) => ({
      status: hop.url.pathname === "/final" ? 200 : 302,
      headers:
        hop.url.pathname === "/final" ? {} : { location: "https://example.org/final" },
      body: hop.url.pathname === "/final" ? "<html>ok</html>" : "",
    }));

    const response = await client.get("https://example.org/", options());
    expect(response.status).toBe(200);
    expect(response.finalUrl).toBe("https://example.org/final");
    expect(response.redirects).toHaveLength(1);
  });
});

describe("robots policy", () => {
  it("reads only the rules for all crawlers", () => {
    const rules = parseRobots(`
      User-agent: Googlebot
      Disallow: /google-only
      User-agent: *
      Disallow: /private
      Disallow: /tmp
    `);
    expect(rules.disallow).toEqual(["/private", "/tmp"]);
    expect(isPathAllowed(rules, "/grants")).toBe(true);
    expect(isPathAllowed(rules, "/private/page")).toBe(false);
  });

  it("lets an allow rule of the same length win", () => {
    const rules = parseRobots(`
      User-agent: *
      Disallow: /misc/
      Allow: /misc/logo.png
    `);
    expect(isPathAllowed(rules, "/misc/logo.png")).toBe(true);
    expect(isPathAllowed(rules, "/misc/other.png")).toBe(false);
  });

  it("reads a crawl delay for every crawler", () => {
    const rules = parseRobots(`
      User-agent: *
      Crawl-delay: 10
      Disallow: /admin/
    `);
    expect(rules.crawlDelayMs).toBe(10_000);
  });

  it("ignores a crawl delay declared for another crawler", () => {
    const rules = parseRobots(`
      User-agent: Googlebot
      Crawl-delay: 30
      User-agent: *
      Disallow: /admin/
    `);
    expect(rules.crawlDelayMs).toBeNull();
  });
});

describe("fetcher", () => {
  function fakeClient(
    handler: (url: string) => {
      status: number;
      headers?: Record<string, string>;
      body?: string;
    },
  ): HttpClient {
    return {
      async get(url) {
        const response = handler(url);
        return {
          status: response.status,
          headers: response.headers ?? {},
          body: response.body ?? "",
          finalUrl: url,
          redirects: [],
        };
      },
    };
  }

  it("refuses a robots-disallowed path", async () => {
    const client = fakeClient((url) =>
      url.endsWith("/robots.txt")
        ? { status: 200, body: "User-agent: *\nDisallow: /private" }
        : { status: 200, body: "<html></html>" },
    );
    const fetcher = createFetcher({ client, respectRobots: true });
    await expect(
      fetcher.fetch("https://example.org/private/x", { allowedDomains: ["example.org"] }),
    ).rejects.toMatchObject({
      code: "unsafe_url",
    });
  });

  it("refuses an unsupported content type", async () => {
    const client = fakeClient((url) =>
      url.endsWith("/robots.txt")
        ? { status: 404 }
        : { status: 200, headers: { "content-type": "application/pdf" }, body: "%PDF" },
    );
    const fetcher = createFetcher({ client });
    await expect(
      fetcher.fetch("https://example.org/a.pdf", { allowedDomains: ["example.org"] }),
    ).rejects.toMatchObject({
      code: "unsupported_content_type",
    });
  });

  it("retries a server error with backoff", async () => {
    let calls = 0;
    const client = fakeClient((url) => {
      if (url.endsWith("/robots.txt")) return { status: 404 };
      calls += 1;
      return calls === 1
        ? { status: 503, body: "" }
        : {
            status: 200,
            headers: { "content-type": "text/html" },
            body: "<html>ok</html>",
          };
    });
    const sleep = vi.fn(async () => undefined);
    const fetcher = createFetcher({ client, sleep });

    const result = await fetcher.fetch("https://example.org/grants", {
      allowedDomains: ["example.org"],
    });
    expect(result.status).toBe(200);
    expect(result.attempts).toBe(2);
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it("does not retry a client error", async () => {
    let calls = 0;
    const client = fakeClient((url) => {
      if (url.endsWith("/robots.txt")) return { status: 404 };
      calls += 1;
      return { status: 404, body: "missing" };
    });
    const fetcher = createFetcher({ client, sleep: async () => undefined });
    const result = await fetcher.fetch("https://example.org/missing", {
      allowedDomains: ["example.org"],
    });
    expect(result.status).toBe(404);
    expect(calls).toBe(1);
  });
});

function RetrievalErrorLike(code: string) {
  return expect.objectContaining({ name: "UnsafeUrlError", reason: code });
}
