"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { sendJson } from "@/lib/auth-client";

export interface ReadinessRequirementItem {
  readonly code: string;
  readonly name: string;
  readonly mandatory: boolean;
  readonly status: "missing" | "provided" | "not_applicable" | "needs_review";
  readonly explanation: string;
  readonly claimable: boolean;
}

export interface ActionItem {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly reason: string;
  readonly priority: "high" | "medium" | "low";
  readonly status: "open" | "in_progress" | "done" | "dismissed";
  readonly dueAt: string | null;
}

export interface ReadinessWorkspaceProps {
  readonly organisationId?: string | undefined;
  readonly opportunityId?: string | undefined;
  readonly applicantTypes: readonly { slug: string; name: string }[];
  readonly countries: readonly { code: string; name: string }[];
  readonly profile: {
    readonly ownerType: "individual" | "organisation";
    readonly applicantTypeSlug: string;
    readonly countryCode: string | null;
    readonly industrySectorSlug: string | null;
    readonly organisationSize: string | null;
    readonly yearEstablished: number | null;
    readonly registrationStatus: string | null;
    readonly completeness: string;
  } | null;
  readonly readiness: {
    readonly outcome: string;
    readonly summary: string;
    readonly templateName: string;
    readonly counts: {
      total: number;
      satisfied: number;
      missing: number;
      needingReview: number;
      notApplicable: number;
    };
    readonly requirements: readonly ReadinessRequirementItem[];
  } | null;
  readonly actions: readonly ActionItem[];
  readonly eligibility: {
    readonly outcome: string;
    readonly summary: string;
  } | null;
}

type Status =
  | { kind: "idle" }
  | { kind: "busy"; what: string }
  | { kind: "error"; message: string }
  | { kind: "saved"; message: string };

const SIZES = ["micro", "small", "medium", "large"] as const;
const REGISTRATION = [
  "unknown",
  "unregistered",
  "pending",
  "registered",
  "verified",
] as const;

