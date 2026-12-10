import { asc, desc } from 'drizzle-orm';
import { countries } from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';

export type CountryOption = { code: string; name: string };

/** Launch market first, then alphabetical. */
export async function listCountryOptions(db: AppDatabase): Promise<CountryOption[]> {
  return db
    .select({ code: countries.code, name: countries.name })
    .from(countries)
    .orderBy(desc(countries.isLaunchMarket), asc(countries.name));
}
