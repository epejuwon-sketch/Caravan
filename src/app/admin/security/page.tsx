import { redirect } from "next/navigation";

import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { AppError } from "@/lib/errors";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { getReadiness } from "@/modules/health/service";
import {
  listIntegrationHealth,
  paymentSafetySummary,
} from "@/modules/integrations/registry";

export const metadata = pageMetadata({
  title: "Security posture",
  description: "Observed security configuration.",
  path: "/admin/security",
  noindex: true,
});

export const dynamic = "force-dynamic";

const CONTROLS = [
  "Passwords are hashed with Argon2id; no plaintext password is stored.",
  "Sessions are signed JWTs with an absolute lifetime; the session cookie is httpOnly.",
  "Organisation permissions are checked in the service layer on every request.",
  "Reviewer actions require a specific permission and are recorded in the audit trail.",
  "A content security policy is applied to responses by src/proxy.ts.",
  "Uploads are not enabled, so no file reaches storage in this build.",
  "Integration credentials are read from the environment and never stored in the database or shown in the interface.",
  "Payment live mode is disabled unless BILLING_LIVE_ENABLED is set and billing is approved.",
] as const;

const NOT_ASSESSED = [
  "No independent penetration test has been run against this build.",
  "No dependency vulnerability scan is recorded in the repository.",
  "No backup restore rehearsal has been performed.",
  "Rate limiting is process-local, so it is not a defence across multiple instances.",
  "Multi-factor authentication is not implemented.",
  "Malware scanning is not implemented because uploads are disabled.",
] as const;

export default async function AdminSecurityPage() {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/admin/security");

  let integrations;
  try {
    integrations = await listIntegrationHealth(getDatabase(), actor);
  } catch (error) {
    if (error instanceof AppError && error.code === "FORBIDDEN") {
      redirect("/admin?error=Security%20posture%20requires%20security%20oversight.");
    }
    throw error;
  }

  const readiness = await getReadiness();
  const payments = paymentSafetySummary();

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Administration"
          title="Security posture"
          lead="This page states what the code does and what has not been assessed. It is not a certification, and it does not claim production readiness."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/admin", label: "Administration" },
            { href: "/admin/security", label: "Security posture" },
          ]}
        />
      </div>

      <Section eyebrow="Runtime" title="Current checks">
        <dl className="grid gap-3 text-sm sm:grid-cols-2">
          <div className="rounded-lg border border-caravan-line p-4">
            <dt className="text-xs tracking-[0.12em] text-caravan-muted uppercase">
              Configuration
            </dt>
            <dd className="mt-1 text-caravan-ink">{readiness.checks.config.state}</dd>
          </div>
          <div className="rounded-lg border border-caravan-line p-4">
            <dt className="text-xs tracking-[0.12em] text-caravan-muted uppercase">
              Database
            </dt>
            <dd className="mt-1 text-caravan-ink">{readiness.checks.database.state}</dd>
          </div>
          <div className="rounded-lg border border-caravan-line p-4">
            <dt className="text-xs tracking-[0.12em] text-caravan-muted uppercase">
              Payment mode
            </dt>
            <dd className="mt-1 text-caravan-ink">
              {payments.mode} · live {payments.liveEnabled ? "enabled" : "disabled"}
            </dd>
          </div>
          <div className="rounded-lg border border-caravan-line p-4">
            <dt className="text-xs tracking-[0.12em] text-caravan-muted uppercase">
              Build
            </dt>
            <dd className="mt-1 text-caravan-ink">
              {readiness.service.version} · {readiness.service.environment}
            </dd>
          </div>
        </dl>
        <p className="mt-3 text-xs text-caravan-muted">
          Checked {new Date(readiness.checkedAt).toLocaleString("en-GB")}.
        </p>
      </Section>

      <Section eyebrow="Integrations" title="Provider states">
        <ul className="flex flex-wrap gap-3 text-sm">
          {integrations.map((entry) => (
            <li
              key={entry.provider}
              className="rounded-lg border border-caravan-line px-3 py-2"
            >
              <span className="text-caravan-ink">{entry.name}:</span>{" "}
              <span className="text-caravan-muted">
                {entry.status.replace(/_/g, " ")}
              </span>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-xs text-caravan-muted">
          A connected state means a test passed, not that production use was approved.
        </p>
      </Section>

      <Section eyebrow="Implemented" title="Controls present in the code">
        <ul className="space-y-2 text-sm text-caravan-muted">
          {CONTROLS.map((control) => (
            <li key={control}>{control}</li>
          ))}
        </ul>
      </Section>

      <Section eyebrow="Not assessed" title="Known gaps">
        <ul className="space-y-2 text-sm text-caravan-warning">
          {NOT_ASSESSED.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
        <p className="mt-4 max-w-2xl text-sm text-caravan-muted">
          These gaps are recorded in the risk register and the verification ledger. They
          are not resolved by this page.
        </p>
      </Section>
    </>
  );
}
