'use client';

import { useRouter } from 'next/navigation';
import { useTransition } from 'react';

/**
 * Sort control. Navigation only: the destination URLs are built on the server
 * from the current filters, so no filter logic lives in the browser.
 */
export function SortSelect({
  value,
  options,
  hrefs,
}: {
  value: string;
  options: { value: string; label: string }[];
  hrefs: Record<string, string>;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  return (
    <div className="flex items-center gap-2">
      <label htmlFor="catalogue-sort" className="text-xs font-semibold tracking-wide text-muted">
        Sort
      </label>
      <select
        id="catalogue-sort"
        value={value}
        disabled={isPending}
        onChange={(event) => {
          const href = hrefs[event.target.value];
          if (href) startTransition(() => router.push(href));
        }}
        className="rounded-sm border border-line-strong bg-ink-950 px-3 py-2 text-sm text-cream focus:border-gold-500"
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </select>
    </div>
  );
}
