import { runIntegrationRoute } from '@/modules/integration/route';
import { integrationError } from '@/modules/integration/errors';
import { isValidIdempotencyKey, readJsonBody } from '@/modules/integration/http';
import { proposeAction } from '@/modules/integration/proposed-actions';

export const dynamic = 'force-dynamic';

/**
 * POST /api/v1/actions — proposes a sensitive change for human approval.
 * Nothing is applied by this endpoint, whatever the body says.
 */
export async function POST(request: Request): Promise<Response> {
  return runIntegrationRoute(request, {
    capabilityId: 'actions.propose',
    handler: async ({ db, principal, requestId, request }) => {
      const key = request.headers.get('idempotency-key');
      if (!isValidIdempotencyKey(key)) {
        return {
          status: 400,
          body: {
            error: {
              code: 'invalid_request',
              message: 'Send a unique Idempotency-Key header with this write.',
              requestId,
            },
          },
          entityType: 'integration_request',
          entityId: null,
        };
      }

      const body = await readJsonBody(request);
      if (!body.ok) {
        return integrationError(body.code, requestId);
      }

      return proposeAction(db, {
        principal,
        requestId,
        body: body.value,
        idempotencyKey: key,
      });
    },
  });
}
