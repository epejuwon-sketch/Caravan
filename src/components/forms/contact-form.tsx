"use client";

import Link from "next/link";
import { useState } from "react";

import {
  CONTACT_SUBJECTS,
  MESSAGE_MAX,
  MESSAGE_MIN,
  contactSchema,
  fieldErrorsOf,
} from "@/modules/contact/schema";

type FieldErrors = Record<string, string[]>;

type Status =
  | { kind: "idle" }
  | { kind: "invalid"; fields: FieldErrors }
  | { kind: "submitting" }
  | { kind: "unavailable"; message: string; reference?: string }
  | { kind: "error"; message: string; reference?: string };

interface ApiErrorBody {
  ok: false;
  error: {
    code: string;
    message: string;
    requestId: string;
    details?: { fields?: FieldErrors };
  };
}

const FIELD_IDS = {
  name: "contact-name",
  email: "contact-email",
  subject: "contact-subject",
  message: "contact-message",
  consent: "contact-consent",
} as const;

function errorFor(status: Status, field: keyof typeof FIELD_IDS): string | undefined {
  if (status.kind !== "invalid") return undefined;
  return status.fields[field]?.[0];
}

export function ContactForm() {
  const [status, setStatus] = useState<Status>({ kind: "idle" });
  const [messageLength, setMessageLength] = useState(0);

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = new FormData(form);

    const payload = {
      name: String(data.get("name") ?? ""),
      email: String(data.get("email") ?? ""),
      subject: String(data.get("subject") ?? ""),
      message: String(data.get("message") ?? ""),
      consent: data.get("consent") === "on",
      company: String(data.get("company") ?? ""),
    };

    const parsed = contactSchema.safeParse(payload);
    if (!parsed.success) {
      setStatus({ kind: "invalid", fields: fieldErrorsOf(parsed.error) });
      return;
    }

    setStatus({ kind: "submitting" });

    try {
      const response = await fetch("/api/contact", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(payload),
      });

      const body = (await response.json().catch(() => null)) as ApiErrorBody | null;

      if (response.ok) {
        setStatus({
          kind: "unavailable",
          message:
            "The server accepted the request but delivery is not configured. Nothing was sent or stored.",
        });
        return;
      }

      if (response.status === 400 && body?.error.details?.fields) {
        setStatus({ kind: "invalid", fields: body.error.details.fields });
        return;
      }

      setStatus({
        kind: "unavailable",
        message:
          body?.error.message ??
          "Delivery is not configured in this build. Nothing was sent or stored.",
        ...(body?.error.requestId ? { reference: body.error.requestId } : {}),
      });
    } catch {
      setStatus({
        kind: "error",
        message:
          "The request could not be completed. Check your connection and try again.",
      });
    }
  }

  const nameError = errorFor(status, "name");
  const emailError = errorFor(status, "email");
  const subjectError = errorFor(status, "subject");
  const messageError = errorFor(status, "message");
  const consentError = errorFor(status, "consent");
  const submitting = status.kind === "submitting";

  return (
    <form onSubmit={handleSubmit} noValidate className="space-y-6">
      <div aria-live="polite" role="status">
        {status.kind === "unavailable" ? (
          <div className="rounded-md border border-caravan-warning/40 bg-caravan-warning/10 px-4 py-3 text-sm leading-relaxed text-caravan-warning">
            <p className="font-semibold">Not sent — delivery is not connected yet.</p>
            <p className="mt-1">{status.message}</p>
            {status.reference ? (
              <p className="mt-2 font-mono text-xs opacity-80">
                Reference: {status.reference}
              </p>
            ) : null}
          </div>
        ) : null}
        {status.kind === "error" ? (
          <div className="rounded-md border border-caravan-danger/40 bg-caravan-danger/10 px-4 py-3 text-sm text-caravan-danger">
            {status.message}
          </div>
        ) : null}
        {status.kind === "submitting" ? (
          <p className="text-sm text-caravan-muted">Checking your message…</p>
        ) : null}
      </div>

      {status.kind === "invalid" ? (
        <div
          role="alert"
          className="rounded-md border border-caravan-danger/40 bg-caravan-danger/10 px-4 py-3 text-sm text-caravan-danger"
        >
          Check the highlighted fields and try again.
        </div>
      ) : null}

      <div className="grid gap-6 sm:grid-cols-2">
        <div>
          <label
            htmlFor={FIELD_IDS.name}
            className="block text-sm font-medium text-caravan-ink"
          >
            Name
          </label>
          <input
            id={FIELD_IDS.name}
            name="name"
            type="text"
            autoComplete="name"
            required
            aria-invalid={nameError ? true : undefined}
            aria-describedby={nameError ? `${FIELD_IDS.name}-error` : undefined}
            className="mt-2 w-full rounded-md border border-caravan-line bg-caravan-charcoal px-3 py-2 text-sm text-caravan-ink placeholder:text-caravan-muted/70"
            placeholder="Your name"
          />
          {nameError ? (
            <p
              id={`${FIELD_IDS.name}-error`}
              className="mt-2 text-sm text-caravan-danger"
            >
              {nameError}
            </p>
          ) : null}
        </div>

        <div>
          <label
            htmlFor={FIELD_IDS.email}
            className="block text-sm font-medium text-caravan-ink"
          >
            Email
          </label>
          <input
            id={FIELD_IDS.email}
            name="email"
            type="email"
            autoComplete="email"
            required
            aria-invalid={emailError ? true : undefined}
            aria-describedby={emailError ? `${FIELD_IDS.email}-error` : undefined}
            className="mt-2 w-full rounded-md border border-caravan-line bg-caravan-charcoal px-3 py-2 text-sm text-caravan-ink placeholder:text-caravan-muted/70"
            placeholder="you@example.com"
          />
          {emailError ? (
            <p
              id={`${FIELD_IDS.email}-error`}
              className="mt-2 text-sm text-caravan-danger"
            >
              {emailError}
            </p>
          ) : null}
        </div>
      </div>

      <div>
        <label
          htmlFor={FIELD_IDS.subject}
          className="block text-sm font-medium text-caravan-ink"
        >
          Subject
        </label>
        <select
          id={FIELD_IDS.subject}
          name="subject"
          required
          defaultValue=""
          aria-invalid={subjectError ? true : undefined}
          aria-describedby={subjectError ? `${FIELD_IDS.subject}-error` : undefined}
          className="mt-2 w-full rounded-md border border-caravan-line bg-caravan-charcoal px-3 py-2 text-sm text-caravan-ink"
        >
          <option value="" disabled>
            Choose a subject
          </option>
          {CONTACT_SUBJECTS.map((subject) => (
            <option key={subject.value} value={subject.value}>
              {subject.label}
            </option>
          ))}
        </select>
        {subjectError ? (
          <p
            id={`${FIELD_IDS.subject}-error`}
            className="mt-2 text-sm text-caravan-danger"
          >
            {subjectError}
          </p>
        ) : null}
      </div>

      <div>
        <label
          htmlFor={FIELD_IDS.message}
          className="block text-sm font-medium text-caravan-ink"
        >
          Message
        </label>
        <textarea
          id={FIELD_IDS.message}
          name="message"
          rows={6}
          required
          maxLength={MESSAGE_MAX}
          onChange={(event) => setMessageLength(event.currentTarget.value.length)}
          aria-invalid={messageError ? true : undefined}
          aria-describedby={`${FIELD_IDS.message}-hint${messageError ? ` ${FIELD_IDS.message}-error` : ""}`}
          className="mt-2 w-full rounded-md border border-caravan-line bg-caravan-charcoal px-3 py-2 text-sm text-caravan-ink placeholder:text-caravan-muted/70"
          placeholder="What would you like to ask or report?"
        />
        <p id={`${FIELD_IDS.message}-hint`} className="mt-2 text-xs text-caravan-muted">
          {messageLength} of {MESSAGE_MAX} characters. Minimum {MESSAGE_MIN}.
        </p>
        {messageError ? (
          <p
            id={`${FIELD_IDS.message}-error`}
            className="mt-2 text-sm text-caravan-danger"
          >
            {messageError}
          </p>
        ) : null}
      </div>

      <div>
        <div className="flex items-start gap-3">
          <input
            id={FIELD_IDS.consent}
            name="consent"
            type="checkbox"
            aria-invalid={consentError ? true : undefined}
            aria-describedby={consentError ? `${FIELD_IDS.consent}-error` : undefined}
            className="mt-1 size-4 accent-[var(--color-caravan-gold)]"
          />
          <label
            htmlFor={FIELD_IDS.consent}
            className="text-sm leading-relaxed text-caravan-muted"
          >
            I agree that CARAVAN may process this message in order to respond. Read the{" "}
            <Link href="/privacy" className="text-caravan-gold hover:underline">
              privacy notice
            </Link>
            .
          </label>
        </div>
        {consentError ? (
          <p
            id={`${FIELD_IDS.consent}-error`}
            className="mt-2 text-sm text-caravan-danger"
          >
            {consentError}
          </p>
        ) : null}
      </div>

      {/* Honeypot: hidden from users and assistive technology; bots tend to fill it. */}
      <div className="hidden" aria-hidden="true">
        <label htmlFor="contact-company">Company</label>
        <input
          id="contact-company"
          name="company"
          type="text"
          tabIndex={-1}
          autoComplete="off"
        />
      </div>

      <div className="flex flex-wrap items-center gap-4">
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center justify-center rounded-full bg-caravan-gold px-5 py-3 text-sm font-semibold text-caravan-black transition-colors hover:bg-caravan-gold-bright disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? "Checking…" : "Submit message"}
        </button>
        <p className="text-xs text-caravan-muted">
          Submitting validates your message. It will not be delivered while delivery is
          unavailable.
        </p>
      </div>
    </form>
  );
}
