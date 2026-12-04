"use client";

import { useId, useState } from "react";

const INPUT_CLASS =
  "mt-2 w-full rounded-md border border-caravan-line bg-caravan-charcoal px-3 py-2 text-sm text-caravan-ink placeholder:text-caravan-muted/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-caravan-gold";

export interface TextFieldProps {
  readonly label: string;
  readonly name: string;
  readonly type?: "text" | "email" | "password";
  readonly autoComplete?: string | undefined;
  readonly required?: boolean;
  readonly defaultValue?: string | undefined;
  readonly placeholder?: string | undefined;
  readonly hint?: string | undefined;
  readonly error?: string | undefined;
  readonly minLength?: number | undefined;
  readonly maxLength?: number | undefined;
  readonly disabled?: boolean | undefined;
  readonly id?: string | undefined;
}

export function TextField({
  label,
  name,
  type = "text",
  autoComplete,
  required,
  defaultValue,
  placeholder,
  hint,
  error,
  minLength,
  maxLength,
  disabled,
  id,
}: TextFieldProps) {
  const generatedId = useId();
  const fieldId = id ?? `${name}-${generatedId}`;
  const hintId = `${fieldId}-hint`;
  const errorId = `${fieldId}-error`;
  const [revealed, setRevealed] = useState(false);
  const isPassword = type === "password";
  const describedBy = [hint ? hintId : null, error ? errorId : null]
    .filter(Boolean)
    .join(" ");

  return (
    <div>
      <label htmlFor={fieldId} className="block text-sm font-medium text-caravan-ink">
        {label}
        {required ? (
          <span className="ml-1 text-caravan-muted" aria-hidden="true">
            *
          </span>
        ) : null}
      </label>
      <div className="relative">
        <input
          id={fieldId}
          name={name}
          type={isPassword && revealed ? "text" : type}
          autoComplete={autoComplete}
          required={required}
          defaultValue={defaultValue}
          placeholder={placeholder}
          minLength={minLength}
          maxLength={maxLength}
          disabled={disabled}
          aria-invalid={error ? true : undefined}
          aria-describedby={describedBy.length > 0 ? describedBy : undefined}
          className={`${INPUT_CLASS} ${isPassword ? "pr-20" : ""}`}
        />
        {isPassword ? (
          <button
            type="button"
            onClick={() => setRevealed((value) => !value)}
            aria-pressed={revealed}
            className="absolute top-1/2 right-2 mt-1 -translate-y-1/2 rounded px-2 py-1 text-xs font-medium text-caravan-muted hover:text-caravan-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-caravan-gold"
          >
            {revealed ? "Hide" : "Show"}
            <span className="sr-only"> {label.toLowerCase()}</span>
          </button>
        ) : null}
      </div>
      {hint ? (
        <p id={hintId} className="mt-2 text-xs text-caravan-muted">
          {hint}
        </p>
      ) : null}
      {error ? (
        <p id={errorId} className="mt-2 text-sm text-caravan-danger">
          {error}
        </p>
      ) : null}
    </div>
  );
}
