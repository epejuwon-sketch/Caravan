import "server-only";

import type { MembershipRole } from "@/modules/database/schema";

/**
 * Organisation permission matrix.
 *
 * `member` is the least-privileged role that can still work inside an
 * organisation: it can read the organisation and its applications but cannot
 * change settings or membership. `viewer` is read-only and cannot see
 * applications, because applications contain applicant data. Billing is
 * separate from membership management: only the owner and administrators can
 * read or change an organisation's plan and invoices.
 */
export type OrganisationRole = MembershipRole;

export type OrganisationPermission =
  | "organisation:view"
  | "organisation:edit"
  | "organisation:manage_members"
  | "organisation:transfer_ownership"
  | "organisation:archive"
  | "organisation:billing_view"
  | "organisation:billing_manage"
  | "organisation:view_reports"
  | "organisation:view_audit"
  | "application:view"
  | "application:modify"
  | "application:submit"
  | "application:manage_tasks"
  | "application:manage_finances";

const MATRIX: Record<OrganisationPermission, readonly OrganisationRole[]> = {
  "organisation:view": ["owner", "administrator", "member", "viewer"],
  "organisation:edit": ["owner", "administrator"],
  "organisation:manage_members": ["owner", "administrator"],
  "organisation:transfer_ownership": ["owner"],
  "organisation:archive": ["owner"],
  "organisation:billing_view": ["owner", "administrator"],
  "organisation:billing_manage": ["owner", "administrator"],
  // Operational reports exclude finances for `member`; financial figures are
  // returned only to roles that may see billing.
  "organisation:view_reports": ["owner", "administrator", "member"],
  "organisation:view_audit": ["owner", "administrator"],
  "application:view": ["owner", "administrator", "member"],
  "application:modify": ["owner", "administrator"],
  "application:submit": ["owner", "administrator"],
  "application:manage_tasks": ["owner", "administrator", "member"],
  "application:manage_finances": ["owner", "administrator"],
};

export function hasOrganisationPermission(
  role: OrganisationRole,
  permission: OrganisationPermission,
): boolean {
  return MATRIX[permission].includes(role);
}

const RANK: Record<OrganisationRole, number> = {
  viewer: 0,
  member: 1,
  administrator: 2,
  owner: 3,
};

/**
 * A member may never grant a role at or above their own rank, which prevents
 * self-elevation and lateral privilege grabs. Ownership moves through
 * `transferOwnership`, never through a role change.
 */
export function canGrantRole(
  actorRole: OrganisationRole,
  targetRole: OrganisationRole,
): boolean {
  if (targetRole === "owner") return false;
  if (actorRole === "owner") return true;
  if (actorRole === "administrator") return RANK[targetRole] < RANK.administrator;
  return false;
}

export function isOrganisationRole(value: unknown): value is OrganisationRole {
  return (
    value === "owner" ||
    value === "administrator" ||
    value === "member" ||
    value === "viewer"
  );
}
