import { notFound, redirect } from "next/navigation";

import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { AppError } from "@/lib/errors";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { listInvitations } from "@/modules/organisations/invitations";
import {
  getOrganisationOverview,
  listOrganisationMembersForWorkspace,
} from "@/modules/organisations/service";

import {
  changeRoleAction,
  inviteMemberAction,
  removeMemberAction,
  resendInvitationAction,
  revokeInvitationAction,
} from "../../actions";

export const metadata = pageMetadata({
  title: "Organisation members",
  description: "Members, roles and invitations.",
  path: "/organisation",
  noindex: true,
});

export const dynamic = "force-dynamic";

const ROLE_OPTIONS = ["administrator", "member", "viewer"] as const;

export default async function OrganisationMembersPage({
  params,
  searchParams,
}: {
  params: Promise<{ organisationId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await getActor();
  const { organisationId } = await params;
  if (!actor) redirect(`/login?next=/organisation/${organisationId}/members`);

  const db = getDatabase();
  let overview;
  try {
    overview = await getOrganisationOverview(db, actor, organisationId);
  } catch (error) {
    if (error instanceof AppError && error.code === "NOT_FOUND") notFound();
    throw error;
  }

  const members = await listOrganisationMembersForWorkspace(db, actor, organisationId);
  const invitations = overview.can.manageMembers
    ? await listInvitations(db, actor, organisationId)
    : [];
  const query = await searchParams;
  const notice = typeof query.notice === "string" ? query.notice : undefined;
  const error = typeof query.error === "string" ? query.error : undefined;
  const issuedToken = typeof query.invitation === "string" ? query.invitation : undefined;

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Organisation"
          title="Members and invitations"
          lead="Roles are fixed and permission-checked on the server. A member cannot grant a role at or above their own, and ownership moves only through a transfer."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/organisation", label: "Organisations" },
            {
              href: `/organisation/${organisationId}`,
              label: overview.organisation.displayName,
            },
            { href: `/organisation/${organisationId}/members`, label: "Members" },
          ]}
        />
      </div>

      {notice ? (
        <p className="mx-auto mt-6 w-full max-w-6xl px-6 text-sm text-caravan-ink">
          {notice}
        </p>
      ) : null}
      {error ? (
        <p className="mx-auto mt-6 w-full max-w-6xl px-6 text-sm text-caravan-gold">
          {error}
        </p>
      ) : null}

      {issuedToken ? (
        <Section eyebrow="Invitation link" title="Copy this link now">
          <p className="text-sm text-caravan-muted">
            The link is shown once and stored only as a hash. Email delivery is not
            configured in this build, so send this link to the invitee yourself.
          </p>
          <code className="mt-3 block overflow-x-auto rounded-md border border-caravan-line bg-caravan-black p-3 text-sm text-caravan-ink">
            /invitations/{issuedToken}
          </code>
        </Section>
      ) : null}

      {overview.can.manageMembers ? (
        <Section eyebrow="Invite" title="Invite a team member">
          <form
            action={inviteMemberAction}
            className="flex max-w-2xl flex-wrap items-end gap-3"
          >
            <input type="hidden" name="organisationId" value={organisationId} />
            <label className="min-w-64 flex-1 text-sm">
              <span className="text-caravan-muted">Email address</span>
              <input
                className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
                name="email"
                type="email"
                required
                maxLength={320}
              />
            </label>
            <label className="text-sm">
              <span className="text-caravan-muted">Role</span>
              <select
                className="mt-1 rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-caravan-ink"
                name="role"
                defaultValue="member"
              >
                {ROLE_OPTIONS.filter((role) =>
                  overview.role === "owner" ? true : role !== "administrator",
                ).map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
            </label>
            <button
              type="submit"
              className="rounded-full bg-caravan-gold px-5 py-2 text-sm font-semibold text-caravan-black hover:bg-caravan-gold-bright"
            >
              Create invitation
            </button>
          </form>
          <p className="mt-3 text-xs text-caravan-muted">
            Invitations expire after seven days and can be used once, by the address they
            were issued to.
          </p>
        </Section>
      ) : null}

      <Section eyebrow="Team" title="Current members">
        <ul className="divide-y divide-caravan-line/60 rounded-lg border border-caravan-line">
          {members.map((member) => (
            <li
              key={member.membershipId}
              className="flex flex-wrap items-center justify-between gap-3 p-4"
            >
              <div>
                <p className="text-sm text-caravan-ink">
                  {member.userId ? "Member" : (member.invitedEmail ?? "Invitation")}
                  {member.userId === actor.userId ? " (you)" : ""}
                </p>
                <p className="text-xs text-caravan-muted">
                  {member.status} · {member.role}
                  {member.joinedAt
                    ? ` · joined ${new Date(member.joinedAt).toLocaleDateString("en-GB")}`
                    : ""}
                </p>
              </div>
              {overview.can.manageMembers &&
              member.role !== "owner" &&
              member.userId !== actor.userId &&
              member.status === "active" ? (
                <div className="flex items-center gap-2">
                  <form action={changeRoleAction} className="flex items-center gap-2">
                    <input type="hidden" name="organisationId" value={organisationId} />
                    <input
                      type="hidden"
                      name="targetUserId"
                      value={member.userId ?? ""}
                    />
                    <select
                      className="rounded-md border border-caravan-line bg-caravan-black px-2 py-1 text-xs text-caravan-ink"
                      name="role"
                      defaultValue={member.role === "viewer" ? "viewer" : member.role}
                    >
                      {ROLE_OPTIONS.filter((role) =>
                        overview.role === "owner" ? true : role !== "administrator",
                      ).map((role) => (
                        <option key={role} value={role}>
                          {role}
                        </option>
                      ))}
                    </select>
                    <button className="text-xs text-caravan-gold" type="submit">
                      Change role
                    </button>
                  </form>
                  <form action={removeMemberAction}>
                    <input type="hidden" name="organisationId" value={organisationId} />
                    <input
                      type="hidden"
                      name="targetUserId"
                      value={member.userId ?? ""}
                    />
                    <button className="text-xs text-caravan-gold" type="submit">
                      Remove
                    </button>
                  </form>
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </Section>

      {overview.can.manageMembers ? (
        <Section eyebrow="Invitations" title="Pending and past invitations">
          {invitations.length === 0 ? (
            <EmptyState
              title="No invitations yet"
              description="Invitations you create appear here with their expiry and status."
            />
          ) : (
            <ul className="divide-y divide-caravan-line/60 rounded-lg border border-caravan-line">
              {invitations.map((invitation) => (
                <li
                  key={invitation.id}
                  className="flex flex-wrap items-center justify-between gap-3 p-4"
                >
                  <div>
                    <p className="text-sm text-caravan-ink">{invitation.email}</p>
                    <p className="text-xs text-caravan-muted">
                      {invitation.role} · {invitation.status} · expires{" "}
                      {new Date(invitation.expiresAt).toLocaleDateString("en-GB")}
                    </p>
                  </div>
                  {invitation.status === "pending" || invitation.status === "expired" ? (
                    <div className="flex gap-3">
                      <form action={resendInvitationAction}>
                        <input
                          type="hidden"
                          name="organisationId"
                          value={organisationId}
                        />
                        <input type="hidden" name="invitationId" value={invitation.id} />
                        <button className="text-xs text-caravan-gold" type="submit">
                          Issue new link
                        </button>
                      </form>
                      <form action={revokeInvitationAction}>
                        <input
                          type="hidden"
                          name="organisationId"
                          value={organisationId}
                        />
                        <input type="hidden" name="invitationId" value={invitation.id} />
                        <button className="text-xs text-caravan-gold" type="submit">
                          Revoke
                        </button>
                      </form>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </Section>
      ) : null}
    </>
  );
}
