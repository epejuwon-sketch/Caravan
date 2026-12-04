import Link from "next/link";
import { redirect } from "next/navigation";

import {
  ReadinessWorkspace,
  type ReadinessRequirementItem,
} from "@/components/readiness/readiness-workspace";
import { PageHeader } from "@/components/ui/page-header";
import { Card, Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { getActor } from "@/modules/auth/actor";
import { assessOpportunity } from "@/modules/assessment/engine";
import { getDatabase } from "@/modules/database/client";
import { listCountries } from "@/modules/database/repositories/geography";
import { listApplicantTypes } from "@/modules/database/repositories/reference";
import { listActions } from "@/modules/readiness/actions";
import { assessReadiness } from "@/modules/readiness/service";
import { templateFor } from "@/modules/readiness/templates";
import { getProfile } from "@/modules/profiles/service";

export const dynamic = "force-dynamic";

export const metadata = pageMetadata({
  title: "Funding readiness",
  description:
    "Check what you already have ready for funding applications and what is still missing.",
  path: "/readiness",
  noindex: true,
});

interface RouteParams {
  readonly searchParams: Promise<{
    organisation?: string;
    opportunity?: string;
  }>;
}

export default async function ReadinessPage({ searchParams }: RouteParams) {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/readiness");

  const params = await searchParams;
  const organisationId = params.organisation;
  const opportunityId = params.opportunity;
  const db = getDatabase();

  const [applicantTypes, countries] = await Promise.all([
    listApplicantTypes(db, { activeOnly: true }),
    listCountries(db),
  ]);

  const profile = await getProfile(
    db,
    actor,
    organisationId
      ? { ownerType: "organisation", organisationId }
      : { ownerType: "individual" },
  ).catch(() => null);

  const readiness = await assessReadiness(db, actor, {
    organisationId,
    opportunityId,
  }).catch(() => null);

  const actions = await listActions(db, actor, { opportunityId }).catch(() => []);

  const eligibility = opportunityId
    ? await assessOpportunity(db, actor, { opportunityId, organisationId }).catch(
        () => null,
      )
    : null;

  const claimable = new Set(
    profile
      ? templateFor(profile.ownerType, profile.applicantTypeSlug)
          .requirements.filter((requirement) => requirement.profileField === null)
          .map((requirement) => requirement.code)
      : [],
  );

  const readinessProps = readiness
    ? {
        outcome: readiness.outcome,
        summary: readiness.summary,
        templateName: readiness.templateName,
        counts: readiness.counts,
        requirements: readiness.requirements.map(
          (requirement): ReadinessRequirementItem => ({
            code: requirement.code,
            name: requirement.name,
            mandatory: requirement.mandatory,
            status: requirement.status,
            explanation: requirement.explanation,
            claimable: claimable.has(requirement.code),
          }),
        ),
      }
    : null;

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Applicant workspace"
          title="Funding readiness"
          lead="What you have ready, what is missing, and the next steps that follow from your own eligibility profile."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/account", label: "Account" },
            { href: "/readiness", label: "Readiness" },
          ]}
        />
      </div>

      <Section eyebrow="Checklist" title="Your preparation">
        <Card>
          <ReadinessWorkspace
            organisationId={organisationId}
            opportunityId={opportunityId}
            applicantTypes={applicantTypes.map((type) => ({
              slug: type.slug,
              name: type.name,
            }))}
            countries={countries.map((country) => ({
              code: country.code,
              name: country.name,
            }))}
            profile={
              profile
                ? {
                    ownerType: profile.ownerType,
                    applicantTypeSlug: profile.applicantTypeSlug,
                    countryCode: profile.countryCode,
                    industrySectorSlug: profile.industrySectorSlug,
                    organisationSize: profile.organisationSize,
                    yearEstablished: profile.yearEstablished,
                    registrationStatus: profile.registrationStatus,
                    completeness: profile.completeness,
                  }
                : null
            }
            readiness={readinessProps}
            actions={actions.map((action) => ({
              id: action.id,
              title: action.title,
              description: action.description,
              reason: action.reason,
              priority: action.priority,
              status: action.status,
              dueAt: action.dueAt ? action.dueAt.toISOString() : null,
            }))}
            eligibility={
              eligibility
                ? { outcome: eligibility.outcome, summary: eligibility.summary }
                : null
            }
          />
        </Card>
        <p className="mt-6 text-sm text-caravan-muted">
          Browse the catalogue to find an opportunity to plan for:{" "}
          <Link href="/opportunities" className="text-caravan-gold-bright underline">
            view opportunities
          </Link>
          .
        </p>
      </Section>
    </>
  );
}
