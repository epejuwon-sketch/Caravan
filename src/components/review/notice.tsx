export function ReviewNotice({
  notice,
  error,
}: {
  readonly notice?: string | undefined;
  readonly error?: string | undefined;
}) {
  if (!notice && !error) return null;
  return (
    <div aria-live="polite" className="mt-6">
      {error ? (
        <p
          role="alert"
          className="rounded-[var(--radius-card)] border border-caravan-danger/40 bg-caravan-danger/10 px-5 py-4 text-sm text-caravan-danger"
        >
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="rounded-[var(--radius-card)] border border-caravan-success/40 bg-caravan-success/10 px-5 py-4 text-sm text-caravan-success">
          {notice}
        </p>
      ) : null}
    </div>
  );
}

export function formatDate(value: Date | string | null): string {
  if (!value) return "Never";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "Unknown";
  return date.toLocaleDateString("en-GB", {
    year: "numeric",
    month: "short",
    day: "numeric",
  });
}

export function daysSince(value: Date | string | null): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const days = Math.floor((Date.now() - date.getTime()) / 86_400_000);
  if (days <= 0) return "today";
  return `${days} day${days === 1 ? "" : "s"}`;
}
