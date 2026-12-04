"use client";

import Link from "next/link";
import { useState } from "react";

import { postAuthJson } from "@/lib/auth-client";
import { PASSWORD_MIN_LENGTH } from "@/modules/auth/password-policy";
import { fieldErrorsOf, resetPasswordSchema } from "@/modules/auth/validation";

import { TextField } from "./field";

type RequestStatus =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "sent" }
  | { kind: "error"; message: string };

export function ForgotPasswordForm() {
  const [status, setStatus] = useState<RequestStatus>({ kind: "idle" });

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "");
    if (email.length === 0) {
      setStatus({ kind: "error", message: "Enter your email address." });
      return;
    }

    setStatus({ kind: "submitting" });
    const result = await postAuthJson<{ status: string }>("/api/auth/forgot-password", {
      email,
    });
    if (result.ok) {
      setStatus({ kind: "sent" });
      return;
    }
    setStatus({ kind: "error", message: result.error.message });
  }

  if (status.kind === "sent") {
    return (
      <div role="status" className="space-y-4 text-sm leading-relaxed text-caravan-muted">
        <p className="font-semibold text-caravan-ink">Check your inbox.</p>
        <p>
          If an account exists for that address, a reset link is on its way. The link
          works once and expires after one hour.
        </p>
        <p>
          <Link href="/login" className="font-medium text-caravan-gold underline">
            Back to sign in
          </Link>
        </p>
      </div>
    );
  }

  const submitting = status.kind === "submitting";

  return (
    <form onSubmit={handleSubmit} method="post" noValidate className="space-y-6">
      {status.kind === "error" ? (
        <p
          role="alert"
          className="rounded-md border border-caravan-danger/40 bg-caravan-danger/10 p-4 text-sm text-caravan-danger"
        >
          {status.message}
        </p>
      ) : null}
      <TextField
        label="Email address"
        name="email"
        type="email"
        autoComplete="email"
        required
        placeholder="you@example.com"
        disabled={submitting}
      />
      <button
        type="submit"
        disabled={submitting}
        className="inline-flex items-center justify-center rounded-full bg-caravan-gold px-5 py-2.5 text-sm font-semibold text-caravan-black transition-colors hover:bg-caravan-gold-bright disabled:opacity-60"
      >
        {submitting ? "Sending…" : "Send reset link"}
      </button>
    </form>
  );
}

type ResetStatus =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "invalid"; fields: Record<string, string[]> }
  | { kind: "done" }
  | { kind: "error"; message: string };

export function ResetPasswordForm({ token }: { token: string }) {
  const [status, setStatus] = useState<ResetStatus>({ kind: "idle" });
  const fields = status.kind === "invalid" ? status.fields : {};

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const password = String(data.get("password") ?? "");
    const confirmation = String(data.get("confirmPassword") ?? "");

    const parsed = resetPasswordSchema.safeParse({ token, password });
    if (!parsed.success) {
      setStatus({ kind: "invalid", fields: fieldErrorsOf(parsed.error) });
      return;
    }
    if (password !== confirmation) {
      setStatus({
        kind: "invalid",
        fields: { confirmPassword: ["Passwords do not match."] },
      });
      return;
    }

    setStatus({ kind: "submitting" });
    const result = await postAuthJson<{ status: string }>(
      "/api/auth/reset-password",
      parsed.data,
    );
    if (result.ok) {
      setStatus({ kind: "done" });
      return;
    }
    if (result.status === 400 && result.error.fields) {
      setStatus({ kind: "invalid", fields: result.error.fields });
      return;
    }
    setStatus({ kind: "error", message: result.error.message });
  }

  if (status.kind === "done") {
    return (
      <div role="status" className="space-y-4 text-sm leading-relaxed text-caravan-muted">
        <p className="font-semibold text-caravan-ink">Your password has been changed.</p>
        <p>Every other session was signed out. Sign in with your new password.</p>
        <p>
          <Link href="/login" className="font-medium text-caravan-gold underline">
            Sign in
          </Link>
        </p>
      </div>
    );
  }

  const submitting = status.kind === "submitting";

  return (
    <form onSubmit={handleSubmit} method="post" noValidate className="space-y-6">
      {status.kind === "error" ? (
        <p
          role="alert"
          className="rounded-md border border-caravan-danger/40 bg-caravan-danger/10 p-4 text-sm text-caravan-danger"
        >
          {status.message}
        </p>
      ) : null}
      <TextField
        label="New password"
        name="password"
        type="password"
        autoComplete="new-password"
        required
        minLength={PASSWORD_MIN_LENGTH}
        hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
        error={fields.password?.[0]}
        disabled={submitting}
      />
      <TextField
        label="Confirm new password"
        name="confirmPassword"
        type="password"
        autoComplete="new-password"
        required
        error={fields.confirmPassword?.[0]}
        disabled={submitting}
      />
      <button
        type="submit"
        disabled={submitting}
        className="inline-flex items-center justify-center rounded-full bg-caravan-gold px-5 py-2.5 text-sm font-semibold text-caravan-black transition-colors hover:bg-caravan-gold-bright disabled:opacity-60"
      >
        {submitting ? "Saving…" : "Set new password"}
      </button>
    </form>
  );
}
