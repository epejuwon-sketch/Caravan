import Link from "next/link";
import { notFound, redirect } from "next/navigation";

import {
  ApplicationWorkspace,
  type WorkspaceAward,
} from "@/components/applications/application-workspace";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { getActor } from "@/modules/auth/actor";
import { getAward } from "@/modules/applications/awards";
import { label } from "@/modules/applications/lifecycle";
import { getApplicationWorkspace } from "@/modules/applications/service";
import { getDatabase } from "@/modules/database/client";

export const dynamic = "force-dynamic";

export const metadata = pageMetadata({
  title: "Application workspace",
  description: "Prepare, submit and track one funding application.",
  path: "/applications",
  noindex: true,
});

interface PageProps {
  readonly params: Promise<{ applicationId: string }>;
}

export default async function ApplicationPage({ params }: PageProps) {
  const actor = await getActor();
  const { applicationId } = await params;
  if (!actor) redirect(`/login?next=/applications/${applicationId}`);

  const db = getDatabase();
  const workspace = await getApplicationWorkspace(db, actor, applicationId).catch(
    () => null,
  );
  if (!workspace) notFound();

  const awardView = await getAward(db, actor, applicationId).catch(() => null);
  const award: WorkspaceAward | null =
    awardView?.award === null || !awardView
      ? null
      : {
          amountMinor: awardView.award.amountMinor,
          currencyCode: awardView.award.currencyCode,
          verificationStatus: awardView.award.verificationStatus,
          awardedAt: awardView.award.awardedAt.toISOString(),
          evidenceNote: awardView.award.evidenceNote,
          disbursements: awardView.disbursements.map((row) => ({
            id: row.id,
            sequence: row.sequence,
            amountMinor: row.amountMinor,
            status: row.status,
          })),
          totals: awardView.totals,
        };

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Application"
          title={workspace.opportunity.title}
          lead={`${workspace.opportunity.providerName} · ${label(workspace.status)}${
            workspace.opportunity.closesAt
              ? ` · closes ${workspace.opportunity.closesAt.toISOString().slice(0, 10)}`
              : ""
          }`}
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/applications", label: "Applications" },
            { href: `/applications/${workspace.id}`, label: "This application" },
          ]}
        />
        <p className="mt-4 text-sm text-caravan-muted">
          <Link
            href={`/opportunities/${workspace.opportunity.slug}`}
            className="underline"
          >
            Read the opportunity record
          </Link>
        </p>
      </div>

      <Section title="Preparation and progress">
        <ApplicationWorkspace
          application={{
            id: workspace.id,
            status: workspace.status,
            attempt: workspace.attempt,
            reference: workspace.reference,
            submittedAt: workspace.submittedAt?.toISOString() ?? null,
            opportunity: {
              slug: workspace.opportunity.slug,
              title: workspace.opportunity.title,
              providerName: workspace.opportunity.providerName,
              closesAt: workspace.opportunity.closesAt?.toISOString() ?? null,
              applicationUrl: workspace.opportunity.applicationUrl,
            },
            checklist: workspace.checklist.map((item) => ({
              id: item.id,
              label: item.label,
              detail: item.detail,
              status: item.status,
            })),
            questions: workspace.questions.map((question) => ({
              id: question.id,
              prompt: question.prompt,
              guidance: question.guidance,
              questionType: question.questionType,
              required: question.required,
              wordLimit: question.wordLimit,
              characterLimit: question.characterLimit,
              response: question.response
                ? {
                    body: question.response.body,
                    status: question.response.status,
                    version: question.response.version,
                  }
                : null,
            })),
            budget: {
              requestedAmountMinor: workspace.budget.requestedAmountMinor,
              currencyCode: workspace.budget.currencyCode,
              lines: workspace.budget.lines.map((line) => ({
                id: line.id,
                label: line.label,
                quantity: line.quantity,
                unitCostMinor: line.unitCostMinor,
                totalMinor: line.totalMinor,
                contribution: line.contribution,
              })),
            },
            tasks: workspace.tasks.map((task) => ({
              id: task.id,
              title: task.title,
              status: task.status,
              dueAt: task.dueAt?.toISOString() ?? null,
              dueSource: task.dueSource,
            })),
            award,
            history: workspace.history.map((entry) => ({
              id: entry.id,
              fromStatus: entry.fromStatus,
              toStatus: entry.toStatus,
              actorCapability: entry.actorCapability,
              note: entry.note,
              createdAt: entry.createdAt.toISOString(),
            })),
            allowedTransitions: workspace.allowedTransitions,
          }}
        />
      </Section>
    </>
  );
}
