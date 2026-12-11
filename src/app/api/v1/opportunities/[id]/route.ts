import { runIntegrationRoute } from '@/modules/integration/route';
import { handleOpportunityRead } from '@/modules/integration/reads';

export const dynamic = 'force-dynamic';

/** GET /api/v1/opportunities/{id} — one published record, by id or slug. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return runIntegrationRoute(request, {
    capabilityId: 'opportunities.read',
    handler: ({ db }) => handleOpportunityRead(db, id),
  });
}
