import { redirect } from "next/navigation";

import { PageHeader } from "@/components/ui/page-header";
import { Section } from "@/components/ui/section";
import { pageMetadata } from "@/lib/seo";
import { AppError } from "@/lib/errors";
import { getActor } from "@/modules/auth/actor";
import { getDatabase } from "@/modules/database/client";
import { INTEGRATION_CATALOGUE } from "@/modules/integrations/catalogue";
import {
  listIntegrationHealth,
  paymentSafetySummary,
} from "@/modules/integrations/registry";

import {
  approveIntegrationAction,
  configureIntegrationAction,
  disconnectIntegrationAction,
  testIntegrationAction,
} from "../actions";

export const metadata = pageMetadata({
  title: "Integrations",
  description: "Integration configuration and verification.",
  path: "/admin/integrations",
  noindex: true,
});

export const dynamic = "force-dynamic";

const STATUS_STYLES: Record<string, string> = {
  CONNECTED: "text-caravan-success",
  CONFIGURED: "text-caravan-gold",
  PENDING_VERIFICATION: "text-caravan-gold",
  DEGRADED: "text-caravan-warning",
  NOT_CONFIGURED: "text-caravan-muted",
  DISCONNECTED: "text-caravan-muted",
  DISABLED: "text-caravan-muted",
  BLOCKED: "text-caravan-danger",
};

