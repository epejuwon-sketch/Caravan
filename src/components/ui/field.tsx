import type { ReactNode } from 'react';

const INPUT_CLASSES =
  'w-full rounded-sm border border-line bg-ink-900 px-3 py-2.5 text-sm text-cream placeholder:text-muted/70 focus:border-gold-500 focus:outline-none';

type FieldProps = {
  label: string;
  name: string;
  /** DOM id, when two forms on one page share a field name. */
  id?: string;
  type?: 'text' | 'email' | 'password' | 'url' | 'number';
  required?: boolean;
  autoComplete?: string;
  defaultValue?: string;
  placeholder?: string;
  hint?: string;
  errors?: string[];
  disabled?: boolean;
  minLength?: number;
  maxLength?: number;
};

export function Field({
  label,
  name,
  id,
  type = 'text',
  required,
  autoComplete,
  defaultValue,
  placeholder,
  hint,
  errors,
  disabled,
  minLength,
  maxLength,
}: FieldProps) {
  const fieldId = id ?? name;
  const describedBy = [hint ? `${fieldId}-hint` : null, errors?.length ? `${fieldId}-error` : null]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={fieldId}
        className="block text-xs font-semibold tracking-wide text-muted-strong"
      >
        {label}
        {required ? <span className="text-gold-400"> *</span> : null}
      </label>
      <input
        id={fieldId}
        name={name}
        type={type}
        required={required}
        autoComplete={autoComplete}
        defaultValue={defaultValue}
        placeholder={placeholder}
        disabled={disabled}
        minLength={minLength}
        maxLength={maxLength}
        aria-invalid={errors?.length ? true : undefined}
        aria-describedby={describedBy || undefined}
        className={INPUT_CLASSES}
      />
      {hint ? (
        <p id={`${fieldId}-hint`} className="text-xs text-muted">
          {hint}
        </p>
      ) : null}
      {errors?.length ? (
        <p id={`${fieldId}-error`} className="text-xs text-red-300">
          {errors[0]}
        </p>
      ) : null}
    </div>
  );
}

type TextareaFieldProps = {
  label: string;
  name: string;
  /** DOM id, when two forms on one page share a field name. */
  id?: string;
  defaultValue?: string;
  placeholder?: string;
  hint?: string;
  errors?: string[];
  rows?: number;
  maxLength?: number;
};

export function TextareaField({
  label,
  name,
  id,
  defaultValue,
  placeholder,
  hint,
  errors,
  rows = 4,
  maxLength,
}: TextareaFieldProps) {
  const fieldId = id ?? name;

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={fieldId}
        className="block text-xs font-semibold tracking-wide text-muted-strong"
      >
        {label}
      </label>
      <textarea
        id={fieldId}
        name={name}
        rows={rows}
        defaultValue={defaultValue}
        placeholder={placeholder}
        maxLength={maxLength}
        aria-invalid={errors?.length ? true : undefined}
        className={INPUT_CLASSES}
      />
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
      {errors?.length ? <p className="text-xs text-red-300">{errors[0]}</p> : null}
    </div>
  );
}

type SelectFieldProps = {
  label: string;
  name: string;
  /** DOM id, when two forms on one page share a field name. */
  id?: string;
  options: readonly { value: string; label: string }[];
  defaultValue?: string;
  errors?: string[];
  hint?: string;
};

export function SelectField({
  label,
  name,
  id,
  options,
  defaultValue,
  errors,
  hint,
}: SelectFieldProps) {
  const fieldId = id ?? name;

  return (
    <div className="space-y-1.5">
      <label
        htmlFor={fieldId}
        className="block text-xs font-semibold tracking-wide text-muted-strong"
      >
        {label}
      </label>
      <select
        id={fieldId}
        name={name}
        defaultValue={defaultValue}
        aria-invalid={errors?.length ? true : undefined}
        className={INPUT_CLASSES}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value} className="bg-ink-900">
            {option.label}
          </option>
        ))}
      </select>
      {hint ? <p className="text-xs text-muted">{hint}</p> : null}
      {errors?.length ? <p className="text-xs text-red-300">{errors[0]}</p> : null}
    </div>
  );
}

type CheckboxFieldProps = {
  label: string;
  name: string;
  defaultChecked?: boolean;
  hint?: string;
};

export function CheckboxField({ label, name, defaultChecked, hint }: CheckboxFieldProps) {
  const describedBy = hint ? `${name}-hint` : undefined;

  return (
    <div className="space-y-1">
      <label htmlFor={name} className="flex items-start gap-2.5 text-sm text-cream">
        <input
          id={name}
          name={name}
          type="checkbox"
          defaultChecked={defaultChecked}
          aria-describedby={describedBy}
          className="mt-0.5 h-4 w-4 shrink-0 rounded-sm border border-line bg-ink-900 accent-gold-500"
        />
        <span>{label}</span>
      </label>
      {hint ? (
        <p id={`${name}-hint`} className="pl-6 text-xs text-muted">
          {hint}
        </p>
      ) : null}
    </div>
  );
}

export function HiddenInput({ name, value }: { name: string; value: string }) {
  return <input type="hidden" name={name} value={value} />;
}

export function FormSection({
  title,
  description,
  actions,
  children,
}: {
  title: string;
  description?: string;
  /** Optional badge or link shown beside the title. */
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="rounded-sm border border-line bg-ink-900/60 p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="font-display text-xl text-cream">{title}</h2>
          {description ? <p className="mt-1 text-sm text-muted">{description}</p> : null}
        </div>
        {actions ? <div className="shrink-0">{actions}</div> : null}
      </div>
      <div className="mt-5">{children}</div>
    </section>
  );
}
