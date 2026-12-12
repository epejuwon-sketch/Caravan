import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DEFAULT_RETRIEVAL_LIMITS,
  RetrievalError,
  nodeTransport,
  redactErrorText,
  retrieveSource,
  type RawResponse,
  type Transport,
} from '@/modules/ingestion/retrieval';
import type { LookupFn } from '@/modules/ingestion/url-safety';

const publicLookup: LookupFn = async () => [{ address: '93.184.216.34', family: 4 }];

function transportOf(responses: RawResponse[]): Transport {
  let index = 0;
  return async () => {
    const response = responses[index] ?? responses[responses.length - 1];
    index += 1;
    if (!response) throw new Error('no response configured');
    return response;
  };
}

function response(overrides: Partial<RawResponse> = {}): RawResponse {
  return {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    body: Buffer.from('<html><body>Grants</body></html>'),
    ...overrides,
  };
}

describe('retrieveSource policy', () => {
  it('returns the body of an allowed response', async () => {
    const result = await retrieveSource('https://grants.gov.ng/list', {
      transport: transportOf([response()]),
      lookup: publicLookup,
    });

    expect(result.outcome).toBe('succeeded');
    expect(result.status).toBe(200);
    expect(result.contentType).toBe('text/html');
    expect(result.body).toContain('Grants');
  });

  it('refuses a URL that breaks the address policy before any request', async () => {
    let called = false;
    const transport: Transport = async () => {
      called = true;
      return response();
    };

    const result = await retrieveSource('https://169.254.169.254/latest/meta-data', { transport });

    expect(result.outcome).toBe('blocked');
    expect(called).toBe(false);
  });

  it('refuses a redirect into a private address', async () => {
    const result = await retrieveSource('https://grants.gov.ng/list', {
      transport: transportOf([
        response({
          status: 302,
          headers: { location: 'http://127.0.0.1/admin' },
          body: Buffer.alloc(0),
        }),
      ]),
      lookup: publicLookup,
    });

    expect(result.outcome).toBe('blocked');
    expect(result.error).toMatch(/redirect was refused/i);
  });

  it('follows a bounded number of redirects', async () => {
    const result = await retrieveSource('https://grants.gov.ng/list', {
      transport: transportOf([
        response({ status: 301, headers: { location: '/list-2' }, body: Buffer.alloc(0) }),
        response({ status: 301, headers: { location: '/list-3' }, body: Buffer.alloc(0) }),
        response({ status: 301, headers: { location: '/list-4' }, body: Buffer.alloc(0) }),
        response({ status: 301, headers: { location: '/list-5' }, body: Buffer.alloc(0) }),
      ]),
      lookup: publicLookup,
      limits: { maxRedirects: 2 },
    });

    expect(result.outcome).toBe('blocked');
    expect(result.error).toMatch(/redirected more than 2/i);
  });

  it('reports an unchanged source without reading a body', async () => {
    const result = await retrieveSource('https://grants.gov.ng/list', {
      transport: transportOf([response({ status: 304, headers: {}, body: Buffer.alloc(0) })]),
      lookup: publicLookup,
    });

    expect(result.outcome).toBe('not_modified');
    expect(result.bytes).toBe(0);
  });

  it('refuses an unexpected content type', async () => {
    const result = await retrieveSource('https://grants.gov.ng/file.pdf', {
      transport: transportOf([
        response({ headers: { 'content-type': 'application/pdf' }, body: Buffer.from('%PDF') }),
      ]),
      lookup: publicLookup,
    });

    expect(result.outcome).toBe('blocked');
    expect(result.error).toMatch(/unexpected content type/i);
  });

  it('records a non-2xx response as a failure', async () => {
    const result = await retrieveSource('https://grants.gov.ng/list', {
      transport: transportOf([response({ status: 503, body: Buffer.alloc(0) })]),
      lookup: publicLookup,
    });

    expect(result.outcome).toBe('failed');
    expect(result.error).toBe('The source answered with HTTP 503.');
  });

  it('turns a transport error into a redacted failure', async () => {
    const transport: Transport = async () => {
      throw new RetrievalError('network', 'connect ECONNREFUSED 93.184.216.34:443');
    };

    const result = await retrieveSource('https://grants.gov.ng/list', {
      transport,
      lookup: publicLookup,
    });

    expect(result.outcome).toBe('failed');
    expect(result.error).toContain('could not be reached');
  });

  it('treats an oversized body as blocked', async () => {
    const transport: Transport = async () => {
      throw new RetrievalError('too_large', 'The response exceeded 1000 bytes.');
    };

    const result = await retrieveSource('https://grants.gov.ng/list', {
      transport,
      lookup: publicLookup,
      limits: { maxBytes: 1_000 },
    });

    expect(result.outcome).toBe('blocked');
  });

  it('refuses a body larger than the limit even if the transport returns it', async () => {
    const result = await retrieveSource('https://grants.gov.ng/list', {
      transport: transportOf([response({ body: Buffer.alloc(2_001, 'a') })]),
      lookup: publicLookup,
      limits: { maxBytes: 2_000 },
    });

    expect(result.outcome).toBe('blocked');
  });

  it('ships a policy that is bounded by default', () => {
    expect(DEFAULT_RETRIEVAL_LIMITS.maxBytes).toBeLessThanOrEqual(5_000_000);
    expect(DEFAULT_RETRIEVAL_LIMITS.timeoutMs).toBeLessThanOrEqual(30_000);
    expect(DEFAULT_RETRIEVAL_LIMITS.maxRedirects).toBeLessThanOrEqual(5);
    expect(DEFAULT_RETRIEVAL_LIMITS.allowedContentTypes).not.toContain('application/pdf');
  });
});

describe('redactErrorText', () => {
  it('strips credentials and long tokens', () => {
    const text = redactErrorText(
      'failed https://user:secret@example.org/x with token abcdefghijklmnopqrstuvwxyz0123456789',
    );
    expect(text).not.toContain('secret');
    expect(text).not.toContain('abcdefghijklmnopqrstuvwxyz0123456789');
    expect(text).toContain('[redacted]');
  });
});

describe('nodeTransport', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    server = createServer((request, response) => {
      if (request.url === '/slow') {
        setTimeout(() => {
          response.writeHead(200, { 'content-type': 'text/html' });
          response.end('<html>late</html>');
        }, 250);
        return;
      }
      if (request.url === '/large') {
        response.writeHead(200, { 'content-type': 'text/html' });
        response.end('x'.repeat(5_000));
        return;
      }
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end('<html>ok</html>');
    });

    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  });

  it('reads a response from a real server', async () => {
    const result = await nodeTransport(new URL(`${baseUrl}/ok`), {
      timeoutMs: 2_000,
      maxBytes: 10_000,
      address: { address: '127.0.0.1', family: 4 },
    });

    expect(result.status).toBe(200);
    expect(result.body.toString('utf8')).toContain('ok');
  });

  it('aborts a response larger than the byte limit', async () => {
    await expect(
      nodeTransport(new URL(`${baseUrl}/large`), {
        timeoutMs: 2_000,
        maxBytes: 1_000,
        address: { address: '127.0.0.1', family: 4 },
      }),
    ).rejects.toMatchObject({ code: 'too_large' });
  });

  it('times out a slow response', async () => {
    await expect(
      nodeTransport(new URL(`${baseUrl}/slow`), {
        timeoutMs: 50,
        maxBytes: 10_000,
        address: { address: '127.0.0.1', family: 4 },
      }),
    ).rejects.toMatchObject({ code: 'timeout' });
  });
});
