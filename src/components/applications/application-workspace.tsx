"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";

import { sendJson } from "@/lib/auth-client";

import { AwardForm, BudgetForms, TaskForm } from "./application-forms";
import { BUTTON, INPUT, money, statusLabel, type Call } from "./application-ui";

export interface WorkspaceQuestion {
  readonly id: string;
  readonly prompt: string;
  readonly guidance: string | null;
  readonly questionType: string;
  readonly required: boolean;
  readonly wordLimit: number | null;
  readonly characterLimit: number | null;
  readonly response: {
    readonly body: string;
    readonly status: "draft" | "ready";
    readonly version: number;
  } | null;
}

export interface WorkspaceBudgetLine {
  readonly id: string;
  readonly label: string;
  readonly quantity: string;
  readonly unitCostMinor: number;
  readonly totalMinor: number;
  readonly contribution: "requested" | "applicant" | "other";
}

export interface WorkspaceTask {
  readonly id: string;
  readonly title: string;
  readonly status: "open" | "in_progress" | "done" | "cancelled";
  readonly dueAt: string | null;
  readonly dueSource: "funder" | "applicant";
}

export interface WorkspaceAward {
  readonly amountMinor: number;
  readonly currencyCode: string;
  readonly verificationStatus: "unverified" | "reviewed";
  readonly awardedAt: string;
  readonly evidenceNote: string;
  readonly disbursements: readonly {
    readonly id: string;
    readonly sequence: number;
    readonly amountMinor: number;
    readonly status: "planned" | "confirmed" | "received";
  }[];
  readonly totals: {
    readonly planned: number;
    readonly confirmed: number;
    readonly received: number;
  };
}

export interface ApplicationWorkspaceProps {
  readonly application: {
    readonly id: string;
    readonly status: string;
    readonly attempt: number;
    readonly reference: string | null;
    readonly submittedAt: string | null;
    readonly opportunity: {
      readonly slug: string;
      readonly title: string;
      readonly providerName: string;
      readonly closesAt: string | null;
      readonly applicationUrl: string | null;
    };
    readonly checklist: readonly {
      readonly id: string;
      readonly label: string;
      readonly detail: string;
      readonly status: "done" | "todo" | "needs_review" | "blocked";
    }[];
    readonly questions: readonly WorkspaceQuestion[];
    readonly budget: {
      readonly requestedAmountMinor: number | null;
      readonly currencyCode: string | null;
      readonly lines: readonly WorkspaceBudgetLine[];
    };
    readonly tasks: readonly WorkspaceTask[];
    readonly award: WorkspaceAward | null;
    readonly history: readonly {
      readonly id: string;
      readonly fromStatus: string | null;
      readonly toStatus: string;
      readonly actorCapability: string;
      readonly note: string | null;
      readonly createdAt: string;
    }[];
    readonly allowedTransitions: readonly string[];
  };
}

