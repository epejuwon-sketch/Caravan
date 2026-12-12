import { isDatabaseConfigured, getDb } from '@/server/db/client';
import type { AppDatabase } from '@/server/db/types';
import { hashRequestIp } from '@/modules/identity/ip';
import {
  authenticateIntegrationRequest,
  recordRequestOutcome,
  type IntegrationPrincipal,
} from './auth';
import { errorEnvelope, integrationError, integrationJson } from './errors';
import { requestIdFrom } from './http';

/**
 * One wrapper for every integration endpoint. It enforces, in order:
 * configuration, authentication, capability scope, handler execution, audit.
 * A handler never sees an unauthenticated request, and a failure never returns
 * an internal message.
 */
export type IntegrationHandler = (context: {
  db: AppDatabase;
  principal: IntegrationPrincipal;
  requestId: string;
  request: Request;
  url: URL;
}) => Promise<
  | {
      status: number;
      body: unknown;
      entityType?: string;
      entityId?: string | null;
    }
  | Response
>;

export async function runIntegrationRoute(
  request: Request,
  options: { capabilityId: string; handler: IntegrationHandler },
): Promise<Response> {
  const requestId = requestIdFrom(request.headers);

  if (!isDatabaseConfigured()) {
    return integrationError('unavailable', requestId);
  }

  const db = getDb();
  const ipHash = hashRequestIp(request.headers);

  const auth = await authenticateIntegrationRequest(db, {
    request,
    capabilityId: options.capabilityId,
    ipHash,
  });
  if (!auth.ok) return auth.response;

  const url = new URL(request.url);

  try {
    const result = await options.handler({
      db,
      principal: auth.principal,
      requestId: auth.requestId,
      request,
      url,
    });

    if (result instanceof Response) {
      await recordRequestOutcome(db, {
        principal: auth.principal,
        requestId: auth.requestId,
        capabilityId: options.capabilityId,
        status: result.status,
        metadata: { reason: 'handler_refused' },
        ipHash,
      });
      return result;
    }

    await recordRequestOutcome(db, {
      principal: auth.principal,
      requestId: auth.requestId,
      capabilityId: options.capabilityId,
      status: result.status,
      entityType: result.entityType,
      entityId: result.entityId,
      metadata: result.status >= 400 ? { reason: 'handler_refused' } : {},
      ipHash,
    });

    const body =
      result.status >= 400
        ? errorEnvelope(result.body, auth.requestId, result.status)
        : result.body;
    return integrationJson(body, auth.requestId, { status: result.status });
  } catch {
    // Log the outcome, not the exception: a stack trace must never reach a caller.
    try {
      await recordRequestOutcome(db, {
        principal: auth.principal,
        requestId: auth.requestId,
        capabilityId: options.capabilityId,
        status: 500,
        metadata: { reason: 'handler_error' },
        ipHash,
      });
    } catch {
      // Ignore: the response must still be a safe 503.
    }
    return integrationError('unavailable', auth.requestId);
  }
}
