"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { signIn } from "next-auth/react";
import { useState } from "react";

import { TextField } from "./field";

type Status =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "unverified" }
  | { kind: "blocked" }
  | { kind: "error"; message: string };

/** Only same-site paths are accepted as a post-login destination. */
function safeNext(value: string | null): string {
  if (!value || !value.startsWith("/") || value.startsWith("//")) return "/account";
  return value;
}

export function LoginForm() {
  const searchParams = useSearchParams();
  const next = safeNext(searchParams.get("next"));
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const email = String(data.get("email") ?? "");
    const password = String(data.get("password") ?? "");

    if (email.length === 0 || password.length === 0) {
      setStatus({ kind: "error", message: "Enter your email address and password." });
      return;
    }

    setStatus({ kind: "submitting" });
    const result = await signIn("credentials", { email, password, redirect: false });

    // Auth.js reports a rejected sign-in with a 200 and an `error` field, so
    // `ok` alone is not a success signal here.
    if (!result?.error) {
      window.location.assign(next);
      return;
    }

    if (result.code === "email_not_verified") {
      setStatus({ kind: "unverified" });
      return;
    }
    if (result.code === "account_unavailable") {
      setStatus({ kind: "blocked" });
      return;
    }
    setStatus({ kind: "error", message: "Email or password is incorrect." });
  }

  const submitting = status.kind === "submitting";

  return (
    <form onSubmit={handleSubmit} method="post" noValidate className="space-y-6">
      {status.kind === "error" ? (
        <div
          role="alert"
          className="rounded-md border border-caravan-danger/40 bg-caravan-danger/10 p-4 text-sm text-caravan-danger"
        >
          {status.message}
        </div>
      ) : null}

      {status.kind === "unverified" ? (
        <div
          role="alert"
          className="rounded-md border border-caravan-warning/40 bg-caravan-warning/10 p-4 text-sm text-caravan-warning"
        >
          <p className="font-semibold">This email address is not verified yet.</p>
          <p className="mt-2">
            Open the verification link we sent, or{" "}
            <Link href="/verify-email" className="font-medium underline">
              request a new one
            </Link>
            .
          </p>
        </div>
      ) : null}

      {status.kind === "blocked" ? (
        <div
          role="alert"
          className="rounded-md border border-caravan-danger/40 bg-caravan-danger/10 p-4 text-sm text-caravan-danger"
        >
          This account cannot sign in. Contact support if you believe that is a mistake.
        </div>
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
      <TextField
        label="Password"
        name="password"
        type="password"
        autoComplete="current-password"
        required
        disabled={submitting}
      />

      <div className="flex flex-wrap items-center justify-between gap-4">
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center justify-center rounded-full bg-caravan-gold px-5 py-2.5 text-sm font-semibold text-caravan-black transition-colors hover:bg-caravan-gold-bright disabled:opacity-60"
        >
          {submitting ? "Signing in…" : "Sign in"}
        </button>
        <Link href="/forgot-password" className="text-sm text-caravan-muted underline">
          Forgot your password?
        </Link>
      </div>

      <p className="text-sm text-caravan-muted">
        No account yet?{" "}
        <Link href="/register" className="font-medium text-caravan-gold underline">
          Create one
        </Link>
      </p>
    </form>
  );
}