export function ApplicationWorkspace({ application }: ApplicationWorkspaceProps) {
  const router = useRouter();
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reference, setReference] = useState(application.reference ?? "");
  const [confirmed, setConfirmed] = useState(false);

  const currency = application.budget.currencyCode ?? "NGN";
  const budgetTotal = useMemo(
    () => application.budget.lines.reduce((sum, line) => sum + line.totalMinor, 0),
    [application.budget.lines],
  );

  const call: Call = async <T,>(
    url: string,
    body: unknown,
    method: "POST" | "PATCH" | "PUT" | "DELETE" = "POST",
  ) => {
    setBusy(true);
    setError(null);
    setMessage(null);
    const result = await sendJson<T>(url, body, method);
    setBusy(false);
    if (!result.ok) {
      setError(result.error.message);
      return null;
    }
    router.refresh();
    return result.data;
  };

  const base = `/api/v1/applications/${application.id}`;
  const canSubmit = application.allowedTransitions.includes("submitted");
  const canRecordAward =
    application.award === null &&
    (application.status === "offer_received" || application.status === "awarded");

  return (
    <div className="space-y-10">
      {error ? (
        <p
          role="alert"
          className="rounded-md border border-caravan-danger/40 bg-caravan-danger/10 px-4 py-3 text-sm text-caravan-danger"
        >
          {error}
        </p>
      ) : null}
      {message ? (
        <p
          role="status"
          className="rounded-md border border-caravan-gold/40 bg-caravan-gold/10 px-4 py-3 text-sm text-caravan-gold-bright"
        >
          {message}
        </p>
      ) : null}

      <section aria-labelledby="status-heading" className="space-y-4">
        <h2 id="status-heading" className="text-lg font-semibold text-caravan-ink">
          Status
        </h2>
        <p className="text-sm text-caravan-muted">
          Current status:{" "}
          <strong className="text-caravan-ink">{statusLabel(application.status)}</strong>
          {application.attempt > 1 ? ` (attempt ${application.attempt})` : ""}.
          {application.submittedAt
            ? ` Recorded as submitted on ${application.submittedAt.slice(0, 10)}.`
            : ""}
        </p>
        <div className="flex flex-wrap gap-2">
          {application.allowedTransitions
            .filter((status) => status !== "submitted")
            .map((status) => (
              <button
                key={status}
                type="button"
                className={BUTTON}
                disabled={busy}
                onClick={() =>
                  call(`${base}/transitions`, { toStatus: status }).then(() =>
                    setMessage(`Status changed to ${statusLabel(status)}.`),
                  )
                }
              >
                Move to {statusLabel(status)}
              </button>
            ))}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs text-caravan-muted">
            Reference at the funder
            <input
              className={INPUT}
              value={reference}
              maxLength={120}
              onChange={(event) => setReference(event.target.value)}
            />
          </label>
          <button
            type="button"
            className={BUTTON}
            disabled={busy || reference.trim() === (application.reference ?? "")}
            onClick={() =>
              call(base, { reference: reference.trim() || null }, "PATCH").then(() =>
                setMessage("Reference saved."),
              )
            }
          >
            Save reference
          </button>
        </div>

        {canSubmit ? (
          <div className="rounded-md border border-caravan-line p-4">
            <h3 className="text-sm font-semibold text-caravan-ink">
              Record your submission
            </h3>
            <p className="mt-2 text-sm text-caravan-muted">
              CARAVAN cannot see the funder&apos;s portal. Only record this after you have
              submitted through the funder
              {application.opportunity.applicationUrl ? (
                <>
                  {" "}
                  (
                  <a
                    className="underline"
                    href={application.opportunity.applicationUrl}
                    target="_blank"
                    rel="noreferrer noopener nofollow"
                  >
                    open the application page
                  </a>
                  )
                </>
              ) : null}
              .
            </p>
            <label className="mt-3 flex items-start gap-2 text-sm text-caravan-ink">
              <input
                type="checkbox"
                className="mt-1"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
              />
              I submitted this application to the funder.
            </label>
            <button
              type="button"
              className={`${BUTTON} mt-3`}
              disabled={busy || !confirmed}
              onClick={() =>
                call(`${base}/submit`, {
                  confirmed: true,
                  ...(reference.trim() ? { reference: reference.trim() } : {}),
                }).then(() => setMessage("Submission recorded."))
              }
            >
              Record submission
            </button>
          </div>
        ) : null}
      </section>

      <section aria-labelledby="checklist-heading" className="space-y-3">
        <h2 id="checklist-heading" className="text-lg font-semibold text-caravan-ink">
          Checklist
        </h2>
        <ul className="space-y-3">
          {application.checklist.map((item) => (
            <li key={item.id} className="rounded-md border border-caravan-line p-4">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <span className="text-sm font-medium text-caravan-ink">{item.label}</span>
                <span className="font-mono text-xs text-caravan-muted">
                  {statusLabel(item.status)}
                </span>
              </div>
              <p className="mt-1 text-sm text-caravan-muted">{item.detail}</p>
            </li>
          ))}
        </ul>
      </section>

      <QuestionsSection application={application} base={base} busy={busy} call={call} />

      <section aria-labelledby="budget-heading" className="space-y-3">
        <h2 id="budget-heading" className="text-lg font-semibold text-caravan-ink">
          Budget
        </h2>
        <p className="text-sm text-caravan-muted">
          Lines total {money(budgetTotal, currency)}
          {application.budget.requestedAmountMinor !== null
            ? `; you are requesting ${money(application.budget.requestedAmountMinor, currency)}.`
            : "; no amount requested yet."}
        </p>
        {application.budget.lines.length > 0 ? (
          <table className="w-full text-left text-sm">
            <thead>
              <tr className="text-xs tracking-wide text-caravan-muted uppercase">
                <th className="py-2">Line</th>
                <th className="py-2">Quantity</th>
                <th className="py-2">Unit</th>
                <th className="py-2">Total</th>
                <th className="py-2">Funded by</th>
                <th className="py-2">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {application.budget.lines.map((line) => (
                <tr key={line.id} className="border-t border-caravan-line/60">
                  <td className="py-2">{line.label}</td>
                  <td className="py-2">{line.quantity}</td>
                  <td className="py-2">{money(line.unitCostMinor, currency)}</td>
                  <td className="py-2">{money(line.totalMinor, currency)}</td>
                  <td className="py-2">{line.contribution}</td>
                  <td className="py-2 text-right">
                    <button
                      type="button"
                      className={BUTTON}
                      disabled={busy}
                      onClick={() =>
                        call(`${base}/budget?itemId=${line.id}`, null, "DELETE").then(
                          () => setMessage("Budget line removed."),
                        )
                      }
                    >
                      Remove
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : (
          <p className="text-sm text-caravan-muted">No budget lines yet.</p>
        )}
        <BudgetForms base={base} busy={busy} call={call} currency={currency} />
      </section>

      <section aria-labelledby="tasks-heading" className="space-y-3">
        <h2 id="tasks-heading" className="text-lg font-semibold text-caravan-ink">
          Tasks and milestones
        </h2>
        <ul className="space-y-2">
          {application.tasks.map((task) => (
            <li
              key={task.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-caravan-line px-4 py-2 text-sm"
            >
              <span>
                {task.title}
                <span className="ml-2 font-mono text-xs text-caravan-muted">
                  {statusLabel(task.status)}
                  {task.dueAt
                    ? ` · due ${task.dueAt.slice(0, 10)} (${task.dueSource})`
                    : ""}
                </span>
              </span>
              <span className="flex gap-2">
                {task.status !== "done" ? (
                  <button
                    type="button"
                    className={BUTTON}
                    disabled={busy}
                    onClick={() =>
                      call(`${base}/tasks`, { taskId: task.id, status: "done" }, "PATCH")
                    }
                  >
                    Mark done
                  </button>
                ) : null}
                {task.status !== "cancelled" ? (
                  <button
                    type="button"
                    className={BUTTON}
                    disabled={busy}
                    onClick={() =>
                      call(
                        `${base}/tasks`,
                        { taskId: task.id, status: "cancelled" },
                        "PATCH",
                      )
                    }
                  >
                    Cancel
                  </button>
                ) : null}
              </span>
            </li>
          ))}
        </ul>
        <TaskForm base={base} busy={busy} call={call} />
      </section>

      <section aria-labelledby="award-heading" className="space-y-3">
        <h2 id="award-heading" className="text-lg font-semibold text-caravan-ink">
          Award and disbursements
        </h2>
        {application.award ? (
          <div className="space-y-3 rounded-md border border-caravan-line p-4 text-sm">
            <p>
              <strong className="text-caravan-ink">
                {money(application.award.amountMinor, application.award.currencyCode)}
              </strong>{" "}
              awarded on {application.award.awardedAt.slice(0, 10)} —{" "}
              {application.award.verificationStatus === "reviewed"
                ? "checked by a reviewer"
                : "recorded, not yet checked by a reviewer"}
              .
            </p>
            <p className="text-caravan-muted">{application.award.evidenceNote}</p>
            <p className="text-caravan-muted">
              Planned{" "}
              {money(application.award.totals.planned, application.award.currencyCode)} ·
              confirmed{" "}
              {money(application.award.totals.confirmed, application.award.currencyCode)}{" "}
              · received{" "}
              {money(application.award.totals.received, application.award.currencyCode)}
            </p>
            <ul className="space-y-2">
              {application.award.disbursements.map((instalment) => (
                <li
                  key={instalment.id}
                  className="flex items-center justify-between gap-2"
                >
                  <span>
                    #{instalment.sequence} ·{" "}
                    {money(instalment.amountMinor, application.award!.currencyCode)} ·{" "}
                    {instalment.status}
                  </span>
                  {instalment.status !== "received" ? (
                    <button
                      type="button"
                      className={BUTTON}
                      disabled={busy}
                      onClick={() => {
                        const note = window.prompt("What evidence supports this change?");
                        if (note) {
                          call(
                            `${base}/disbursements`,
                            { disbursementId: instalment.id, evidenceNote: note },
                            "PATCH",
                          );
                        }
                      }}
                    >
                      Mark {instalment.status === "planned" ? "confirmed" : "received"}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <p className="text-sm text-caravan-muted">
            No award recorded. An award can only be recorded at offer or awarded stage,
            and needs the evidence you have.
          </p>
        )}
        {canRecordAward ? <AwardForm base={base} busy={busy} call={call} /> : null}
      </section>

      <section aria-labelledby="history-heading" className="space-y-3">
        <h2 id="history-heading" className="text-lg font-semibold text-caravan-ink">
          History
        </h2>
        <ol className="space-y-2 text-sm">
          {application.history.map((entry) => (
            <li key={entry.id} className="border-l border-caravan-line pl-3">
              <span className="font-mono text-xs text-caravan-muted">
                {entry.createdAt.slice(0, 16).replace("T", " ")} · {entry.actorCapability}
              </span>
              <p className="text-caravan-ink">
                {entry.fromStatus ? `${statusLabel(entry.fromStatus)} → ` : ""}
                {statusLabel(entry.toStatus)}
              </p>
              {entry.note ? <p className="text-caravan-muted">{entry.note}</p> : null}
            </li>
          ))}
        </ol>
      </section>

      <p className="text-sm text-caravan-muted">
        <Link href="/applications" className="underline">
          Back to your applications
        </Link>
      </p>
    </div>
  );
}

function QuestionsSection({
  application,
  base,
  busy,
  call,
}: {
  readonly application: ApplicationWorkspaceProps["application"];
  readonly base: string;
  readonly busy: boolean;
  readonly call: Call;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [prompt, setPrompt] = useState("");
  const [required, setRequired] = useState(true);

  return (
    <section aria-labelledby="questions-heading" className="space-y-4">
      <h2 id="questions-heading" className="text-lg font-semibold text-caravan-ink">
        Questions
      </h2>
      {application.questions.length === 0 ? (
        <p className="text-sm text-caravan-muted">
          Add the questions the funder asks, so your answers are kept in one place.
        </p>
      ) : null}
      <ul className="space-y-4">
        {application.questions.map((question) => (
          <li key={question.id} className="rounded-md border border-caravan-line p-4">
            <p className="text-sm font-medium text-caravan-ink">{question.prompt}</p>
            {question.guidance ? (
              <p className="mt-1 text-sm text-caravan-muted">{question.guidance}</p>
            ) : null}
            <p className="mt-1 font-mono text-xs text-caravan-muted">
              {question.questionType}
              {question.wordLimit ? ` · ${question.wordLimit} words` : ""}
              {question.characterLimit ? ` · ${question.characterLimit} characters` : ""}
              {question.response
                ? ` · v${question.response.version} ${question.response.status}`
                : ""}
            </p>
            <textarea
              className={INPUT}
              rows={4}
              aria-label={`Response to: ${question.prompt}`}
              defaultValue={question.response?.body ?? ""}
              onChange={(event) =>
                setDrafts((current) => ({
                  ...current,
                  [question.id]: event.target.value,
                }))
              }
            />
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                className={BUTTON}
                disabled={busy}
                onClick={() =>
                  call(
                    `${base}/questions`,
                    {
                      questionId: question.id,
                      body: drafts[question.id] ?? question.response?.body ?? "",
                      status: "draft",
                    },
                    "PUT",
                  )
                }
              >
                Save draft
              </button>
              <button
                type="button"
                className={BUTTON}
                disabled={busy}
                onClick={() =>
                  call(
                    `${base}/questions`,
                    {
                      questionId: question.id,
                      body: drafts[question.id] ?? question.response?.body ?? "",
                      status: "ready",
                    },
                    "PUT",
                  )
                }
              >
                Mark ready
              </button>
            </div>
          </li>
        ))}
      </ul>
      <div className="rounded-md border border-caravan-line p-4">
        <h3 className="text-sm font-semibold text-caravan-ink">Add a question</h3>
        <input
          className={INPUT}
          placeholder="What does the funder ask?"
          aria-label="Question text"
          value={prompt}
          maxLength={2000}
          onChange={(event) => setPrompt(event.target.value)}
        />
        <label className="mt-2 flex items-center gap-2 text-sm text-caravan-muted">
          <input
            type="checkbox"
            checked={required}
            onChange={(event) => setRequired(event.target.checked)}
          />
          Required
        </label>
        <button
          type="button"
          className={`${BUTTON} mt-2`}
          disabled={busy || prompt.trim() === ""}
          onClick={() =>
            call(`${base}/questions`, { prompt: prompt.trim(), required }).then(() =>
              setPrompt(""),
            )
          }
        >
          Add question
        </button>
      </div>
    </section>
  );
}
