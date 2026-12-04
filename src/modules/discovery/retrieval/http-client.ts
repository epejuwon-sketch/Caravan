import "server-only";

import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { lookup as dnsLookup } from "node:dns/promises";
import type { IncomingHttpHeaders } from "node:http";

import {
  assertResolvedAddressesArePublic,
  assertSafeUrl,
  UnsafeUrlError,
  type ResolvedAddress,
} from "./url-safety";

/**
 * The only component that opens a socket.
 *
 * Every hop is validated, every hostname is resolved and every resolved
 * address is checked before a connection is made. The connection is then
 * pinned to the validated address while TLS still validates the certificate
 * against the hostname, which closes the gap between "the DNS answer we
 * checked" and "the address we connect to".
 */

export type RetrievalErrorCode =
  | "unsafe_url"
  | "dns_failure"
  | "timeout"
  | "too_many_redirects"
  | "response_too_large"
  | "network_error"
  | "unsupported_content_type";

export class RetrievalError extends Error {
  readonly code: RetrievalErrorCode;
  readonly url: string | null;

  constructor(code: RetrievalErrorCode, message: string, url: string | null = null) {
    super(message);
    this.name = "RetrievalError";
    this.code = code;
    this.url = url;
  }
}

export interface HttpResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
  readonly finalUrl: string;
  readonly redirects: readonly string[];
}

export interface HttpGetOptions {
  readonly maxBytes: number;
  readonly timeoutMs: number;
  readonly maxRedirects: number;
  readonly allowedDomains: readonly string[];
  readonly allowHttp?: boolean;
  readonly userAgent: string;
}

export type Resolver = (hostname: string) => Promise<readonly ResolvedAddress[]>;

export interface HttpClient {
  get(url: string, options: HttpGetOptions): Promise<HttpResponse>;
}

export interface ValidatedHop {
  readonly url: URL;
  readonly address: string;
  readonly family: number;
}

export async function defaultResolver(
  hostname: string,
): Promise<readonly ResolvedAddress[]> {
  const results = await dnsLookup(hostname, { all: true, verbatim: true });
  return results.map((entry) => ({ address: entry.address, family: entry.family }));
}

/**
 * Validates one request target and returns the address to connect to. This is
 * the decision point for SSRF: the scheme, port, credentials, allow-list,
 * hostname and every resolved address are checked here.
 */
export async function validateHop(
  rawUrl: string,
  options: Pick<HttpGetOptions, "allowedDomains" | "allowHttp">,
  resolve: Resolver,
): Promise<ValidatedHop> {
  let url: URL;
  try {
    url = assertSafeUrl(rawUrl, {
      allowedDomains: options.allowedDomains,
      allowHttp: options.allowHttp ?? false,
    });
  } catch (error) {
    if (error instanceof UnsafeUrlError) {
      throw new RetrievalError("unsafe_url", error.message, rawUrl);
    }
    throw error;
  }

  let addresses: readonly ResolvedAddress[];
  try {
    addresses = await resolve(url.hostname);
  } catch {
    throw new RetrievalError(
      "dns_failure",
      "The hostname could not be resolved.",
      rawUrl,
    );
  }

  try {
    assertResolvedAddressesArePublic(addresses);
  } catch (error) {
    if (error instanceof UnsafeUrlError) {
      throw new RetrievalError("unsafe_url", error.message, rawUrl);
    }
    throw error;
  }

  const chosen = addresses[0]!;
  return { url, address: chosen.address, family: chosen.family };
}

function headerRecord(headers: IncomingHttpHeaders): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(headers)) {
    if (typeof value === "string") out[key.toLowerCase()] = value;
    else if (Array.isArray(value)) out[key.toLowerCase()] = value.join(", ");
  }
  return out;
}

