"use client";

import { signOut } from "next-auth/react";
import { useState } from "react";

import { sendJson } from "@/lib/auth-client";

type Status =
  | { kind: "idle" }
  | { kind: "working" }
  | { kind: "erased" }
  | { kind: "blocked"; message: string }
  | { kind: "error"; message: string };

export function PrivacyPanel({ email }: { email: string }) {
  const [confirm, setConfirm] = useState("");
  const [reason, setReason] = useState("");
  const [status, setStatus] = useState<Status>({ kind: "idle" });

  const ready = confirm.trim() === "DELETE" && reason.trim().length >= 10;

  async function handleErase(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!ready) return;
    setStatus({ kind: "working" });

    const result = await sendJson<{ erased: Record<string, number> }>(
      "/api/v1/privacy/delete",
      { confirm: confirm.trim(), reason: reason.trim() },
    );

    if (result.ok) {
      setStatus({ kind: "erased" });
      await signOut({ redirectTo: "/" });
      return;
    }
    if (result.status === 409) {
      setStatus({ kind: "blocked", message: result.error.message });
      return;
    }
    setStatus({ kind: "error", message: result.error.message });
  }

  return (
    <div className="space-y-10">
      <div className="max-w-2xl space-y-4 text-sm leading-relaxed text-caravan-muted">
        <p>
          Download a machine-readable copy of everything CARAVAN holds about you: your
          account, profile, eligibility answers, readiness assessments, applications and
          organisation memberships. Password hashes, session tokens and other
          people&apos;s records are not included.
        </p>
        <a
          href="/api/v1/privacy/export"
          className="inline-block rounded-full border border-caravan-gold px-5 py-2 text-sm font-medium text-caravan-gold"
          download={`caravan-export-${new Date().toISOString().slice(0, 10)}.json`}
        >
          Download my data
        </a>
      </div>

      <form onSubmit={handleErase} className="max-w-2xl space-y-4 text-sm">
        <div>
          <h3 className="text-sm font-semibold tracking-[0.12em] text-caravan-ink uppercase">
            Erase this account
          </h3>
          <p className="mt-2 leading-relaxed text-caravan-muted">
            This deletes your profile, eligibility answers, readiness assessments,
            sessions and sign-in credentials, and replaces your email address with a
            tombstone. It cannot be undone. Accounts that hold an application, a document
            or an organisation you own are refused here and must go through the operator,
            because those records support a funding decision or a team.
          </p>
        </div>

        <label className="block">
          <span className="text-caravan-ink">Reason</span>
          <textarea
            name="reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            required
            minLength={10}
            className="mt-1 w-full rounded-lg border border-caravan-line bg-caravan-charcoal px-3 py-2 text-caravan-ink"
            placeholder="Tell us why you are leaving."
          />
        </label>

        <label className="block">
          <span className="text-caravan-ink">
            Type DELETE to confirm you are signed in as {email}
          </span>
          <input
            name="confirm"
            value={confirm}
            onChange={(event) => setConfirm(event.target.value)}
            autoComplete="off"
            className="mt-1 w-full rounded-lg border border-caravan-line bg-caravan-charcoal px-3 py-2 text-caravan-ink"
          />
        </label>

        <button
          type="submit"
          disabled={!ready || status.kind === "working"}
          className="rounded-full bg-caravan-danger px-5 py-2 text-sm font-semibold text-caravan-black disabled:opacity-50"
        >
          {status.kind === "working" ? "Erasing…" : "Erase my account"}
        </button>

        {status.kind === "blocked" ? (
          <p role="alert" className="text-caravan-danger">
            {status.message}
          </p>
        ) : null}
        {status.kind === "error" ? (
          <p role="alert" className="text-caravan-danger">
            {status.message}
          </p>
        ) : null}
        {status.kind === "erased" ? (
          <p role="status" className="text-caravan-ink">
            Your account has been erased. Signing you out.
          </p>
        ) : null}
      </form>
    </div>
  );
}