export function ReadinessWorkspace(props: ReadinessWorkspaceProps) {
  const router = useRouter();
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  const organisationId = props.organisationId;

  async function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const text = (name: string) => String(data.get(name) ?? "").trim();
    const year = text("yearEstablished");

    setStatus({ kind: "busy", what: "Saving profile" });
    const result = await sendJson<{ profile: unknown }>(
      "/api/v1/profiles",
      {
        ownerType: organisationId ? "organisation" : "individual",
        ...(organisationId ? { organisationId } : {}),
        applicantTypeSlug: text("applicantTypeSlug"),
        countryCode: text("countryCode") || null,
        industrySectorSlug: text("industrySectorSlug") || null,
        organisationSize: text("organisationSize") || null,
        yearEstablished: year ? Number(year) : null,
        registrationStatus: text("registrationStatus") || null,
        fundingObjectives: text("fundingObjectives")
          ? [text("fundingObjectives").slice(0, 120)]
          : [],
      },
      "PATCH",
    );
    if (result.ok) {
      setStatus({ kind: "saved", message: "Profile saved." });
      router.refresh();
    } else {
      setStatus({ kind: "error", message: result.error.message });
    }
  }

  async function recordClaim(code: string, claim: "provided" | "not_applicable") {
    setStatus({ kind: "busy", what: "Recording readiness" });
    const result = await sendJson<{ recorded: boolean }>("/api/v1/readiness/claims", {
      ...(organisationId ? { organisationId } : {}),
      requirementCode: code,
      status: claim,
    });
    if (result.ok) {
      setStatus({ kind: "saved", message: "Readiness updated." });
      router.refresh();
    } else {
      setStatus({ kind: "error", message: result.error.message });
    }
  }

  async function buildPlan() {
    if (!props.opportunityId) return;
    setStatus({ kind: "busy", what: "Building your plan" });
    const result = await sendJson<{ actions: ActionItem[] }>("/api/v1/actions/plan", {
      opportunityId: props.opportunityId,
      ...(organisationId ? { organisationId } : {}),
    });
    if (result.ok) {
      setStatus({ kind: "saved", message: "Plan updated." });
      router.refresh();
    } else {
      setStatus({ kind: "error", message: result.error.message });
    }
  }

  async function updateAction(id: string, next: ActionItem["status"]) {
    setStatus({ kind: "busy", what: "Updating action" });
    const result = await sendJson<{ action: ActionItem }>(
      `/api/v1/actions/${id}`,
      { status: next },
      "PATCH",
    );
    if (result.ok) {
      setStatus({ kind: "saved", message: "Action updated." });
      router.refresh();
    } else {
      setStatus({ kind: "error", message: result.error.message });
    }
  }

  const profile = props.profile;

  return (
    <div className="space-y-12">
      <section aria-labelledby="profile-heading">
        <h2 id="profile-heading" className="text-lg font-semibold text-caravan-ink">
          Eligibility profile
        </h2>
        <p className="mt-2 max-w-2xl text-sm leading-relaxed text-caravan-muted">
          Readiness is judged only against information you record here. Nothing is shared
          with a funder and nothing is verified automatically.
        </p>
        <form onSubmit={saveProfile} className="mt-6 grid max-w-3xl gap-4 sm:grid-cols-2">
          <label className="text-sm text-caravan-muted">
            Applicant type
            <select
              name="applicantTypeSlug"
              defaultValue={profile?.applicantTypeSlug ?? "individuals"}
              className="mt-1 w-full rounded-lg border border-caravan-line bg-caravan-black/60 px-3 py-2 text-caravan-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-caravan-gold"
              required
            >
              {props.applicantTypes.map((type) => (
                <option key={type.slug} value={type.slug}>
                  {type.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm text-caravan-muted">
            Country
            <select
              name="countryCode"
              defaultValue={profile?.countryCode ?? "NG"}
              className="mt-1 w-full rounded-lg border border-caravan-line bg-caravan-black/60 px-3 py-2 text-caravan-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-caravan-gold"
            >
              <option value="">Not stated</option>
              {props.countries.map((country) => (
                <option key={country.code} value={country.code}>
                  {country.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm text-caravan-muted">
            Sector slug
            <input
              name="industrySectorSlug"
              defaultValue={profile?.industrySectorSlug ?? ""}
              placeholder="agriculture"
              className="mt-1 w-full rounded-lg border border-caravan-line bg-caravan-black/60 px-3 py-2 text-caravan-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-caravan-gold"
            />
          </label>
          <label className="text-sm text-caravan-muted">
            Organisation size
            <select
              name="organisationSize"
              defaultValue={profile?.organisationSize ?? ""}
              className="mt-1 w-full rounded-lg border border-caravan-line bg-caravan-black/60 px-3 py-2 text-caravan-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-caravan-gold"
            >
              <option value="">Not stated</option>
              {SIZES.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm text-caravan-muted">
            Year established
            <input
              name="yearEstablished"
              type="number"
              min={1900}
              max={2100}
              defaultValue={profile?.yearEstablished ?? ""}
              className="mt-1 w-full rounded-lg border border-caravan-line bg-caravan-black/60 px-3 py-2 text-caravan-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-caravan-gold"
            />
          </label>
          <label className="text-sm text-caravan-muted">
            Registration status
            <select
              name="registrationStatus"
              defaultValue={profile?.registrationStatus ?? ""}
              className="mt-1 w-full rounded-lg border border-caravan-line bg-caravan-black/60 px-3 py-2 text-caravan-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-caravan-gold"
            >
              <option value="">Not stated</option>
              {REGISTRATION.map((value) => (
                <option key={value} value={value}>
                  {value}
                </option>
              ))}
            </select>
          </label>
          <label className="text-sm text-caravan-muted sm:col-span-2">
            What the funding is for
            <input
              name="fundingObjectives"
              maxLength={120}
              className="mt-1 w-full rounded-lg border border-caravan-line bg-caravan-black/60 px-3 py-2 text-caravan-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-caravan-gold"
            />
          </label>
          <div className="sm:col-span-2">
            <button
              type="submit"
              disabled={status.kind === "busy"}
              className="rounded-full bg-caravan-gold px-5 py-2 text-sm font-semibold text-caravan-black transition-colors hover:bg-caravan-gold-bright disabled:opacity-60"
            >
              Save profile
            </button>
          </div>
        </form>
      </section>

      <section aria-labelledby="readiness-heading">
        <h2
          id="readiness-heading"
          className="border-t border-caravan-line/60 pt-6 text-lg font-semibold text-caravan-ink"
        >
          Funding readiness
        </h2>
        {props.readiness ? (
          <>
            <p className="mt-2 text-sm text-caravan-muted">
              {props.readiness.templateName} · {props.readiness.summary} (
              {props.readiness.counts.satisfied}/{props.readiness.counts.total} prepared)
            </p>
            <ul className="mt-4 space-y-3">
              {props.readiness.requirements.map((requirement) => (
                <li
                  key={requirement.code}
                  className="rounded-lg border border-caravan-line bg-caravan-black/40 p-4 text-sm"
                >
                  <p className="text-caravan-ink">
                    {requirement.name}
                    {requirement.mandatory ? " (required)" : ""} ·{" "}
                    <span className="text-caravan-muted">
                      {requirement.status.replaceAll("_", " ")}
                    </span>
                  </p>
                  <p className="mt-1 text-caravan-muted">{requirement.explanation}</p>
                  {requirement.claimable && requirement.status === "missing" ? (
                    <div className="mt-3 flex gap-2">
                      <button
                        type="button"
                        onClick={() => recordClaim(requirement.code, "provided")}
                        className="rounded-full border border-caravan-gold/60 px-3 py-1 text-xs text-caravan-gold-bright"
                      >
                        I have this ready
                      </button>
                      <button
                        type="button"
                        onClick={() => recordClaim(requirement.code, "not_applicable")}
                        className="rounded-full border border-caravan-line px-3 py-1 text-xs text-caravan-muted"
                      >
                        Does not apply
                      </button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="mt-2 text-sm text-caravan-muted">
            Save an eligibility profile to see your checklist.
          </p>
        )}
      </section>

      <section aria-labelledby="plan-heading">
        <h2
          id="plan-heading"
          className="border-t border-caravan-line/60 pt-6 text-lg font-semibold text-caravan-ink"
        >
          Action plan
        </h2>
        {props.opportunityId ? (
          <button
            type="button"
            onClick={buildPlan}
            disabled={status.kind === "busy"}
            className="mt-3 rounded-full border border-caravan-gold/60 px-4 py-2 text-sm text-caravan-gold-bright disabled:opacity-60"
          >
            Build my plan for this opportunity
          </button>
        ) : (
          <p className="mt-2 text-sm text-caravan-muted">
            Choose an opportunity to build a plan for it.
          </p>
        )}
        {props.eligibility ? (
          <p className="mt-3 text-sm text-caravan-muted">
            Eligibility for this opportunity:{" "}
            {props.eligibility.outcome.replaceAll("_", " ")}. {props.eligibility.summary}
          </p>
        ) : null}
        <ul className="mt-4 space-y-3">
          {props.actions.map((action) => (
            <li
              key={action.id}
              className="rounded-lg border border-caravan-line bg-caravan-black/40 p-4 text-sm"
            >
              <p className="text-caravan-ink">
                {action.title} ·{" "}
                <span className="text-caravan-muted">{action.priority}</span>
              </p>
              <p className="mt-1 text-caravan-muted">{action.description}</p>
              <p className="mt-1 text-xs text-caravan-muted">{action.reason}</p>
              <p className="mt-1 text-xs text-caravan-muted">
                {action.dueAt
                  ? `Funder's stated deadline: ${new Date(action.dueAt).toLocaleDateString("en-GB")}`
                  : "No deadline stated by the funder."}{" "}
                · Status: {action.status.replaceAll("_", " ")}
              </p>
              <div className="mt-2 flex gap-2">
                {(["in_progress", "done", "dismissed"] as const).map((next) => (
                  <button
                    key={next}
                    type="button"
                    onClick={() => updateAction(action.id, next)}
                    className="rounded-full border border-caravan-line px-3 py-1 text-xs text-caravan-muted"
                  >
                    {next.replaceAll("_", " ")}
                  </button>
                ))}
              </div>
            </li>
          ))}
          {props.actions.length === 0 ? (
            <li className="text-sm text-caravan-muted">No actions recorded yet.</li>
          ) : null}
        </ul>
      </section>

      <p role="status" aria-live="polite" className="text-sm text-caravan-muted">
        {status.kind === "busy"
          ? `${status.what}…`
          : status.kind === "saved"
            ? status.message
            : status.kind === "error"
              ? status.message
              : ""}
      </p>
    </div>
  );
}
