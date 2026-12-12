import { runIntegrationRoute } from '@/modules/integration/route';
import { handleApplicationsList } from '@/modules/integration/reads';

export const dynamic = 'force-dynamic';

/** GET /api/v1/organisations/{id}/applications — summaries only, never notes or documents. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return runIntegrationRoute(request, {
    capabilityId: 'applications.list',
    handler: ({ db, principal }) => handleApplicationsList(db, principal, id),
  });
}
