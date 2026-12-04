import Link from "next/link";
import { redirect } from "next/navigation";

import { EmptyState } from "@/components/ui/empty-state";
import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { AppError } from "@/lib/errors";
import { listApplicationsForReview } from "@/modules/applications/review";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";

export const metadata = pageMetadata({
  title: "Application review",
  description: "Applications awaiting a reviewer decision.",
  path: "/admin/applications",
  noindex: true,
});

export const dynamic = "force-dynamic";

export default async function AdminApplicationsPage() {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/admin/applications");

  let queue;
  try {
    queue = await listApplicationsForReview(getDatabase(), actor, 100);
  } catch (error) {
    if (error instanceof AppError && error.code === "FORBIDDEN") {
      redirect("/admin?error=Application%20review%20requires%20its%20own%20permission.");
    }
    throw error;
  }

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Administration"
          title="Application review"
          lead="Reviewers see the applicant's own record. An applicant cannot see internal notes, and a reviewer cannot approve their own application."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/admin", label: "Administration" },
            { href: "/admin/applications", label: "Application review" },
          ]}
        />
      </div>

      <Section eyebrow="Queue" title={`${queue.length} application(s) in progress`}>
        {queue.length === 0 ? (
          <EmptyState
            title="No applications waiting"
            description="Submitted applications appear here while they are in progress."
          />
        ) : (
          <ul className="divide-y divide-caravan-line/60 rounded-lg border border-caravan-line">
            {queue.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-3 p-4"
              >
                <div>
                  <Link
                    className="text-sm text-caravan-gold"
                    href={`/admin/applications/${entry.id}`}
                  >
                    {entry.opportunityTitle}
                  </Link>
                  <p className="text-xs text-caravan-muted">
                    {entry.providerName} · updated{" "}
                    {new Date(entry.updatedAt).toLocaleDateString("en-GB")}
                  </p>
                </div>
                <span className="text-xs tracking-[0.12em] text-caravan-gold uppercase">
                  {entry.status.replace(/_/g, " ")}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Section>
    </>
  );
}
