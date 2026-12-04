import Link from "next/link";

import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { describeInvitationToken } from "@/modules/organisations/invitations";

import { acceptInvitationAction } from "../../organisation/actions";

export const metadata = pageMetadata({
  title: "Accept invitation",
  description: "Accept an organisation invitation.",
  path: "/invitations",
  noindex: true,
});

export const dynamic = "force-dynamic";

export default async function AcceptInvitationPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { token } = await params;
  const query = await searchParams;
  const error = typeof query.error === "string" ? query.error : undefined;
  const actor = await getActor();
  const invitation = await describeInvitationToken(getDatabase(), token);

  if (!invitation) {
    return (
      <>
        <div className="mx-auto w-full max-w-6xl px-6">
          <PageHeader
            eyebrow="Invitation"
            title="This link is not usable"
            lead="It may have expired, been revoked, or already been accepted."
            crumbs={[{ href: "/", label: "Home" }]}
          />
        </div>
        <Section>
          <EmptyState
            title="Ask for a new invitation"
            description="An organisation owner or administrator can issue a new link."
            action={
              <Link className="text-caravan-gold" href="/organisation">
                Go to organisations
              </Link>
            }
          />
        </Section>
      </>
    );
  }

  const emailMatches = actor
    ? actor.email.toLowerCase() === invitation.email.toLowerCase()
    : false;

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Invitation"
          title={`Join ${invitation.organisationName}`}
          lead={`This invitation was issued to ${invitation.email} for the role of ${invitation.role}. It expires on ${new Date(invitation.expiresAt).toLocaleDateString("en-GB")}.`}
          crumbs={[{ href: "/", label: "Home" }]}
        />
      </div>

      {error ? (
        <p className="mx-auto mt-6 w-full max-w-6xl px-6 text-sm text-caravan-gold">
          {error}
        </p>
      ) : null}

      <Section eyebrow="Accept" title="Confirm your membership">
        {!actor ? (
          <p className="text-sm text-caravan-muted">
            <Link
              className="text-caravan-gold"
              href={`/login?next=${encodeURIComponent(`/invitations/${token}`)}`}
            >
              Sign in
            </Link>{" "}
            with {invitation.email} to accept.
          </p>
        ) : !emailMatches ? (
          <p className="max-w-2xl text-sm text-caravan-muted">
            You are signed in as {actor.email}. This invitation is for {invitation.email}.
            Sign in with the invited address, or ask for an invitation to your own
            address.
          </p>
        ) : (
          <form action={acceptInvitationAction} className="space-y-4">
            <input type="hidden" name="token" value={token} />
            <p className="max-w-2xl text-sm text-caravan-muted">
              Accepting adds you to the organisation with the role shown above. An owner
              or administrator can change that role later, and removing you ends access
              immediately.
            </p>
            <button
              type="submit"
              className="rounded-full bg-caravan-gold px-5 py-2 text-sm font-semibold text-caravan-black hover:bg-caravan-gold-bright"
            >
              Accept invitation
            </button>
          </form>
        )}
      </Section>
    </>
  );
}
