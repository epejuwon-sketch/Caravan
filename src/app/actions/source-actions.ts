'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { AuthorisationError } from '@/modules/identity/permissions';
import { getRequestMeta, requireViewer, type ActionResult } from '@/modules/identity/current-user';
import {
  createSource,
  setSourceActive,
  updateSource,
  verifySource,
} from '@/modules/sources/service';
import { runSourceNow } from '@/modules/ingestion/jobs';
import type { VerificationMethod } from '@/server/db/schema/enums';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb, values } from './helpers';

const SOURCE_FIELDS = [
  'name',
  'providerId',
  'kind',
  'url',
  'description',
  'countryCode',
  'accessMethod',
  'minIntervalMinutes',
] as const;

const VERIFICATION_METHODS: readonly VerificationMethod[] = [
  'manual_review',
  'document_check',
  'provider_confirmation',
  'automated_check',
];

function forbiddenResult(): ActionResult {
  return {
    status: 'error',
    message: 'You do not have permission to perform this action.',
  };
}

function failedResult(result: {
  message: string;
  fieldErrors?: Record<string, string[]>;
}): ActionResult {
  return {
    status: 'error',
    message: result.message,
    fieldErrors: result.fieldErrors,
  };
}

function checkbox(formData: FormData, name: string): boolean {
  const value = formData.get(name);
  return value === 'on' || value === 'true';
}

function sourceValues(formData: FormData): Record<string, unknown> {
  return {
    ...values(formData, SOURCE_FIELDS),
    isActive: checkbox(formData, 'isActive'),
    isOfficial: checkbox(formData, 'isOfficial'),
  };
}

export async function createSourceAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const meta = await getRequestMeta();

  try {
    const result = await createSource(db, {
      actor: viewer.actor,
      values: sourceValues(formData),
      ipHash: meta.ipHash,
    });
    if (!result.ok) return failedResult(result);

    revalidatePath('/admin/sources');
    redirect(`/admin/sources/${result.id}?created=1`);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}

export async function updateSourceAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const sourceId = field(formData, 'sourceId');
  const meta = await getRequestMeta();

  try {
    const result = await updateSource(db, {
      actor: viewer.actor,
      sourceId,
      values: sourceValues(formData),
      ipHash: meta.ipHash,
    });
    // A failure result carries `ok: false`; a run summary never has an `ok` key.
    if (!result.ok) return failedResult(result);

    revalidatePath('/admin/sources');
    revalidatePath(`/admin/sources/${sourceId}`);
    return { status: 'success', message: 'Source saved.' };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}

export async function verifySourceAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const sourceId = field(formData, 'sourceId');
  const rawMethod = field(formData, 'method');
  const method = (VERIFICATION_METHODS as readonly string[]).includes(rawMethod)
    ? (rawMethod as VerificationMethod)
    : 'manual_review';

  const meta = await getRequestMeta();

  try {
    const result = await verifySource(db, {
      actor: viewer.actor,
      sourceId,
      method,
      evidenceUrl: field(formData, 'evidenceUrl') || undefined,
      notes: field(formData, 'notes') || undefined,
      designateOfficial: checkbox(formData, 'designateOfficial'),
      ipHash: meta.ipHash,
    });
    // A failure result carries `ok: false`; a run summary never has an `ok` key.
    if (!result.ok) return failedResult(result);

    revalidatePath('/admin/sources');
    revalidatePath(`/admin/sources/${sourceId}`);
    return { status: 'success', message: 'Source verification recorded.' };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}

export async function toggleSourceActiveAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const sourceId = field(formData, 'sourceId');
  const isActive = field(formData, 'isActive') === 'true';
  const meta = await getRequestMeta();

  try {
    const result = await setSourceActive(db, {
      actor: viewer.actor,
      sourceId,
      isActive,
      ipHash: meta.ipHash,
    });
    // A failure result carries `ok: false`; a run summary never has an `ok` key.
    if (!result.ok) return failedResult(result);

    revalidatePath('/admin/sources');
    revalidatePath(`/admin/sources/${sourceId}`);
    return {
      status: 'success',
      message: isActive ? 'Source activated.' : 'Source deactivated.',
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}

/**
 * Runs one source immediately. The run is bounded by the retrieval policy, so
 * this stays inside a single request instead of becoming a background worker.
 */
export async function runSourceAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const sourceId = field(formData, 'sourceId');
  const ignoreInterval = checkbox(formData, 'ignoreInterval');
  const meta = await getRequestMeta();

  try {
    const result = await runSourceNow(db, {
      actor: viewer.actor,
      sourceId,
      ignoreInterval,
      ipHash: meta.ipHash,
    });

    // A failure result carries `ok: false`; a run summary never has an `ok` key.
    if ('ok' in result) return failedResult(result);

    revalidatePath('/admin/sources');
    revalidatePath(`/admin/sources/${sourceId}`);
    revalidatePath('/admin/ingestion');

    if (result.outcome === 'failed' || result.outcome === 'blocked') {
      return {
        status: 'error',
        message: result.error ?? 'The source could not be retrieved.',
        details: ['Nothing was queued for review. The attempt is recorded on the source.'],
      };
    }

    const summary =
      result.outcome === 'not_modified'
        ? 'The source has not changed since the last run.'
        : `Run finished: ${result.recordsFound} record(s) found, ${result.recordsCreated} queued for review, ${result.recordsDuplicate} flagged as possible duplicates, ${result.recordsSkipped} skipped.`;

    return {
      status: 'success',
      message: summary,
      notice:
        result.status === 'partially_completed'
          ? 'Some records could not be read and were skipped. They are listed on the source page.'
          : undefined,
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}