export default async function AdminIntegrationsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const actor = await getActor();
  if (!actor) redirect("/login?next=/admin/integrations");

  let entries;
  try {
    entries = await listIntegrationHealth(getDatabase(), actor);
  } catch (error) {
    if (error instanceof AppError && error.code === "FORBIDDEN") {
      redirect("/admin?error=Integration%20health%20requires%20platform%20operation.");
    }
    throw error;
  }

  const query = await searchParams;
  const notice = typeof query.notice === "string" ? query.notice : undefined;
  const error = typeof query.error === "string" ? query.error : undefined;
  const payments = paymentSafetySummary();
  const definitions = new Map(
    INTEGRATION_CATALOGUE.map((definition) => [definition.provider, definition] as const),
  );

  return (
    <>
      <div className="mx-auto w-full max-w-6xl px-6">
        <PageHeader
          eyebrow="Administration"
          title="Integrations"
          lead="Status is derived from the environment and recorded tests. A saved key is not a connection, and a passed test is not production approval."
          crumbs={[
            { href: "/", label: "Home" },
            { href: "/admin", label: "Administration" },
            { href: "/admin/integrations", label: "Integrations" },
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

      <Section eyebrow="Payments" title="Payment operating mode">
        <p className="text-sm text-caravan-muted">
          Mode: <span className="text-caravan-ink">{payments.mode}</span> · live billing{" "}
          {payments.liveEnabled ? "enabled" : "disabled"} · Paystack{" "}
          {payments.paystackConfigured ? "configured" : "not configured"} · Flutterwave{" "}
          {payments.flutterwaveConfigured ? "configured" : "not configured"}
        </p>
        <p className="mt-2 text-xs text-caravan-muted">
          This page never starts a charge, transfer or refund. Live mode stays disabled
          until billing is approved.
        </p>
      </Section>

      <Section eyebrow="Catalogue" title="Providers">
        <ul className="space-y-4">
          {entries.map((entry) => {
            const definition = definitions.get(entry.provider);
            return (
              <li
                key={entry.provider}
                className="rounded-lg border border-caravan-line p-5"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <div>
                    <p className="text-sm font-medium text-caravan-ink">{entry.name}</p>
                    <p className="text-xs text-caravan-muted">
                      {entry.category} · {entry.purpose}
                    </p>
                  </div>
                  <p
                    className={`text-xs tracking-[0.12em] uppercase ${STATUS_STYLES[entry.status] ?? ""}`}
                  >
                    {entry.status.replace(/_/g, " ")}
                  </p>
                </div>

                <dl className="mt-3 grid gap-2 text-xs text-caravan-muted sm:grid-cols-2">
                  <div>
                    <dt className="inline text-caravan-ink">Recorded: </dt>
                    <dd className="inline">{entry.recordedStatus ?? "none"}</dd>
                  </div>
                  <div>
                    <dt className="inline text-caravan-ink">Last checked: </dt>
                    <dd className="inline">
                      {entry.lastCheckedAt
                        ? new Date(entry.lastCheckedAt).toLocaleString("en-GB")
                        : "never"}
                    </dd>
                  </div>
                  <div>
                    <dt className="inline text-caravan-ink">Last success: </dt>
                    <dd className="inline">
                      {entry.lastSuccessAt
                        ? new Date(entry.lastSuccessAt).toLocaleString("en-GB")
                        : "never"}
                    </dd>
                  </div>
                  <div>
                    <dt className="inline text-caravan-ink">Production approval: </dt>
                    <dd className="inline">
                      {entry.productionApprovedAt
                        ? new Date(entry.productionApprovedAt).toLocaleDateString("en-GB")
                        : "not approved"}
                    </dd>
                  </div>
                </dl>

                <div className="mt-3 text-xs text-caravan-muted">
                  <p className="text-caravan-ink">Required environment</p>
                  <ul className="mt-1 flex flex-wrap gap-2">
                    {entry.requiredEnv.length === 0 ? <li>none</li> : null}
                    {entry.requiredEnv.map((key) => (
                      <li
                        key={key.key}
                        className={key.present ? "text-caravan-success" : ""}
                      >
                        {key.key}: {key.present ? "present" : "missing"}
                      </li>
                    ))}
                  </ul>
                  {entry.secretEnv.length > 0 ? (
                    <p className="mt-2">
                      Secret values are read from the environment and never displayed or
                      stored here.
                    </p>
                  ) : null}
                </div>

                {entry.notes.length > 0 ? (
                  <ul className="mt-3 space-y-1 text-xs text-caravan-warning">
                    {entry.notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                ) : null}

                <p className="mt-3 text-xs text-caravan-muted">
                  Next: {entry.requiredAction}
                </p>

                {definition && definition.configFields.length > 0 ? (
                  <form
                    action={configureIntegrationAction}
                    className="mt-4 flex flex-wrap items-end gap-3"
                  >
                    <input type="hidden" name="provider" value={entry.provider} />
                    {definition.configFields.map((field) => (
                      <label key={field.key} className="text-xs">
                        <span className="text-caravan-muted">{field.label}</span>
                        {field.kind === "select" ? (
                          <select
                            className="mt-1 block rounded-md border border-caravan-line bg-caravan-black px-2 py-1 text-caravan-ink"
                            name={field.key}
                            defaultValue={String(entry.configuration[field.key] ?? "")}
                          >
                            <option value="">Choose</option>
                            {field.options?.map((option) => (
                              <option key={option} value={option}>
                                {option}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            className="mt-1 block rounded-md border border-caravan-line bg-caravan-black px-2 py-1 text-caravan-ink"
                            name={field.key}
                            defaultValue={String(entry.configuration[field.key] ?? "")}
                          />
                        )}
                      </label>
                    ))}
                    <button
                      type="submit"
                      className="rounded-full bg-caravan-gold px-3 py-1 text-xs font-semibold text-caravan-black"
                    >
                      Save configuration
                    </button>
                  </form>
                ) : null}

                <div className="mt-4 flex flex-wrap gap-3 text-xs">
                  {entry.testable ? (
                    <form action={testIntegrationAction}>
                      <input type="hidden" name="provider" value={entry.provider} />
                      <button className="text-caravan-gold" type="submit">
                        Run connection test
                      </button>
                    </form>
                  ) : (
                    <span className="text-caravan-muted">
                      No connection test in this build
                    </span>
                  )}
                  {entry.status === "CONNECTED" && !entry.productionApprovedAt ? (
                    <form action={approveIntegrationAction}>
                      <input type="hidden" name="provider" value={entry.provider} />
                      <button className="text-caravan-gold" type="submit">
                        Approve production use
                      </button>
                    </form>
                  ) : null}
                  {entry.recordedStatus && entry.recordedStatus !== "DISCONNECTED" ? (
                    <form action={disconnectIntegrationAction}>
                      <input type="hidden" name="provider" value={entry.provider} />
                      <button className="text-caravan-muted" type="submit">
                        Disconnect
                      </button>
                    </form>
                  ) : null}
                  {entry.documentationPath ? (
                    <a className="text-caravan-gold" href={entry.documentationPath}>
                      Documentation
                    </a>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ul>
      </Section>
    </>
  );
}
