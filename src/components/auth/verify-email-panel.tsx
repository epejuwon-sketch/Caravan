"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";

import { postAuthJson } from "@/lib/auth-client";

import { TextField } from "./field";

type VerifyStatus = "idle" | "verifying" | "verified" | "failed";

export function VerifyEmailPanel({ token }: { token?: string }) {
  const [status, setStatus] = useState<VerifyStatus>(token ? "verifying" : "idle");
  const [message, setMessage] = useState<string>("");
  const attempted = useRef(false);

  useEffect(() => {
    if (!token || attempted.current) return;
    attempted.current = true;

    void postAuthJson<{ status: string }>("/api/auth/verify-email", { token }).then(
      (result) => {
        if (result.ok) {
          setStatus("verified");
          return;
        }
        setStatus("failed");
        setMessage(result.error.message);
      },
    );
  }, [token]);

  if (!token) {
    return (
      <p className="text-sm leading-relaxed text-caravan-muted">
        This page confirms an email address. Open the link from your verification email,
        or request a new one below.
      </p>
    );
  }

  if (status === "verifying") {
    return (
      <p role="status" className="text-sm text-caravan-muted">
        Verifying your email address…
      </p>
    );
  }

  if (status === "verified") {
    return (
      <div
        role="status"
        className="rounded-md border border-caravan-line bg-caravan-charcoal p-6 text-sm leading-relaxed"
      >
        <p className="font-semibold text-caravan-ink">Your email address is verified.</p>
        <p className="mt-2 text-caravan-muted">
          You can now sign in. Your account is active and your sessions can be ended at
          any time from the account page.
        </p>
        <p className="mt-4">
          <Link href="/login" className="font-medium text-caravan-gold underline">
            Sign in
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div
      role="alert"
      className="rounded-md border border-caravan-danger/40 bg-caravan-danger/10 p-4 text-sm text-caravan-danger"
    >
      <p className="font-semibold">That link could not be used.</p>
      <p className="mt-2">
        {message || "The link is invalid, already used, or expired."}
      </p>
      <p className="mt-2">Request a new link below.</p>
    </div>
  );
}

type ResendStatus =
  | { kind: "idle" }
  | { kind: "submitting" }
  | { kind: "sent" }
  | { kind: "error"; message: string };

export function ResendVerificationForm() {
  const [status, setStatus] = useState<ResendStatus>({ kind: "idle" });

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const email = String(new FormData(event.currentTarget).get("email") ?? "");
    if (email.length === 0) {
      setStatus({ kind: "error", message: "Enter your email address." });
      return;
    }

    setStatus({ kind: "submitting" });
    const result = await postAuthJson<{ status: string }>(
      "/api/auth/resend-verification",
      { email },
    );
    if (result.ok) {
      setStatus({ kind: "sent" });
      return;
    }
    setStatus({ kind: "error", message: result.error.message });
  }

  if (status.kind === "sent") {
    return (
      <p role="status" className="text-sm text-caravan-muted">
        If an unverified account exists for that address, a new link is on its way.
      </p>
    );
  }

  const submitting = status.kind === "submitting";

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-4">
      {status.kind === "error" ? (
        <p role="alert" className="text-sm text-caravan-danger">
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
        className="inline-flex items-center justify-center rounded-md border border-caravan-line px-5 py-2.5 text-sm font-semibold text-caravan-ink disabled:opacity-60"
      >
        {submitting ? "Sending…" : "Send a new link"}
      </button>
    </form>
  );
}
