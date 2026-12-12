import { runIntegrationRoute } from '@/modules/integration/route';
import { handleOpportunitiesList } from '@/modules/integration/reads';

export const dynamic = 'force-dynamic';

/** GET /api/v1/opportunities — published, verified records only. */
export async function GET(request: Request): Promise<Response> {
  return runIntegrationRoute(request, {
    capabilityId: 'opportunities.list',
    handler: ({ db, url }) => handleOpportunitiesList(db, url),
  });
}
