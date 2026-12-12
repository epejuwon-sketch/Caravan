import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { createBrotliDecompress, createGunzip, createInflate } from 'node:zlib';
import {
  assertPublicResolution,
  type LookupFn,
  type ResolvedAddress,
  validateSourceUrl,
} from './url-safety';

/**
 * Bounded, redirect-aware retrieval for a source URL.
 *
 * The policy lives in `retrieveSource` (validate, resolve, follow at most N
 * redirects, enforce content type and size) and the network lives in
 * `nodeTransport`, which connects to the exact address the guard approved.
 */

export type RetrievalLimits = {
  timeoutMs: number;
  maxBytes: number;
  maxRedirects: number;
  allowedContentTypes: readonly string[];
};

export const DEFAULT_RETRIEVAL_LIMITS: RetrievalLimits = {
  timeoutMs: 10_000,
  maxBytes: 2_000_000,
  maxRedirects: 3,
  allowedContentTypes: [
    'text/html',
    'application/xhtml+xml',
    'application/json',
    'application/rss+xml',
    'application/atom+xml',
    'application/xml',
    'text/xml',
    'text/plain',
  ],
};

export type TransportOptions = {
  timeoutMs: number;
  maxBytes: number;
  address: ResolvedAddress;
};

export type RawResponse = {
  status: number;
  headers: Record<string, string>;
  body: Buffer;
};

export type Transport = (url: URL, options: TransportOptions) => Promise<RawResponse>;

export type RetrievalErrorCode = 'timeout' | 'too_large' | 'network' | 'decompress';

export class RetrievalError extends Error {
  constructor(
    readonly code: RetrievalErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'RetrievalError';
  }
}

/** Strips anything that could carry a credential before an error reaches a log. */
export function redactErrorText(value: unknown): string {
  const raw = value instanceof Error ? value.message : String(value);
  return raw
    .replace(/\/\/[^/@\s]+@/g, '//[credentials]@')
    .replace(/\b[A-Za-z0-9_-]{32,}\b/g, '[redacted]')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 300);
}

function decodeBody(response: IncomingMessage, maxBytes: number): Promise<Buffer> {
  const encoding = (response.headers['content-encoding'] ?? '').toLowerCase();
  const source =
    encoding === 'gzip'
      ? response.pipe(createGunzip())
      : encoding === 'deflate'
        ? response.pipe(createInflate())
        : encoding === 'br'
          ? response.pipe(createBrotliDecompress())
          : response;

  return new Promise<Buffer>((resolve, reject) => {
    const chunks: Buffer[] = [];
    let received = 0;

    source.on('data', (chunk: Buffer) => {
      received += chunk.length;
      if (received > maxBytes) {
        // Decompressed size is what matters: a small gzip body can expand hugely.
        response.destroy();
        reject(new RetrievalError('too_large', `The response exceeded ${maxBytes} bytes.`));
        return;
      }
      chunks.push(chunk);
    });
    source.on('end', () => resolve(Buffer.concat(chunks)));
    source.on('error', (error) =>
      reject(
        new RetrievalError(
          'decompress',
          `The response body could not be read: ${redactErrorText(error)}`,
        ),
      ),
    );
  });
}

/**
 * Real HTTP(S) transport. It connects to the pre-validated address rather than
 * re-resolving the hostname, so DNS rebinding cannot redirect the request to a
 * private network between the check and the connection.
 */
export const nodeTransport: Transport = (url, options) =>
  new Promise<RawResponse>((resolve, reject) => {
    const isHttps = url.protocol === 'https:';
    const send = isHttps ? httpsRequest : httpRequest;

    let settled = false;

    // Both handles are read only inside `fail`, which cannot run before the
    // request exists, so const keeps the single-assignment contract explicit.
    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      clientRequest.destroy();
      reject(error);
    };

    const clientRequest = send({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || (isHttps ? 443 : 80),
      path: `${url.pathname}${url.search}`,
      method: 'GET',
      headers: {
        'user-agent': 'CARAVAN-Ingestion/1.0 (+https://caravan.ng/ingestion-policy)',
        accept: 'text/html,application/json,application/xml,application/rss+xml;q=0.9,*/*;q=0.5',
        // Identity keeps byte accounting equal to what the source actually sends.
        'accept-encoding': 'identity',
      },
      lookup: (_hostname, _options, callback) => {
        callback(null, options.address.address, options.address.family);
      },
    });

    // The socket timeout only fires on idle; the deadline bounds a slow drip.
    const deadline = setTimeout(
      () =>
        fail(
          new RetrievalError(
            'timeout',
            `The source did not respond within ${options.timeoutMs}ms.`,
          ),
        ),
      options.timeoutMs,
    );

    clientRequest.setTimeout(options.timeoutMs, () => {
      fail(
        new RetrievalError('timeout', `The source did not respond within ${options.timeoutMs}ms.`),
      );
    });

    clientRequest.on('error', (error) => {
      fail(new RetrievalError('network', redactErrorText(error)));
    });

    clientRequest.on('response', (response) => {
      const status = response.statusCode ?? 0;

      // Redirects and error bodies are never read: only status and headers matter.
      if (status < 200 || status >= 300) {
        settled = true;
        clearTimeout(deadline);
        response.resume();
        resolve({ status, headers: normaliseHeaders(response), body: Buffer.alloc(0) });
        return;
      }

      decodeBody(response, options.maxBytes).then(
        (body) => {
          if (settled) return;
          settled = true;
          clearTimeout(deadline);
          resolve({ status, headers: normaliseHeaders(response), body });
        },
        (error: Error) => fail(error),
      );
    });

    clientRequest.end();
  });

