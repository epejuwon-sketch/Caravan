import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { GET, POST } from "@/app/api/contact/route";

// These tests address callers by X-Forwarded-For, which the route only reads
// behind a trusted proxy.
const originalTrust = process.env.TRUST_PROXY_HEADERS;
beforeAll(() => {
  process.env.TRUST_PROXY_HEADERS = "true";
});
afterAll(() => {
  if (originalTrust === undefined) delete process.env.TRUST_PROXY_HEADERS;
  else process.env.TRUST_PROXY_HEADERS = originalTrust;
});

const VALID = {
  name: "Ada Lovelace",
  email: "ada@example.com",
  subject: "general",
  message: "I would like to know when the catalogue opens in Abuja.",
  consent: true,
};

interface FailureBody {
  ok: false;
  error: {
    code: string;
    message: string;
    requestId: string;
    details?: { fields?: Record<string, string[]> };
  };
}

let ipCounter = 0;

function nextIp(): string {
  ipCounter += 1;
  return `203.0.113.${ipCounter}`;
}

function post(body: unknown, options: { ip?: string; origin?: string } = {}): Request {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-forwarded-for": options.ip ?? nextIp(),
    host: "localhost:3000",
  };
  if (options.origin !== undefined) headers.origin = options.origin;

  return new Request("http://localhost:3000/api/contact", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

describe("POST /api/contact", () => {
  it("never reports a successful send while delivery is unconfigured", async () => {
    const response = await POST(post(VALID));
    const body = (await response.json()) as FailureBody;

    expect(response.status).toBe(503);
    expect(body.ok).toBe(false);
    expect(body.error.code).toBe("NOT_CONFIGURED");
    expect(body.error.message).toContain("Nothing was sent or stored");
    expect(body.error.requestId).toBeTruthy();
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("does not echo the message or email address back", async () => {
    const response = await POST(post(VALID));
    const text = await response.text();

    expect(text).not.toContain(VALID.email);
    expect(text).not.toContain(VALID.message);
  });

  it("rejects an invalid email with a field error", async () => {
    const response = await POST(post({ ...VALID, email: "nope" }));
    const body = (await response.json()) as FailureBody;

    expect(response.status).toBe(400);
    expect(body.error.code).toBe("BAD_REQUEST");
    expect(body.error.details?.fields?.email?.[0]).toBe("Enter a valid email address.");
  });

  it("rejects missing fields", async () => {
    const response = await POST(post({}));
    const body = (await response.json()) as FailureBody;

    expect(response.status).toBe(400);
    const fields = body.error.details?.fields ?? {};
    expect(Object.keys(fields)).toEqual(
      expect.arrayContaining(["name", "email", "subject", "message", "consent"]),
    );
  });

  it("rejects an over-long message", async () => {
    const response = await POST(post({ ...VALID, message: "a".repeat(2001) }));
    expect(response.status).toBe(400);
  });

  it("rejects a body larger than the limit", async () => {
    const response = await POST(post("x".repeat(20_000)));
    expect(response.status).toBe(413);
  });

  it("rejects a non-JSON content type", async () => {
    const request = new Request("http://localhost:3000/api/contact", {
      method: "POST",
      headers: { "content-type": "text/plain", "x-forwarded-for": nextIp() },
      body: "hello",
    });
    const response = await POST(request);
    expect(response.status).toBe(400);
  });

  it("rejects malformed JSON", async () => {
    const response = await POST(post("{not json"));
    expect(response.status).toBe(400);
  });

  it("rejects a cross-origin submission", async () => {
    const response = await POST(
      post(VALID, { origin: "https://attacker.example", ip: nextIp() }),
    );
    expect(response.status).toBe(403);
  });

  it("accepts a same-origin submission", async () => {
    const response = await POST(
      post(VALID, { origin: "http://localhost:3000", ip: nextIp() }),
    );
    expect(response.status).toBe(503);
  });

  it("rejects a filled honeypot", async () => {
    const response = await POST(post({ ...VALID, company: "spam" }, { ip: nextIp() }));
    expect(response.status).toBe(400);
  });

  it("rate limits repeated submissions from one address", async () => {
    const ip = "198.51.100.42";
    const statuses: number[] = [];

    for (let attempt = 0; attempt < 6; attempt += 1) {
      const response = await POST(post(VALID, { ip }));
      statuses.push(response.status);
      if (response.status === 429) {
        expect(response.headers.get("retry-after")).toBeTruthy();
      }
    }

    expect(statuses.slice(0, 5).every((status) => status === 503)).toBe(true);
    expect(statuses[5]).toBe(429);
  });

  it("answers GET with 405 and an Allow header", async () => {
    const response = GET();
    expect(response.status).toBe(405);
    expect(response.headers.get("allow")).toBe("POST");
  });
});
