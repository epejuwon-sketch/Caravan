'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { AuthorisationError } from '@/modules/identity/permissions';
import { getRequestMeta, requireViewer, type ActionResult } from '@/modules/identity/current-user';
import {
  mergeCandidateIntoOpportunity,
  promoteCandidate,
  rejectCandidate,
} from '@/modules/ingestion/review';
import { enqueueJob, listDueSources, runJob } from '@/modules/ingestion/jobs';
import { DATABASE_UNAVAILABLE_RESULT, field, guardCsrf, tryGetDb, values } from './helpers';

const CANDIDATE_FIELDS = [
  'title',
  'providerId',
  'categoryId',
  'fundingType',
  'summary',
  'currencyCode',
  'amountFixed',
  'closesAt',
  'deadlineTimezone',
  'officialUrl',
  'countryCode',
  'notes',
] as const;

function forbiddenResult(): ActionResult {
  return { status: 'error', message: 'You do not have permission to perform this action.' };
}

function failedResult(result: {
  message: string;
  fieldErrors?: Record<string, string[]>;
}): ActionResult {
  return { status: 'error', message: result.message, fieldErrors: result.fieldErrors };
}

export async function promoteCandidateAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const candidateId = field(formData, 'candidateId');
  const meta = await getRequestMeta();

  try {
    const result = await promoteCandidate(db, {
      actor: viewer.actor,
      candidateId,
      values: values(formData, CANDIDATE_FIELDS),
      ipHash: meta.ipHash,
    });
    if (!result.ok) return failedResult(result);

    revalidatePath('/admin/ingestion');
    revalidatePath('/admin/opportunities');
    redirect(`/admin/opportunities/${result.opportunityId}?imported=1`);
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}

export async function rejectCandidateAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const candidateId = field(formData, 'candidateId');
  const meta = await getRequestMeta();

  try {
    const result = await rejectCandidate(db, {
      actor: viewer.actor,
      candidateId,
      notes: field(formData, 'notes') || undefined,
      ipHash: meta.ipHash,
    });
    if (!result.ok) return failedResult(result);

    revalidatePath('/admin/ingestion');
    redirect('/admin/ingestion?rejected=1');
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}

export async function mergeCandidateAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const candidateId = field(formData, 'candidateId');
  const opportunityId = field(formData, 'opportunityId');
  const meta = await getRequestMeta();

  if (!opportunityId) {
    return { status: 'error', message: 'Choose the opportunity this record duplicates.' };
  }

  try {
    const result = await mergeCandidateIntoOpportunity(db, {
      actor: viewer.actor,
      candidateId,
      opportunityId,
      notes: field(formData, 'notes') || undefined,
      ipHash: meta.ipHash,
    });
    if (!result.ok) return failedResult(result);

    revalidatePath('/admin/ingestion');
    revalidatePath(`/admin/opportunities/${opportunityId}`);
    redirect('/admin/ingestion?merged=1');
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}

/**
 * Runs every source that is due, one job at a time, inside a fixed budget.
 * Scheduled execution belongs to an operator's cron; this is the manual
 * equivalent and stops as soon as the budget is spent.
 */
export async function runDueSourcesAction(
  _previous: ActionResult,
  formData: FormData,
): Promise<ActionResult> {
  const csrfError = await guardCsrf(formData);
  if (csrfError) return csrfError;

  const viewer = await requireViewer();
  const db = tryGetDb();
  if (!db) return DATABASE_UNAVAILABLE_RESULT;

  const rawLimit = Number(field(formData, 'limit'));
  const limit = Number.isFinite(rawLimit) ? Math.min(Math.max(Math.trunc(rawLimit), 1), 5) : 3;
  const meta = await getRequestMeta();

  try {
    const due = await listDueSources(db, { limit });

    let ran = 0;
    let queued = 0;
    let failed = 0;

    for (const source of due) {
      const enqueued = await enqueueJob(db, {
        actor: viewer.actor,
        sourceId: source.id,
        trigger: 'manual',
        ignoreInterval: true,
        ipHash: meta.ipHash,
      });
      if (!enqueued.ok) continue;

      const summary = await runJob(db, {
        actor: viewer.actor,
        jobId: enqueued.jobId,
        ipHash: meta.ipHash,
      });
      ran += 1;
      if ('ok' in summary) failed += 1;
      else if (summary.outcome === 'failed' || summary.outcome === 'blocked') failed += 1;
      else queued += summary.recordsCreated;
    }

    revalidatePath('/admin/ingestion');
    revalidatePath('/admin/sources');

    if (ran === 0) {
      return {
        status: 'success',
        message: 'No sources are due. Every active source ran inside its configured interval.',
      };
    }

    return {
      status: failed > 0 ? 'error' : 'success',
      message: `${ran} source(s) ran, ${queued} record(s) queued for review, ${failed} failed.`,
      details:
        failed > 0 ? ['Open the source page to read the recorded failure reason.'] : undefined,
    };
  } catch (error) {
    if (error instanceof AuthorisationError) return forbiddenResult();
    throw error;
  }
}
