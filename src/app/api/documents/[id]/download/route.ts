import { NextResponse } from 'next/server';
import { loadViewer } from '@/modules/identity/current-user';
import { readDocumentForDownload } from '@/modules/workspace/documents';
import { getDb } from '@/server/db/client';

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Authorised download. There is no public URL for a document: the route checks the
 * session, then the owning scope, before any bytes are read. Responses are marked
 * `attachment` and sandboxed so a stored file cannot execute in this origin.
 */
export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const viewer = await loadViewer();
  if (viewer.status === 'unconfigured') {
    return NextResponse.json({ error: 'Storage is not configured.' }, { status: 503 });
  }
  if (viewer.status === 'anonymous') {
    return NextResponse.json({ error: 'Sign in to download this document.' }, { status: 401 });
  }

  const { id } = await params;
  if (!UUID.test(id)) {
    return NextResponse.json({ error: 'Document not found.' }, { status: 404 });
  }

  const result = await readDocumentForDownload(getDb(), {
    actor: viewer.context.actor,
    documentId: id,
  });

  if (!result.ok) {
    return NextResponse.json(
      { error: result.message },
      { status: result.code === 'not_found' ? 404 : 409 },
    );
  }

  const safeName = result.fileName.replace(/[\r\n"\\]/g, '_').slice(0, 200) || 'document';

  return new Response(new Uint8Array(result.bytes), {
    headers: {
      'Content-Type': result.mimeType,
      'Content-Disposition': `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(safeName)}`,
      'Content-Length': String(result.bytes.byteLength),
      'Cache-Control': 'private, no-store',
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy': "default-src 'none'; sandbox",
    },
  });
}
