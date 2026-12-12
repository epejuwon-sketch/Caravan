import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import type * as schema from './schema';

/**
 * Database handle shared by the node-postgres driver used at runtime and the
 * PGlite driver used in integration tests. Both speak PostgreSQL, so domain
 * queries are written once against this type.
 */
export type AppDatabase = PgDatabase<PgQueryResultHKT, typeof schema>;
