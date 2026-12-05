import "./load-env";

/**
 * Post-restore verification.
 *
 * A backup is only a backup once a restore has been read. This script connects
 * to a *different* database (RESTORE_DATABASE_URL) and answers three questions
 * without writing anything: does the schema match this build, are the domain
 * tables populated, and are the relationships that matter still intact.
 *
 * It refuses to run when the restore target is the live database, because a
 * check that reads the source proves nothing about the backup.
 */
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import * as schema from "@/modules/database/schema";
import { getMigrationStatus } from "@/modules/database/migrations";

interface Finding {
  readonly check: string;
  readonly ok: boolean;
  readonly detail: string;
}

const DOMAIN_TABLES = [
  "users",
  "organisations",
  "opportunities",
  "documents",
  "applications",
  "audit_events",
  "email_deliveries",
] as const;

function requireTarget(): string {
  const target = process.env.RESTORE_DATABASE_URL;
  if (!target) {
    throw new Error(
      "RESTORE_DATABASE_URL is not set. Point it at the restored database, never at the live one.",
    );
  }
  if (process.env.DATABASE_URL && target === process.env.DATABASE_URL) {
    throw new Error("RESTORE_DATABASE_URL must not be the live DATABASE_URL.");
  }
  return target;
}

async function main(): Promise<void> {
  const url = requireTarget();
  const sql = postgres(url, { max: 1, prepare: false, connect_timeout: 10 });
  const db = drizzle(sql, { schema });
  const findings: Finding[] = [];

  try {
    const status = await getMigrationStatus(db);
    findings.push({
      check: "migrations",
      ok: status.state === "UP_TO_DATE",
      detail: `${status.applied}/${status.expected} migrations applied (${status.state}).`,
    });

    const [{ count: userCount } = { count: 0 }] = await sql<
      { count: number }[]
    >`select count(*)::int as count from users`;
    findings.push({
      check: "users",
      ok: userCount > 0,
      detail: `${userCount} account(s) present.`,
    });

    for (const table of DOMAIN_TABLES) {
      const [{ count } = { count: 0 }] = await sql<
        { count: number }[]
      >`select count(*)::int as count from ${sql(table)}`;
      findings.push({ check: table, ok: true, detail: `${count} row(s).` });
    }

    const [{ count: ownerlessDocuments } = { count: 0 }] = await sql<
      { count: number }[]
    >`select count(*)::int as count from documents d
        left join users u on u.id = d.owner_user_id
        left join organisations o on o.id = d.owner_organisation_id
        where (d.owner_user_id is not null and u.id is null)
           or (d.owner_organisation_id is not null and o.id is null)
           or (d.owner_user_id is null and d.owner_organisation_id is null)`;
    findings.push({
      check: "documents_owner_integrity",
      ok: ownerlessDocuments === 0,
      detail: `${ownerlessDocuments} document(s) point at a missing owner.`,
    });

    const [{ count: orphanMembers } = { count: 0 }] = await sql<
      { count: number }[]
    >`select count(*)::int as count from organisation_memberships m
        left join organisations o on o.id = m.organisation_id
        left join users u on u.id = m.user_id
        where o.id is null or u.id is null`;
    findings.push({
      check: "membership_integrity",
      ok: orphanMembers === 0,
      detail: `${orphanMembers} membership(s) point at a missing organisation or user.`,
    });

    const [{ count: orphanApplications } = { count: 0 }] = await sql<
      { count: number }[]
    >`select count(*)::int as count from applications a
        left join opportunities o on o.id = a.opportunity_id
        where o.id is null`;
    findings.push({
      check: "application_integrity",
      ok: orphanApplications === 0,
      detail: `${orphanApplications} application(s) point at a missing opportunity.`,
    });

    const [{ last } = { last: null }] = await sql<{ last: string | null }[]>`
      select max(created_at)::text as last from audit_events`;
    findings.push({
      check: "audit_trail",
      ok: last !== null,
      detail: last === null ? "No audit event present." : `Most recent event at ${last}.`,
    });
  } finally {
    await sql.end({ timeout: 5 });
  }

  const failures = findings.filter((finding) => !finding.ok);
  console.log(JSON.stringify({ ok: failures.length === 0, findings }, null, 2));
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((error: unknown) => {
  console.error(
    JSON.stringify({
      ok: false,
      error: error instanceof Error ? error.message : "unknown error",
    }),
  );
  process.exitCode = 1;
});
