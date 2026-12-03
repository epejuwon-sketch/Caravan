import "server-only";

import { asc, eq } from "drizzle-orm";

import type { Database } from "../client";
import { applicantTypes, type ApplicantType } from "../schema";

/**
 * Public vocabulary reads. These tables are reference data: they contain no
 * user or application information and are safe to render on a public page.
 */
export async function listApplicantTypes(
  db: Database,
  options: { readonly activeOnly?: boolean } = {},
): Promise<ApplicantType[]> {
  const query = db.select().from(applicantTypes);
  const filtered = options.activeOnly
    ? query.where(eq(applicantTypes.isActive, true))
    : query;
  return filtered.orderBy(asc(applicantTypes.sortOrder), asc(applicantTypes.name));
}

export async function findApplicantType(
  db: Database,
  slug: string,
): Promise<ApplicantType | undefined> {
  const [row] = await db
    .select()
    .from(applicantTypes)
    .where(eq(applicantTypes.slug, slug))
    .limit(1);
  return row;
}
