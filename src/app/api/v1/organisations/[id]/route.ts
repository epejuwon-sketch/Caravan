import { runIntegrationRoute } from '@/modules/integration/route';
import { handleOrganisationRead } from '@/modules/integration/reads';

export const dynamic = 'force-dynamic';

/** GET /api/v1/organisations/{id} — the principal's own organisation only. */
export async function GET(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const { id } = await params;
  return runIntegrationRoute(request, {
    capabilityId: 'organisations.read',
    handler: ({ db, principal }) => handleOrganisationRead(db, principal, id),
  });
}
