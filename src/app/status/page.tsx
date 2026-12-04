import type { Metadata } from "next";

import { StatusBadge } from "@/components/status-badge";
import { getReadiness } from "@/modules/health/service";

export const dynamic = "force-dynamic";

export const metadata: Metadata = {
  title: "System status",
  description: "Live dependency readiness for the CARAVAN foundation build.",
  robots: { index: false, follow: false },
};

const CHECK_LABELS: readonly (readonly [string, string])[] = [
  ["config", "Configuration"],
  ["database", "Database"],
  ["migrations", "Migrations"],
  ["auth", "Authentication"],
  ["payments", "Payments"],
  ["storage", "Document storage"],
  ["email", "Email"],
  ["rateLimit", "Rate limits"],
  ["mfa", "Second factor"],
  ["scheduler", "Scheduled jobs"],
];

type Checks = Awaited<ReturnType<typeof getReadiness>>["checks"];

function detailFor(key: string, checks: Checks): string {
  switch (key) {
    case "config": {
      const { missingRequired, invalidRequired } = checks.config;
      if (missingRequired.length === 0 && invalidRequired.length === 0) {
        return "Required configuration present.";
      }
      return `Missing: ${missingRequired.join(", ") || "none"}. Invalid: ${
        invalidRequired.join(", ") || "none"
      }.`;
    }
    case "database":
      return checks.database.latencyMs === undefined
        ? `No connection${checks.database.code ? ` (${checks.database.code})` : ""}.`
        : `Responded in ${checks.database.latencyMs} ms.`;
    case "migrations": {
      const { applied, expected, detail } = checks.migrations;
      if (applied === undefined || applied === null) {
        return detail ?? "Migration state could not be read.";
      }
      return `${applied} of ${expected ?? "?"} applied${detail ? ` — ${detail}` : ""}.`;
    }
    case "auth":
      return checks.auth.detail;
    case "payments":
      return `Mode ${checks.payments.state}. Live billing enabled: ${
        checks.payments.liveEnabled ? "yes" : "no"
      }. Safe: ${checks.payments.safe ? "yes" : "no"}.`;
    case "storage":
      return checks.storage.detail;
    case "email":
      return checks.email.detail;
    case "rateLimit":
      return `${checks.rateLimit.detail} Backend: ${checks.rateLimit.backend}.`;
    case "mfa":
      return checks.mfa.detail;
    case "scheduler":
      return checks.scheduler.detail;
    default:
      return "";
  }
}

function stateFor(key: string, checks: Checks): string {
  switch (key) {
    case "config":
      return checks.config.state;
    case "database":
      return checks.database.state;
    case "migrations":
      return checks.migrations.state;
    case "auth":
      return checks.auth.state;
    case "payments":
      return checks.payments.state;
    case "storage":
      return checks.storage.state;
    case "email":
      return checks.email.state;
    case "rateLimit":
      return checks.rateLimit.state;
    case "mfa":
      return checks.mfa.state;
    case "scheduler":
      return checks.scheduler.state;
    default:
      return "UNKNOWN";
  }
}

export default async function StatusPage() {
  const report = await getReadiness();

  return (
    <div className="mx-auto w-full max-w-4xl px-6 py-16">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight">System status</h1>
          <p className="mt-2 text-sm text-caravan-muted">
            {report.service.name} {report.service.version} · commit{" "}
            <span className="font-mono">{report.service.commit.slice(0, 12)}</span> ·{" "}
            {report.service.environment}
          </p>
        </div>
        <StatusBadge state={report.status} />
      </div>

      <p className="mt-4 text-sm leading-relaxed text-caravan-muted">
        A status of READY means this build can serve what it currently claims to serve.
        Optional subsystems that are not part of this stage are reported as NOT CONFIGURED
        rather than hidden.
      </p>

      <div className="mt-8 overflow-hidden rounded-[var(--radius-card)] border border-caravan-line">
        <table className="w-full border-collapse text-left text-sm">
          <caption className="sr-only">
            Dependency readiness checks for the CARAVAN foundation build
          </caption>
          <thead className="bg-caravan-charcoal text-xs tracking-[0.12em] text-caravan-muted uppercase">
            <tr>
              <th scope="col" className="px-4 py-3 font-medium">
                Check
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                State
              </th>
              <th scope="col" className="px-4 py-3 font-medium">
                Detail
              </th>
            </tr>
          </thead>
          <tbody>
            {CHECK_LABELS.map(([key, label]) => (
              <tr key={key} className="border-t border-caravan-line align-top">
                <th scope="row" className="px-4 py-3 font-medium text-caravan-ink">
                  {label}
                </th>
                <td className="px-4 py-3">
                  <StatusBadge state={stateFor(key, report.checks)} />
                </td>
                <td className="px-4 py-3 text-caravan-muted">
                  {detailFor(key, report.checks)}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {report.blocking.length > 0 ? (
        <p className="mt-6 rounded-md border border-caravan-danger/40 bg-caravan-danger/10 px-4 py-3 text-sm text-caravan-danger">
          Blocking checks: {report.blocking.join(", ")}. The readiness endpoint returns
          HTTP 503 while any of these remain.
        </p>
      ) : null}

      <details className="mt-8 rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal p-4">
        <summary className="cursor-pointer text-sm font-medium text-caravan-ink">
          Raw readiness report
        </summary>
        <pre className="mt-4 overflow-x-auto text-xs leading-relaxed text-caravan-muted">
          {JSON.stringify(report, null, 2)}
        </pre>
      </details>
    </div>
  );
}
