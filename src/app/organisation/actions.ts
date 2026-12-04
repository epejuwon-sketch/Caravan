"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { AppError } from "@/lib/errors";
import { getActor } from "@/modules/auth/actor";
import { changeMemberRole, removeMember } from "@/modules/authz/organisation";
import { getDatabase } from "@/modules/database/client";
import {
  acceptInvitation,
  createInvitation,
  resendInvitation,
  revokeInvitation,
} from "@/modules/organisations/invitations";
import {
  createOrganisationForActor,
  updateOrganisationProfile,
} from "@/modules/organisations/service";

/**
 * Organisation server actions.
 *
 * Forms are only a transport. Each action resolves the actor from the session
 * and the service re-checks the organisation permission, so a crafted POST
 * cannot act on another organisation.
 */

function value(form: FormData, name: string): string {
  const raw = form.get(name);
  return typeof raw === "string" ? raw.trim() : "";
}

function optional(form: FormData, name: string): string | undefined {
  const raw = form.get(name);
  if (typeof raw !== "string") return undefined;
  return raw.trim();
}

async function actorOrRedirect(next: string) {
  const actor = await getActor();
  if (!actor) redirect(`/login?next=${encodeURIComponent(next)}`);
  return actor;
}

function back(path: string, key: "notice" | "error", message: string): never {
  redirect(`${path}?${key}=${encodeURIComponent(message)}`);
}

function messageOf(error: unknown): string {
  if (error instanceof AppError) return error.message;
  return "Something went wrong. Nothing was changed.";
}

async function run(
  path: string,
  success: string,
  operation: () => Promise<unknown>,
): Promise<never> {
  try {
    await operation();
  } catch (error) {
    back(path, "error", messageOf(error));
  }
  revalidatePath(path);
  back(path, "notice", success);
}

export async function createOrganisationAction(form: FormData): Promise<never> {
  const actor = await actorOrRedirect("/organisation");
  const db = getDatabase();
  let organisationId: string;
  try {
    const created = await createOrganisationForActor(db, actor, {
      legalName: value(form, "legalName"),
      displayName: optional(form, "displayName"),
      organisationTypeSlug: value(form, "organisationTypeSlug"),
      countryCode: value(form, "countryCode") || "NG",
      websiteUrl: optional(form, "websiteUrl") ?? null,
      sectorSlug: optional(form, "sectorSlug") ?? null,
      description: optional(form, "description") ?? null,
      registrationStatus: "unknown",
      registrationIdentifier: null,
    });
    organisationId = created.id;
  } catch (error) {
    back("/organisation", "error", messageOf(error));
  }
  revalidatePath("/organisation");
  redirect(
    `/organisation/${organisationId}?notice=${encodeURIComponent("Organisation created.")}`,
  );
}

export async function updateOrganisationAction(form: FormData): Promise<never> {
  const actor = await actorOrRedirect("/organisation");
  const organisationId = value(form, "organisationId");
  const path = `/organisation/${organisationId}/settings`;
  const db = getDatabase();

  return run(path, "Organisation updated.", async () => {
    await updateOrganisationProfile(db, actor, organisationId, {
      legalName: value(form, "legalName"),
      displayName: value(form, "displayName"),
      organisationTypeSlug: value(form, "organisationTypeSlug"),
      countryCode: value(form, "countryCode"),
      websiteUrl: optional(form, "websiteUrl") ?? null,
      sectorSlug: optional(form, "sectorSlug") ?? null,
      description: optional(form, "description") ?? null,
      registrationStatus:
        (value(form, "registrationStatus") as
          "unknown" | "unregistered" | "pending" | "registered" | "verified") ||
        "unknown",
      registrationIdentifier: optional(form, "registrationIdentifier") ?? null,
    });
    revalidatePath(`/organisation/${organisationId}`);
  });
}

export async function inviteMemberAction(form: FormData): Promise<never> {
  const actor = await actorOrRedirect("/organisation");
  const organisationId = value(form, "organisationId");
  const path = `/organisation/${organisationId}/members`;
  const db = getDatabase();

  let token: string;
  try {
    const created = await createInvitation(db, actor, {
      organisationId,
      email: value(form, "email"),
      role: value(form, "role") as "administrator" | "member" | "viewer",
    });
    token = created.token;
  } catch (error) {
    back(path, "error", messageOf(error));
  }
  revalidatePath(path);
  // The link is shown once. Only its hash is stored, so it cannot be recovered.
  redirect(
    `${path}?notice=${encodeURIComponent("Invitation created. Copy the link now.")}&invitation=${encodeURIComponent(token)}`,
  );
}

export async function revokeInvitationAction(form: FormData): Promise<never> {
  const actor = await actorOrRedirect("/organisation");
  const organisationId = value(form, "organisationId");
  const path = `/organisation/${organisationId}/members`;
  const db = getDatabase();

  return run(path, "Invitation revoked.", async () => {
    await revokeInvitation(db, actor, value(form, "invitationId"));
  });
}

export async function resendInvitationAction(form: FormData): Promise<never> {
  const actor = await actorOrRedirect("/organisation");
  const organisationId = value(form, "organisationId");
  const path = `/organisation/${organisationId}/members`;
  const db = getDatabase();

  let token: string;
  try {
    const resent = await resendInvitation(db, actor, value(form, "invitationId"));
    token = resent.token;
  } catch (error) {
    back(path, "error", messageOf(error));
  }
  revalidatePath(path);
  redirect(
    `${path}?notice=${encodeURIComponent("New link issued. The previous link no longer works.")}&invitation=${encodeURIComponent(token)}`,
  );
}

export async function changeRoleAction(form: FormData): Promise<never> {
  const actor = await actorOrRedirect("/organisation");
  const organisationId = value(form, "organisationId");
  const path = `/organisation/${organisationId}/members`;
  const db = getDatabase();

  return run(path, "Role updated.", async () => {
    await changeMemberRole(db, actor, {
      organisationId,
      targetUserId: value(form, "targetUserId"),
      role: value(form, "role") as "administrator" | "member" | "viewer",
    });
  });
}

export async function removeMemberAction(form: FormData): Promise<never> {
  const actor = await actorOrRedirect("/organisation");
  const organisationId = value(form, "organisationId");
  const path = `/organisation/${organisationId}/members`;
  const db = getDatabase();

  return run(path, "Member removed. Their access ends immediately.", async () => {
    await removeMember(db, actor, {
      organisationId,
      targetUserId: value(form, "targetUserId"),
    });
  });
}

export async function acceptInvitationAction(form: FormData): Promise<never> {
  const actor = await actorOrRedirect("/organisation");
  const token = value(form, "token");
  try {
    const accepted = await acceptInvitation(getDatabase(), actor, token);
    revalidatePath("/organisation");
    redirect(
      `/organisation/${accepted.organisationId}?notice=${encodeURIComponent("Invitation accepted.")}`,
    );
  } catch (error) {
    back(`/invitations/${token}`, "error", messageOf(error));
  }
}
