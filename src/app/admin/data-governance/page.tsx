import { redirect } from "next/navigation";

import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { AppError } from "@/lib/errors";
import { getDataGovernanceFacts } from "@/modules/admin/overview";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";

export const metadata = pageMetadata({
  title: "Data governance",
  description: "Data categories, retention and subject rights.",
  path: "/admin/data-governance",
  noindex: true,
});

export const dynamic = "force-dynamic";

const CATEGORIES = [
  "Account: email address, display name, password hash, session records.",
  "Organisation: legal and trading name, type, country, optional registration identifier and description.",
  "Applications: opportunity reference, status history, narratives, budget lines, tasks and internal notes.",
  "Readiness: requirement claims, applicant notes and reviewer decisions.",
  "Audit: actor, action, entity reference, result and size-limited metadata.",
  "Documents: none. Upload is not enabled, so no applicant file is stored.",
] as const;

const IMPLEMENTED = [
  "Self-service export: an account holder can download their own records as JSON at /account/privacy. Secrets and other people's records are excluded.",
  "Self-service erasure: an account holder can erase their own account. Accounts holding an application, a document or an organisation they own are refused and sent to the operator.",
  "Retention job: expired sign-in tokens and expired sessions are deleted automatically. Protected categories are never deleted by code.",
  "Every erasure writes a privacy.erasure_completed audit event with the reason and the counts.",
] as const;

const GAPS = [
  "No consent record is captured at registration; acceptance of terms is not stored.",
  "No self-service rectification for account-level fields; support handles them.",
  "No cooling-off period before erasure completes.",
  "No backup or restore procedure is configured in the repository.",
] as const;

export default async function AdminDataGovernancePage() {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/admin/data-governance");

  let facts;
  try {
    facts = await getDataGovernanceFacts(getDatabase(), actor);
  } catch (error) {
    if (error instanceof AppError && error.code === "FORBIDDEN") {
      redirect("/admin?error=Data%20governance%20requires%20its%20own%20permission.");
    }
    throw error;
  }

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Administration"
          title="Data governance"
          lead="What CARAVAN stores, what it does not store, and which obligations are not yet implemented."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/admin", label: "Administration" },
            { href: "/admin/data-governance", label: "Data governance" },
          ]}
        />
      </div>

      <Section eyebrow="Stored records" title="Current volume">
        <dl className="grid gap-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
          {[
            ["Accounts", facts.counts.users],
            ["Organisations", facts.counts.organisations],
            ["Documents", facts.counts.documents],
            ["Audit events", facts.counts.auditEvents],
          ].map(([label, value]) => (
            <div
              key={String(label)}
              className="rounded-lg border border-caravan-line p-4"
            >
              <dt className="text-xs tracking-[0.12em] text-caravan-muted uppercase">
                {label}
              </dt>
              <dd className="mt-1 text-2xl font-semibold text-caravan-ink">{value}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-caravan-muted">
          A document count of zero is expected: the upload feature is disabled.
        </p>
      </Section>

      <Section eyebrow="Categories" title="What is stored">
        <ul className="space-y-2 text-sm text-caravan-muted">
          {CATEGORIES.map((category) => (
            <li key={category}>{category}</li>
          ))}
        </ul>
      </Section>

      <Section eyebrow="Obligations" title="Implemented">
        <ul className="space-y-2 text-sm text-caravan-muted">
          {IMPLEMENTED.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </Section>

      <Section eyebrow="Obligations" title="Not yet implemented">
        <ul className="space-y-2 text-sm text-caravan-warning">
          {GAPS.map((gap) => (
            <li key={gap}>{gap}</li>
          ))}
        </ul>
        <p className="mt-4 max-w-2xl text-sm text-caravan-muted">
          These items need legal and operational decisions before they can be built. They
          are listed in the roadmap and the risk register.
        </p>
      </Section>
    </>
  );
}
