import { and, asc, count, eq, isNull } from 'drizzle-orm';
import type { AppDatabase } from '@/server/db/types';
import { fundingTypeDefinitions, opportunities, opportunityCategories } from '@/server/db/schema';
import type { FundingType } from '@/server/db/schema/enums';
import { recordAuditEvent } from '@/modules/audit/audit';
import { authorizePlatform, type Actor } from '@/modules/identity/permissions';
import {
  categoryInputSchema,
  fundingTypeDefinitionInputSchema,
  type CategoryInput,
  type FundingTypeDefinitionInput,
} from './validation';

export type TaxonomyFailure = {
  ok: false;
  code: 'validation' | 'forbidden' | 'not_found' | 'conflict';
  message: string;
  fieldErrors?: Record<string, string[]>;
};

export type CategoryRow = {
  id: string;
  slug: string;
  name: string;
  description: string | null;
  parentId: string | null;
  parentName: string | null;
  sortOrder: number;
  isActive: boolean;
  opportunityCount: number;
};

export type FundingTypeRow = {
  code: FundingType;
  label: string;
  description: string | null;
  isActive: boolean;
  sortOrder: number;
  opportunityCount: number;
};

function fieldErrorsFrom(error: { issues: { path: PropertyKey[]; message: string }[] }) {
  const result: Record<string, string[]> = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? 'form');
    result[key] = [...(result[key] ?? []), issue.message];
  }
  return result;
}

export async function listCategories(db: AppDatabase): Promise<CategoryRow[]> {
  const rows = await db
    .select({
      id: opportunityCategories.id,
      slug: opportunityCategories.slug,
      name: opportunityCategories.name,
      description: opportunityCategories.description,
      parentId: opportunityCategories.parentId,
      sortOrder: opportunityCategories.sortOrder,
      isActive: opportunityCategories.isActive,
      opportunityCount: count(opportunities.id),
    })
    .from(opportunityCategories)
    .leftJoin(opportunities, eq(opportunities.categoryId, opportunityCategories.id))
    .groupBy(
      opportunityCategories.id,
      opportunityCategories.slug,
      opportunityCategories.name,
      opportunityCategories.description,
      opportunityCategories.parentId,
      opportunityCategories.sortOrder,
      opportunityCategories.isActive,
    )
    .orderBy(asc(opportunityCategories.sortOrder), asc(opportunityCategories.name));

  const nameById = new Map(rows.map((row) => [row.id, row.name]));

  return rows.map((row) => ({
    ...row,
    parentName: row.parentId ? (nameById.get(row.parentId) ?? null) : null,
    opportunityCount: Number(row.opportunityCount),
  }));
}

export async function listFundingTypes(db: AppDatabase): Promise<FundingTypeRow[]> {
  const rows = await db
    .select({
      code: fundingTypeDefinitions.code,
      label: fundingTypeDefinitions.label,
      description: fundingTypeDefinitions.description,
      isActive: fundingTypeDefinitions.isActive,
      sortOrder: fundingTypeDefinitions.sortOrder,
      opportunityCount: count(opportunities.id),
    })
    .from(fundingTypeDefinitions)
    .leftJoin(opportunities, eq(opportunities.fundingType, fundingTypeDefinitions.code))
    .groupBy(
      fundingTypeDefinitions.code,
      fundingTypeDefinitions.label,
      fundingTypeDefinitions.description,
      fundingTypeDefinitions.isActive,
      fundingTypeDefinitions.sortOrder,
    )
    .orderBy(asc(fundingTypeDefinitions.sortOrder), asc(fundingTypeDefinitions.label));

  return rows.map((row) => ({ ...row, opportunityCount: Number(row.opportunityCount) }));
}

/** Walks up the parent chain so a category can never become its own ancestor. */
async function createsCycle(
  db: AppDatabase,
  categoryId: string,
  parentId: string,
): Promise<boolean> {
  let cursor: string | null = parentId;
  for (let depth = 0; depth < 20 && cursor; depth += 1) {
    if (cursor === categoryId) return true;
    const [row] = await db
      .select({ parentId: opportunityCategories.parentId })
      .from(opportunityCategories)
      .where(eq(opportunityCategories.id, cursor))
      .limit(1);
    cursor = row?.parentId ?? null;
  }
  return false;
}

async function categoryIdForSlug(db: AppDatabase, slug: string): Promise<string | null> {
  const [row] = await db
    .select({ id: opportunityCategories.id })
    .from(opportunityCategories)
    .where(eq(opportunityCategories.slug, slug))
    .limit(1);
  return row?.id ?? null;
}

export async function createCategory(
  db: AppDatabase,
  input: { actor: Actor; values: Record<string, unknown>; ipHash?: string | null },
): Promise<{ ok: true; id: string } | TaxonomyFailure> {
  authorizePlatform(input.actor, 'platform.taxonomy.manage');

  const parsed = categoryInputSchema.safeParse(input.values);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'validation',
      message: 'Check the highlighted fields.',
      fieldErrors: fieldErrorsFrom(parsed.error),
    };
  }

  const values: CategoryInput = parsed.data;

  if (await categoryIdForSlug(db, values.slug)) {
    return {
      ok: false,
      code: 'conflict',
      message: 'That category slug is already in use.',
      fieldErrors: { slug: ['That slug is already in use.'] },
    };
  }

  if (values.parentId) {
    const [parent] = await db
      .select({ id: opportunityCategories.id })
      .from(opportunityCategories)
      .where(eq(opportunityCategories.id, values.parentId))
      .limit(1);
    if (!parent) {
      return {
        ok: false,
        code: 'validation',
        message: 'Check the highlighted fields.',
        fieldErrors: { parentId: ['Choose a parent category from the list.'] },
      };
    }
  }

  const [row] = await db
    .insert(opportunityCategories)
    .values({
      slug: values.slug,
      name: values.name,
      description: values.description ?? null,
      parentId: values.parentId ?? null,
      sortOrder: values.sortOrder,
      isActive: values.isActive,
    })
    .returning({ id: opportunityCategories.id });

  if (!row) {
    return { ok: false, code: 'conflict', message: 'The category could not be created.' };
  }

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'taxonomy.category_created',
    entityType: 'opportunity_category',
    entityId: row.id,
    metadata: { slug: values.slug, parentId: values.parentId ?? null },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true, id: row.id };
}