function singleRequest(
  hop: ValidatedHop,
  options: HttpGetOptions,
): Promise<{ status: number; headers: Record<string, string>; body: string }> {
  return new Promise((resolve, reject) => {
    const isHttps = hop.url.protocol === "https:";
    const requestFn = isHttps ? httpsRequest : httpRequest;

    const request = requestFn(
      {
        protocol: hop.url.protocol,
        hostname: hop.url.hostname,
        port: hop.url.port === "" ? (isHttps ? 443 : 80) : Number(hop.url.port),
        path: `${hop.url.pathname}${hop.url.search}`,
        method: "GET",
        servername: isHttps ? hop.url.hostname : undefined,
        headers: {
          "user-agent": options.userAgent,
          accept:
            "text/html,application/xhtml+xml,application/xml,application/rss+xml,application/atom+xml,application/json,text/plain;q=0.8",
          "accept-encoding": "identity",
        },
        // Pin the connection to the address that was validated above. Node asks
        // for every address when it is choosing between families, and a single
        // address when it is not, so both shapes have to be answered.
        lookup: (_hostname, opts, callback) => {
          if ((opts as { all?: boolean }).all) {
            (
              callback as unknown as (
                error: null,
                addresses: { address: string; family: number }[],
              ) => void
            )(null, [{ address: hop.address, family: hop.family }]);
            return;
          }
          (callback as unknown as (error: null, address: string, family: number) => void)(
            null,
            hop.address,
            hop.family,
          );
        },
        agent: false,
      },
      (response) => {
        const chunks: Buffer[] = [];
        let size = 0;

        response.on("data", (chunk: Buffer) => {
          size += chunk.byteLength;
          if (size > options.maxBytes) {
            response.destroy();
            reject(
              new RetrievalError(
                "response_too_large",
                "The response exceeded the size limit.",
                hop.url.toString(),
              ),
            );
            return;
          }
          chunks.push(chunk);
        });

        response.on("end", () => {
          resolve({
            status: response.statusCode ?? 0,
            headers: headerRecord(response.headers),
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });

        response.on("error", () => {
          reject(
            new RetrievalError(
              "network_error",
              "The response stream failed.",
              hop.url.toString(),
            ),
          );
        });
      },
    );

    request.setTimeout(options.timeoutMs, () => {
      request.destroy(new Error("timeout"));
    });

    request.on("error", (error: Error) => {
      if (error.message === "timeout") {
        reject(
          new RetrievalError("timeout", "The request timed out.", hop.url.toString()),
        );
        return;
      }
      reject(
        new RetrievalError(
          "network_error",
          `The request failed (${(error as { code?: string }).code ?? error.message}).`,
          hop.url.toString(),
        ),
      );
    });

    request.end();
  });
}

export type Transport = (
  hop: ValidatedHop,
  options: HttpGetOptions,
) => Promise<{ status: number; headers: Record<string, string>; body: string }>;

export function createNodeHttpClient(
  resolve: Resolver = defaultResolver,
  transport: Transport = singleRequest,
): HttpClient {
  return {
    async get(rawUrl, options) {
      let current = rawUrl;
      const redirects: string[] = [];

      for (let hop = 0; hop <= options.maxRedirects; hop += 1) {
        const validated = await validateHop(current, options, resolve);
        const response = await transport(validated, options);

        if (
          response.status >= 300 &&
          response.status < 400 &&
          response.headers.location
        ) {
          if (hop === options.maxRedirects) {
            throw new RetrievalError(
              "too_many_redirects",
              "The redirect limit was reached.",
              current,
            );
          }
          let next: string;
          try {
            next = new URL(response.headers.location, validated.url).toString();
          } catch {
            throw new RetrievalError(
              "unsafe_url",
              "The redirect target is not a URL.",
              current,
            );
          }
          redirects.push(next);
          current = next;
          continue;
        }

        return {
          status: response.status,
          headers: response.headers,
          body: response.body,
          finalUrl: validated.url.toString(),
          redirects,
        };
      }

      throw new RetrievalError(
        "too_many_redirects",
        "The redirect limit was reached.",
        rawUrl,
      );
    },
  };
}
