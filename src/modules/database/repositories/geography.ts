import "server-only";

import { and, asc, eq } from "drizzle-orm";

import { requireSystemContext, type AccessContext } from "@/modules/auth/access";

import type { Database } from "../client";
import {
  administrativeRegions,
  cities,
  countries,
  type AdministrativeRegion,
  type City,
  type Country,
} from "../schema";

export async function listCountries(db: Database): Promise<Country[]> {
  return db.select().from(countries).orderBy(asc(countries.name));
}

/** Regions for one country, or every region when no country is given. */
export async function listRegions(
  db: Database,
  countryCode?: string,
): Promise<AdministrativeRegion[]> {
  const query = db.select().from(administrativeRegions);
  const filtered = countryCode
    ? query.where(eq(administrativeRegions.countryCode, countryCode))
    : query;
  return filtered.orderBy(asc(administrativeRegions.name));
}

export async function listCities(
  db: Database,
  filter: { countryCode?: string; regionId?: string } = {},
): Promise<City[]> {
  const conditions = [];
  if (filter.countryCode) conditions.push(eq(cities.countryCode, filter.countryCode));
  if (filter.regionId) conditions.push(eq(cities.regionId, filter.regionId));

  const query = db.select().from(cities);
  const filtered = conditions.length > 0 ? query.where(and(...conditions)) : query;
  return filtered.orderBy(asc(cities.name));
}

/** City reference data is maintained internally; no request may create a city. */
export async function createCity(
  db: Database,
  context: AccessContext,
  input: { countryCode: string; regionId?: string | null; name: string },
): Promise<City> {
  requireSystemContext(context, ["admin_console"]);

  const [row] = await db
    .insert(cities)
    .values({
      countryCode: input.countryCode,
      regionId: input.regionId ?? null,
      name: input.name.trim(),
    })
    .returning();
  if (!row) throw new Error("City insert returned no row.");
  return row;
}
