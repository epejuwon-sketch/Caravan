import { asc, eq } from 'drizzle-orm';
import { countries, currencies, regions } from '@/server/db/schema';
import type { AppDatabase } from '@/server/db/types';

export type ReferenceOption = { value: string; label: string };

export type ProfileReference = {
  countries: ReferenceOption[];
  regions: ReferenceOption[];
  currencies: ReferenceOption[];
};

/** Active reference rows for the profile form. Staff manage these, not applicants. */
export async function loadProfileReference(db: AppDatabase): Promise<ProfileReference> {
  const [countryRows, regionRows, currencyRows] = await Promise.all([
    db
      .select({ code: countries.code, name: countries.name })
      .from(countries)
      .where(eq(countries.isActive, true))
      .orderBy(asc(countries.name)),
    db.select({ code: regions.code, name: regions.name }).from(regions).orderBy(asc(regions.name)),
    db
      .select({ code: currencies.code, name: currencies.name })
      .from(currencies)
      .orderBy(asc(currencies.code)),
  ]);

  return {
    countries: countryRows.map((row) => ({ value: row.code, label: row.name })),
    regions: regionRows.map((row) => ({ value: row.code, label: row.name })),
    currencies: currencyRows.map((row) => ({
      value: row.code,
      label: `${row.code} — ${row.name}`,
    })),
  };
}
