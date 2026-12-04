"use client";

import { useRouter } from "next/navigation";
import { signOut } from "next-auth/react";
import { useState } from "react";

import { sendJson } from "@/lib/auth-client";
import { fieldErrorsOf, profileUpdateSchema } from "@/modules/auth/validation";

import { TextField } from "./field";

const LOCALES = [
  { value: "en", label: "English" },
  { value: "en-GB", label: "English (United Kingdom)" },
  { value: "en-NG", label: "English (Nigeria)" },
] as const;

export interface AccountPanelProfile {
  readonly displayName: string | null;
  readonly preferredLocale: string;
  readonly preferredCountryCode: string | null;
  readonly timezone: string;
}

type Status =
  | { kind: "idle" }
  | { kind: "saving" }
  | { kind: "saved" }
  | { kind: "invalid"; fields: Record<string, string[]> }
  | { kind: "error"; message: string };

export function AccountPanel({ profile }: { profile: AccountPanelProfile }) {
  const router = useRouter();
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [signingOut, setSigningOut] = useState(false);
  const fields = status.kind === "invalid" ? status.fields : {};

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const country = String(data.get("preferredCountryCode") ?? "").trim();

    const payload = {
      displayName: String(data.get("displayName") ?? "").trim() || null,
      preferredLocale: String(data.get("preferredLocale") ?? "en"),
      preferredCountryCode: country.length === 0 ? null : country.toUpperCase(),
      timezone: String(data.get("timezone") ?? "").trim() || "UTC",
    };

    const parsed = profileUpdateSchema.safeParse(payload);
    if (!parsed.success) {
      setStatus({ kind: "invalid", fields: fieldErrorsOf(parsed.error) });
      return;
    }

    setStatus({ kind: "saving" });
    const result = await sendJson<{ displayName: string | null }>(
      "/api/account",
      parsed.data,
      "PATCH",
    );
    if (result.ok) {
      setStatus({ kind: "saved" });
      return;
    }
    if (result.status === 400 && result.error.fields) {
      setStatus({ kind: "invalid", fields: result.error.fields });
      return;
    }
    setStatus({ kind: "error", message: result.error.message });
  }

  async function handleSignOut() {
    setSigningOut(true);
    await signOut({ redirect: false });
    router.push("/");
    router.refresh();
  }

  const saving = status.kind === "saving";

  return (
    <div className="space-y-8">
      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        {status.kind === "saved" ? (
          <p
            role="status"
            className="rounded-lg border border-caravan-line bg-caravan-charcoal p-4 text-sm text-caravan-ink"
          >
            Your profile was saved.
          </p>
        ) : null}
        {status.kind === "error" ? (
          <p
            role="alert"
            className="rounded-md border border-caravan-danger/40 bg-caravan-danger/10 p-4 text-sm text-caravan-danger"
          >
            {status.message}
          </p>
        ) : null}

        <TextField
          label="Display name"
          name="displayName"
          autoComplete="name"
          defaultValue={profile.displayName ?? ""}
          maxLength={120}
          error={fields.displayName?.[0]}
          disabled={saving}
        />

        <div>
          <label
            htmlFor="preferredLocale"
            className="block text-sm font-medium text-caravan-ink"
          >
            Preferred language
          </label>
          <select
            id="preferredLocale"
            name="preferredLocale"
            defaultValue={profile.preferredLocale}
            disabled={saving}
            className="mt-2 w-full rounded-lg border border-caravan-line bg-caravan-black/60 px-3 py-2 text-sm text-caravan-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-caravan-gold"
          >
            {LOCALES.map((locale) => (
              <option key={locale.value} value={locale.value}>
                {locale.label}
              </option>
            ))}
          </select>
        </div>

        <TextField
          label="Country code"
          name="preferredCountryCode"
          defaultValue={profile.preferredCountryCode ?? ""}
          maxLength={2}
          hint="Two letters, for example NG. Leave blank if you prefer not to say."
          error={fields.preferredCountryCode?.[0]}
          disabled={saving}
        />

        <TextField
          label="Time zone"
          name="timezone"
          defaultValue={profile.timezone}
          maxLength={64}
          hint="An IANA name such as Africa/Lagos. Defaults to UTC."
          error={fields.timezone?.[0]}
          disabled={saving}
        />

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center justify-center rounded-full bg-caravan-gold px-5 py-2.5 text-sm font-semibold text-caravan-black transition-colors hover:bg-caravan-gold-bright disabled:opacity-60"
        >
          {saving ? "Saving…" : "Save changes"}
        </button>
      </form>

      <div className="border-t border-caravan-line pt-6">
        <h2 className="text-sm font-semibold tracking-[0.12em] text-caravan-ink uppercase">
          Session
        </h2>
        <p className="mt-2 text-sm text-caravan-muted">
          Signing out ends this session on the server immediately. Every device keeps its
          own session.
        </p>
        <button
          type="button"
          onClick={handleSignOut}
          disabled={signingOut}
          className="mt-4 inline-flex items-center justify-center rounded-full border border-caravan-line px-5 py-2.5 text-sm font-semibold text-caravan-ink transition-colors hover:border-caravan-gold hover:text-caravan-gold-bright disabled:opacity-60"
        >
          {signingOut ? "Signing out…" : "Sign out"}
        </button>
      </div>
    </div>
  );
}
