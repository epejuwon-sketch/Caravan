import { runIntegrationRoute } from '@/modules/integration/route';
import { handleDocumentsList } from '@/modules/integration/reads';

export const dynamic = 'force-dynamic';

/** GET /api/v1/documents — metadata for the principal's organisation. No file bytes. */
export async function GET(request: Request): Promise<Response> {
  return runIntegrationRoute(request, {
    capabilityId: 'documents.list',
    handler: ({ db, principal }) => handleDocumentsList(db, principal),
  });
}
