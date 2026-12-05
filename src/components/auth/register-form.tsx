"use client";

import Link from "next/link";
import { useState } from "react";

import { postAuthJson } from "@/lib/auth-client";
import { PASSWORD_MIN_LENGTH } from "@/modules/auth/password-policy";
import { fieldErrorsOf, registerSchema } from "@/modules/auth/validation";

import { TextField } from "./field";

type Status =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "invalid"; fields: Record<string, string[]> }
  | { kind: "sent"; delivery: string | null }
  | { kind: "error"; message: string; reference?: string };

export function RegisterForm() {
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const fields = status.kind === "invalid" ? status.fields : {};

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const payload = {
      email: String(data.get("email") ?? ""),
      password: String(data.get("password") ?? ""),
      ...(String(data.get("displayName") ?? "").trim().length > 0
        ? { displayName: String(data.get("displayName")).trim() }
        : {}),
      ageConfirmed: data.get("ageConfirmed") === "on",
    };

    const parsed = registerSchema.safeParse(payload);
    if (!parsed.success) {
      setStatus({ kind: "invalid", fields: fieldErrorsOf(parsed.error) });
      return;
    }

    setStatus({ kind: "submitting" });
    const result = await postAuthJson<{ status: string; delivery: string | null }>(
      "/api/auth/register",
      parsed.data,
    );

    if (result.ok) {
      setStatus({ kind: "sent", delivery: result.data.delivery });
      return;
    }
    if (result.status === 400 && result.error.fields) {
      setStatus({ kind: "invalid", fields: result.error.fields });
      return;
    }
    setStatus({
      kind: "error",
      message: result.error.message,
      ...(result.error.requestId ? { reference: result.error.requestId } : {}),
    });
  }

  if (status.kind === "sent") {
    return (
      <div
        role="status"
        className="rounded-md border border-caravan-line bg-caravan-charcoal p-6 text-sm leading-relaxed text-caravan-ink"
      >
        <p className="font-semibold">Check your inbox.</p>
        <p className="mt-2 text-caravan-muted">
          If this address can be registered, a verification link is on its way. The link
          works once and expires after 24 hours.
        </p>
        {status.delivery === "unavailable" ? (
          <p className="mt-3 text-caravan-warning">
            Email delivery is not configured in this build, so the message could not be
            sent. Try resending from the verification page once delivery is enabled.
          </p>
        ) : null}
        <p className="mt-4">
          <Link href="/verify-email" className="font-medium text-caravan-gold underline">
            Resend the verification link
          </Link>
        </p>
      </div>
    );
  }

  const submitting = status.kind === "submitting";

  return (
    <form onSubmit={handleSubmit} method="post" noValidate className="space-y-6">
      {status.kind === "error" ? (
        <div
          role="alert"
          className="rounded-md border border-caravan-danger/40 bg-caravan-danger/10 p-4 text-sm text-caravan-danger"
        >
          <p>{status.message}</p>
          {status.reference ? (
            <p className="mt-2 text-xs text-caravan-danger/80">
              Reference: {status.reference}
            </p>
          ) : null}
        </div>
      ) : null}

      <TextField
        label="Email address"
        name="email"
        type="email"
        autoComplete="email"
        required
        placeholder="you@example.com"
        error={fields.email?.[0]}
        disabled={submitting}
      />
      <TextField
        label="Display name (optional)"
        name="displayName"
        autoComplete="name"
        maxLength={120}
        hint="Shown on your account. You can change it later."
        error={fields.displayName?.[0]}
        disabled={submitting}
      />
      <TextField
        label="Password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        minLength={PASSWORD_MIN_LENGTH}
        hint={`At least ${PASSWORD_MIN_LENGTH} characters. A longer phrase is better than a short, complex word.`}
        error={fields.password?.[0]}
        disabled={submitting}
      />

      <div className="space-y-1 text-sm">
        <label className="flex items-start gap-3 text-caravan-muted">
          <input
            type="checkbox"
            name="ageConfirmed"
            required
            className="mt-1 h-4 w-4 accent-caravan-gold"
            aria-describedby="age-confirmation-hint"
          />
          <span>I confirm I am 18 or over.</span>
        </label>
        <p id="age-confirmation-hint" className="pl-7 text-xs text-caravan-muted">
          CARAVAN accounts are for adults and organisations. If you are under 18, ask a
          parent, guardian or teacher to hold the account.
        </p>
        {fields.ageConfirmed?.[0] ? (
          <p className="pl-7 text-xs text-caravan-danger">{fields.ageConfirmed[0]}</p>
        ) : null}
      </div>

      <button
        type="submit"
        disabled={submitting}
        className="inline-flex items-center justify-center rounded-full bg-caravan-gold px-5 py-2.5 text-sm font-semibold text-caravan-black transition-colors hover:bg-caravan-gold-bright disabled:opacity-60"
      >
        {submitting ? "Creating account…" : "Create account"}
      </button>

      <p className="text-sm text-caravan-muted">
        Already have an account?{" "}
        <Link href="/login" className="font-medium text-caravan-gold underline">
          Sign in
        </Link>
      </p>
    </form>
  );
}