export async function updateCategory(
  db: AppDatabase,
  input: {
    actor: Actor;
    categoryId: string;
    values: Record<string, unknown>;
    ipHash?: string | null;
  },
): Promise<{ ok: true } | TaxonomyFailure> {
  authorizePlatform(input.actor, 'platform.taxonomy.manage');

  const [existing] = await db
    .select()
    .from(opportunityCategories)
    .where(eq(opportunityCategories.id, input.categoryId))
    .limit(1);

  if (!existing) {
    return { ok: false, code: 'not_found', message: 'That category does not exist.' };
  }

  const parsed = categoryInputSchema.safeParse({
    ...input.values,
    slug: input.values.slug ?? existing.slug,
  });
  if (!parsed.success) {
    return {
      ok: false,
      code: 'validation',
      message: 'Check the highlighted fields.',
      fieldErrors: fieldErrorsFrom(parsed.error),
    };
  }

  const values = parsed.data;

  if (values.slug !== existing.slug) {
    const taken = await categoryIdForSlug(db, values.slug);
    if (taken && taken !== existing.id) {
      return {
        ok: false,
        code: 'conflict',
        message: 'That category slug is already in use.',
        fieldErrors: { slug: ['That slug is already in use.'] },
      };
    }
  }

  if (values.parentId) {
    if (values.parentId === existing.id) {
      return {
        ok: false,
        code: 'validation',
        message: 'A category cannot be its own parent.',
        fieldErrors: { parentId: ['Choose a different parent category.'] },
      };
    }
    if (await createsCycle(db, existing.id, values.parentId)) {
      return {
        ok: false,
        code: 'validation',
        message: 'That parent would create a loop in the category tree.',
        fieldErrors: { parentId: ['Choose a different parent category.'] },
      };
    }
  }

  await db
    .update(opportunityCategories)
    .set({
      slug: values.slug,
      name: values.name,
      description: values.description ?? null,
      parentId: values.parentId ?? null,
      sortOrder: values.sortOrder,
      isActive: values.isActive,
    })
    .where(eq(opportunityCategories.id, existing.id));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'taxonomy.category_updated',
    entityType: 'opportunity_category',
    entityId: existing.id,
    metadata: {
      slug: values.slug,
      isActive: values.isActive,
      parentId: values.parentId ?? null,
    },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true };
}

export async function updateFundingTypeDefinition(
  db: AppDatabase,
  input: {
    actor: Actor;
    code: FundingType;
    values: Record<string, unknown>;
    ipHash?: string | null;
  },
): Promise<{ ok: true } | TaxonomyFailure> {
  authorizePlatform(input.actor, 'platform.taxonomy.manage');

  const [existing] = await db
    .select({ code: fundingTypeDefinitions.code })
    .from(fundingTypeDefinitions)
    .where(eq(fundingTypeDefinitions.code, input.code))
    .limit(1);

  if (!existing) {
    return { ok: false, code: 'not_found', message: 'That funding type does not exist.' };
  }

  const parsed = fundingTypeDefinitionInputSchema.safeParse(input.values);
  if (!parsed.success) {
    return {
      ok: false,
      code: 'validation',
      message: 'Check the highlighted fields.',
      fieldErrors: fieldErrorsFrom(parsed.error),
    };
  }

  const values: FundingTypeDefinitionInput = parsed.data;

  await db
    .update(fundingTypeDefinitions)
    .set({
      label: values.label,
      description: values.description ?? null,
      sortOrder: values.sortOrder,
      isActive: values.isActive,
      updatedAt: new Date(),
    })
    .where(eq(fundingTypeDefinitions.code, input.code));

  await recordAuditEvent(db, {
    actorType: 'user',
    actorUserId: input.actor.userId,
    action: 'taxonomy.funding_type_updated',
    entityType: 'funding_type',
    // Audit entity ids are UUIDs; the funding type code lives in the metadata.
    entityId: null,
    metadata: { code: input.code, label: values.label, isActive: values.isActive },
    ipHash: input.ipHash ?? null,
  });

  return { ok: true };
}

/** Active categories only, for public filters and form selects. */
export async function listActiveCategories(
  db: AppDatabase,
): Promise<{ id: string; name: string; parentId: string | null }[]> {
  return db
    .select({
      id: opportunityCategories.id,
      name: opportunityCategories.name,
      parentId: opportunityCategories.parentId,
    })
    .from(opportunityCategories)
    .where(and(eq(opportunityCategories.isActive, true), isNull(opportunityCategories.parentId)))
    .orderBy(asc(opportunityCategories.sortOrder), asc(opportunityCategories.name));
}

export async function countCategories(db: AppDatabase): Promise<number> {
  const [row] = await db
    .select({ value: count() })
    .from(opportunityCategories)
    .where(eq(opportunityCategories.isActive, true));
  return Number(row?.value ?? 0);
}
