import { runIntegrationRoute } from '@/modules/integration/route';
import { handleHealth } from '@/modules/integration/reads';

export const dynamic = 'force-dynamic';

/** GET /api/v1/health — real status, reported only after authentication succeeds. */
export async function GET(request: Request): Promise<Response> {
  return runIntegrationRoute(request, {
    capabilityId: 'health.read',
    handler: ({ db, principal }) => handleHealth(db, principal),
  });
}
