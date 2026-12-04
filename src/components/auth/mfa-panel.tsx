"use client";

import { useState } from "react";

import { sendJson } from "@/lib/auth-client";

export interface MfaStatusView {
  readonly configured: boolean;
  readonly enforcement: "optional" | "required";
  readonly enrolled: boolean;
  readonly confirmed: boolean;
  readonly sessionVerified: boolean;
  readonly recoveryCodesRemaining: number;
}

type Notice = { kind: "idle" } | { kind: "error" | "ok"; message: string };

export function MfaPanel({ status }: { status: MfaStatusView }) {
  const [enrolment, setEnrolment] = useState<{ secret: string; uri: string } | null>(
    null,
  );
  const [recoveryCodes, setRecoveryCodes] = useState<readonly string[] | null>(null);
  const [notice, setNotice] = useState<Notice>({ kind: "idle" });
  const [busy, setBusy] = useState(false);

  async function start() {
    setBusy(true);
    setNotice({ kind: "idle" });
    const result = await sendJson<{ secret: string; uri: string }>(
      "/api/v1/account/mfa",
      {},
    );
    setBusy(false);
    if (result.ok) setEnrolment(result.data);
    else setNotice({ kind: "error", message: result.error.message });
  }

  async function submitCode(
    url: string,
    form: HTMLFormElement,
    onSuccess: (data: unknown) => void,
  ) {
    const code = String(new FormData(form).get("code") ?? "").trim();
    setBusy(true);
    setNotice({ kind: "idle" });
    const result = await sendJson<unknown>(url, { code });
    setBusy(false);
    if (!result.ok) {
      setNotice({ kind: "error", message: result.error.message });
      return;
    }
    onSuccess(result.data);
  }

  if (!status.configured) {
    return (
      <p className="text-sm leading-relaxed text-caravan-muted" role="status">
        Second-factor authentication is not configured on this deployment, so enrolment is
        unavailable. Ask an operator to set MFA_ENCRYPTION_KEY.
      </p>
    );
  }

  return (
    <div className="space-y-6 text-sm">
      <dl className="grid gap-2 sm:grid-cols-2">
        <div>
          <dt className="text-caravan-muted">Enrolment</dt>
          <dd className="font-medium text-caravan-ink">
            {status.confirmed
              ? "Enabled"
              : status.enrolled
                ? "Started, not confirmed"
                : "Not enabled"}
          </dd>
        </div>
        <div>
          <dt className="text-caravan-muted">This session</dt>
          <dd className="font-medium text-caravan-ink">
            {status.sessionVerified ? "Second factor verified" : "Not verified"}
          </dd>
        </div>
        <div>
          <dt className="text-caravan-muted">Recovery codes remaining</dt>
          <dd className="font-medium text-caravan-ink">
            {status.recoveryCodesRemaining}
          </dd>
        </div>
        <div>
          <dt className="text-caravan-muted">Deployment policy</dt>
          <dd className="font-medium text-caravan-ink">
            {status.enforcement === "required" ? "Required for operators" : "Optional"}
          </dd>
        </div>
      </dl>

      {notice.kind !== "idle" ? (
        <p
          role={notice.kind === "error" ? "alert" : "status"}
          aria-live="polite"
          className={
            notice.kind === "error" ? "text-sm text-red-700" : "text-sm text-emerald-700"
          }
        >
          {notice.message}
        </p>
      ) : null}

      {!status.confirmed ? (
        <div className="space-y-4">
          <button
            type="button"
            onClick={start}
            disabled={busy}
            className="rounded-md bg-caravan-ink px-4 py-2 text-sm font-medium text-white disabled:opacity-60"
          >
            {status.enrolled ? "Restart enrolment" : "Set up an authenticator app"}
          </button>

          {enrolment ? (
            <div className="space-y-3 rounded-md border border-caravan-line p-4">
              <p className="text-caravan-muted">
                Add this key to your authenticator app, then enter the 6-digit code it
                shows. The key is shown once and cannot be retrieved later.
              </p>
              <p className="font-mono break-all text-caravan-ink">{enrolment.secret}</p>
              <details>
                <summary className="cursor-pointer text-caravan-muted">
                  Setup link for authenticator apps
                </summary>
                <p className="mt-2 font-mono text-xs break-all text-caravan-muted">
                  {enrolment.uri}
                </p>
              </details>
              <form
                className="flex flex-wrap items-end gap-3"
                onSubmit={(event) => {
                  event.preventDefault();
                  void submitCode(
                    "/api/v1/account/mfa/confirm",
                    event.currentTarget,
                    (data) => {
                      const codes = (data as { recoveryCodes?: string[] }).recoveryCodes;
                      setRecoveryCodes(codes ?? []);
                      setEnrolment(null);
                      setNotice({ kind: "ok", message: "Second factor enabled." });
                    },
                  );
                }}
              >
                <label className="flex flex-col gap-1">
                  <span className="text-caravan-muted">6-digit code</span>
                  <input
                    name="code"
                    inputMode="numeric"
                    autoComplete="one-time-code"
                    pattern="[0-9]{6}"
                    required
                    className="w-40 rounded-md border border-caravan-line px-3 py-2 font-mono"
                  />
                </label>
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-md bg-caravan-ink px-4 py-2 font-medium text-white disabled:opacity-60"
                >
                  Confirm
                </button>
              </form>
            </div>
          ) : null}
        </div>
      ) : (
        <div className="space-y-6">
          {!status.sessionVerified ? (
            <form
              className="flex flex-wrap items-end gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void submitCode("/api/v1/account/mfa/verify", event.currentTarget, () => {
                  setNotice({
                    kind: "ok",
                    message: "This session is now verified.",
                  });
                  window.location.reload();
                });
              }}
            >
              <label className="flex flex-col gap-1">
                <span className="text-caravan-muted">
                  Enter a code to verify this session
                </span>
                <input
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  required
                  className="w-40 rounded-md border border-caravan-line px-3 py-2 font-mono"
                />
              </label>
              <button
                type="submit"
                disabled={busy}
                className="rounded-md bg-caravan-ink px-4 py-2 font-medium text-white disabled:opacity-60"
              >
                Verify
              </button>
            </form>
          ) : null}

          <form
            className="flex flex-wrap items-end gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              void submitCode("/api/v1/account/mfa/recovery", event.currentTarget, () => {
                setNotice({
                  kind: "ok",
                  message: "Recovery code accepted for this session.",
                });
                window.location.reload();
              });
            }}
          >
            <label className="flex flex-col gap-1">
              <span className="text-caravan-muted">Use a recovery code</span>
              <input
                name="code"
                autoComplete="off"
                placeholder="abcd-efgh"
                required
                className="w-48 rounded-md border border-caravan-line px-3 py-2 font-mono"
              />
            </label>
            <button
              type="submit"
              disabled={busy}
              className="rounded-md border border-caravan-line px-4 py-2 font-medium text-caravan-ink disabled:opacity-60"
            >
              Use code
            </button>
          </form>

          <details className="rounded-md border border-caravan-line p-4">
            <summary className="cursor-pointer text-caravan-muted">
              Turn off second factor
            </summary>
            <form
              className="mt-3 flex flex-wrap items-end gap-3"
              onSubmit={(event) => {
                event.preventDefault();
                void submitCode(
                  "/api/v1/account/mfa/disable",
                  event.currentTarget,
                  () => {
                    setNotice({ kind: "ok", message: "Second factor disabled." });
                    window.location.reload();
                  },
                );
              }}
            >
              <label className="flex flex-col gap-1">
                <span className="text-caravan-muted">Current 6-digit code</span>
                <input
                  name="code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]{6}"
                  required
                  className="w-40 rounded-md border border-caravan-line px-3 py-2 font-mono"
                />
              </label>
              <button
                type="submit"
                disabled={busy}
                className="rounded-md border border-red-300 px-4 py-2 font-medium text-red-700 disabled:opacity-60"
              >
                Disable
              </button>
            </form>
          </details>
        </div>
      )}

      {recoveryCodes ? (
        <div className="space-y-2 rounded-md border border-amber-300 bg-amber-50 p-4">
          <p className="font-medium text-amber-900">
            Save these recovery codes now. Each works once and they are not shown again.
          </p>
          <ul className="grid grid-cols-2 gap-2 font-mono text-amber-900">
            {recoveryCodes.map((code) => (
              <li key={code}>{code}</li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