function normaliseHeaders(response: IncomingMessage): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const [key, value] of Object.entries(response.headers)) {
    if (typeof value === 'string') headers[key.toLowerCase()] = value;
    else if (Array.isArray(value)) headers[key.toLowerCase()] = value.join(', ');
  }
  return headers;
}

export type RetrievalOutcome = 'succeeded' | 'not_modified' | 'failed' | 'blocked';

export type RetrievalResult = {
  outcome: RetrievalOutcome;
  status?: number;
  contentType?: string;
  bytes?: number;
  durationMs: number;
  body?: string;
  etag?: string;
  lastModified?: string;
  /** Safe to show to staff and store in `source_retrievals.error`. */
  error?: string;
};

export type RetrieveOptions = {
  transport?: Transport;
  limits?: Partial<RetrievalLimits>;
  lookup?: LookupFn;
  etag?: string | null;
  lastModified?: string | null;
  now?: () => number;
};

function baseContentType(value: string | undefined): string {
  return (value ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

/**
 * Fetches a source under the platform's retrieval policy. Every failure path
 * returns an outcome instead of throwing, so a job can record it and continue.
 */
export async function retrieveSource(
  rawUrl: string,
  options: RetrieveOptions = {},
): Promise<RetrievalResult> {
  const limits: RetrievalLimits = { ...DEFAULT_RETRIEVAL_LIMITS, ...options.limits };
  const transport = options.transport ?? nodeTransport;
  const clock = options.now ?? Date.now;
  const started = clock();

  const finish = (result: Omit<RetrievalResult, 'durationMs'>): RetrievalResult => ({
    ...result,
    durationMs: Math.max(0, clock() - started),
  });

  let current = validateSourceUrl(rawUrl);
  if (!current.ok) {
    return finish({ outcome: 'blocked', error: current.reason });
  }

  for (let hop = 0; hop <= limits.maxRedirects; hop += 1) {
    const url = current.url;
    const resolution = await assertPublicResolution(url, options.lookup);
    if (!resolution.ok) {
      return finish({ outcome: 'blocked', error: resolution.reason });
    }

    let response: RawResponse;
    try {
      response = await transport(url, {
        timeoutMs: limits.timeoutMs,
        maxBytes: limits.maxBytes,
        address: resolution.address,
      });
    } catch (error) {
      const code = error instanceof RetrievalError ? error.code : 'network';
      const detail = redactErrorText(error instanceof Error ? error.message : 'unknown error');
      const message =
        code === 'network'
          ? `The source could not be reached: ${detail}`
          : code === 'decompress'
            ? `The response body could not be read: ${detail}`
            : detail;
      return finish({
        outcome: code === 'too_large' ? 'blocked' : 'failed',
        error: redactErrorText(message),
      });
    }

    // 304 is a success signal, not a redirect, so it is handled before 3xx.
    if (response.status === 304) {
      return finish({
        outcome: 'not_modified',
        status: 304,
        bytes: 0,
        etag: response.headers.etag,
        lastModified: response.headers['last-modified'],
      });
    }

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.location;
      if (!location) {
        return finish({
          outcome: 'failed',
          status: response.status,
          error: 'The source redirected without a Location header.',
        });
      }

      const next = validateSourceUrl(new URL(location, url).toString());
      if (!next.ok) {
        return finish({
          outcome: 'blocked',
          status: response.status,
          error: `The redirect was refused: ${next.reason}`,
        });
      }
      current = next;
      continue;
    }

    if (response.status < 200 || response.status >= 300) {
      return finish({
        outcome: 'failed',
        status: response.status,
        error: `The source answered with HTTP ${response.status}.`,
      });
    }

    const contentType = baseContentType(response.headers['content-type']);
    if (!limits.allowedContentTypes.includes(contentType)) {
      return finish({
        outcome: 'blocked',
        status: response.status,
        contentType: contentType || undefined,
        error: contentType
          ? `Unexpected content type "${contentType}".`
          : 'The source did not declare a content type.',
      });
    }

    if (response.body.length > limits.maxBytes) {
      return finish({
        outcome: 'blocked',
        status: response.status,
        error: `The response exceeded ${limits.maxBytes} bytes.`,
      });
    }

    return finish({
      outcome: 'succeeded',
      status: response.status,
      contentType,
      bytes: response.body.length,
      body: response.body.toString('utf8'),
      etag: response.headers.etag,
      lastModified: response.headers['last-modified'],
    });
  }

  return finish({
    outcome: 'blocked',
    error: `The source redirected more than ${limits.maxRedirects} times.`,
  });
}
