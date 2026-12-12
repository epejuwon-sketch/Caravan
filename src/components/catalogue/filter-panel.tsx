'use client';

import { useId, useState, type ReactNode } from 'react';

/**
 * Collapsible filter container. Closed by default on small screens, always open
 * from the `md` breakpoint up, where the panel is a sidebar-style block.
 */
export function FilterPanel({
  activeCount,
  children,
}: {
  activeCount: number;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const panelId = useId();

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((current) => !current)}
        aria-expanded={open}
        aria-controls={panelId}
        className="flex w-full items-center justify-between rounded-sm border border-line-strong bg-ink-900 px-4 py-3 text-sm font-semibold text-cream transition-colors hover:border-gold-500 md:hidden"
      >
        <span>
          Filters
          {activeCount > 0 ? (
            <span className="ml-2 rounded-sm bg-gold-500/15 px-2 py-0.5 text-xs text-gold-300">
              {activeCount} active
            </span>
          ) : null}
        </span>
        <span aria-hidden="true" className="text-gold-400">
          {open ? '−' : '+'}
        </span>
      </button>

      <div id={panelId} className={open ? 'mt-4 block' : 'mt-4 hidden md:block'}>
        {children}
      </div>
    </div>
  );
}
