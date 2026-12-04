"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { sendJson } from "@/lib/auth-client";

type Status =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved"; message: string }
  | { kind: "error"; message: string };

export interface BillingPlanOption {
  readonly slug: string;
  readonly name: string;
}

export interface BillingActionsProps {
  readonly subscriptionId: string;
  readonly cancelAtPeriodEnd: boolean;
  readonly currentPlanSlug: string | null;
  readonly planOptions: readonly BillingPlanOption[];
}

export function BillingActions({
  subscriptionId,
  cancelAtPeriodEnd,
  currentPlanSlug,
  planOptions,
}: BillingActionsProps) {
  const router = useRouter();
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const targets = planOptions.filter((plan) => plan.slug !== currentPlanSlug);

  async function submit(
    url: string,
    body: Record<string, unknown>,
    message: string,
  ): Promise<void> {
    setStatus({ kind: "saving" });
    const result = await sendJson<unknown>(url, body, "POST");
    if (result.ok) {
      setStatus({ kind: "saved", message });
      router.refresh();
      return;
    }
    setStatus({ kind: "error", message: result.error.message });
  }

  return (
    <div className="space-y-8">
      <form
        className="space-y-3"
        onSubmit={(event) => {
          event.preventDefault();
          const data = new FormData(event.currentTarget);
          void submit(
            `/api/v1/subscriptions/${subscriptionId}/cancel`,
            {
              reason: String(data.get("reason") ?? ""),
              reverse: cancelAtPeriodEnd,
            },
            "Cancellation recorded. Access continues until the end of the paid period.",
          );
        }}
      >
        <h3 className="text-sm font-semibold tracking-[0.12em] text-caravan-ink uppercase">
          {cancelAtPeriodEnd ? "Cancellation is scheduled" : "Cancel at period end"}
        </h3>
        <p className="text-sm text-caravan-muted">
          {cancelAtPeriodEnd
            ? "Your plan stays active until the period ends. Withdraw the request to continue."
            : "We do not terminate access immediately. Your plan stays active until the paid period ends."}
        </p>
        <label className="block text-sm text-caravan-muted" htmlFor="cancel-reason">
          Reason
        </label>
        <textarea
          id="cancel-reason"
          name="reason"
          required
          minLength={10}
          rows={2}
          className="w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-sm text-caravan-ink"
        />
        <button
          type="submit"
          disabled={status.kind === "saving"}
          className="rounded-md border border-caravan-line px-4 py-2 text-sm font-medium text-caravan-ink disabled:opacity-60"
        >
          {cancelAtPeriodEnd ? "Withdraw cancellation" : "Request cancellation"}
        </button>
      </form>

      {targets.length > 0 ? (
        <form
          className="space-y-3"
          onSubmit={(event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            void submit(
              `/api/v1/subscriptions/${subscriptionId}/plan-change`,
              {
                planSlug: String(data.get("planSlug") ?? ""),
                interval: String(data.get("interval") ?? "monthly"),
                currencyCode: String(data.get("currencyCode") ?? "NGN"),
                reason: String(data.get("reason") ?? ""),
              },
              "Plan change scheduled for the renewal date. No amount was charged.",
            );
          }}
        >
          <h3 className="text-sm font-semibold tracking-[0.12em] text-caravan-ink uppercase">
            Change plan
          </h3>
          <p className="text-sm text-caravan-muted">
            Changes take effect at the renewal date. No proration is calculated and
            nothing is charged now.
          </p>
          <div className="grid gap-3 sm:grid-cols-3">
            <label className="text-sm text-caravan-muted">
              Plan
              <select
                name="planSlug"
                className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-sm text-caravan-ink"
              >
                {targets.map((plan) => (
                  <option key={plan.slug} value={plan.slug}>
                    {plan.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="text-sm text-caravan-muted">
              Billing period
              <select
                name="interval"
                className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-sm text-caravan-ink"
              >
                <option value="monthly">Monthly</option>
                <option value="annual">Annual</option>
              </select>
            </label>
            <label className="text-sm text-caravan-muted">
              Currency
              <select
                name="currencyCode"
                className="mt-1 w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-sm text-caravan-ink"
              >
                <option value="NGN">NGN</option>
                <option value="USD">USD</option>
              </select>
            </label>
          </div>
          <label className="block text-sm text-caravan-muted" htmlFor="change-reason">
            Reason
          </label>
          <textarea
            id="change-reason"
            name="reason"
            required
            minLength={10}
            rows={2}
            className="w-full rounded-md border border-caravan-line bg-caravan-black px-3 py-2 text-sm text-caravan-ink"
          />
          <button
            type="submit"
            disabled={status.kind === "saving"}
            className="rounded-full bg-caravan-gold px-4 py-2 text-sm font-semibold text-caravan-black disabled:opacity-60"
          >
            Schedule change
          </button>
        </form>
      ) : null}

      {status.kind === "saved" ? (
        <p role="status" className="text-sm text-caravan-gold">
          {status.message}
        </p>
      ) : null}
      {status.kind === "error" ? (
        <p role="alert" className="text-sm text-caravan-danger">
          {status.message}
        </p>
      ) : null}
    </div>
  );
}
