import Link from 'next/link';
import { catalogueHref, type CatalogueSearch } from '@/modules/discovery/search-params';

/**
 * Page links for the catalogue. The list is a stable total order (see
 * `searchPublishedOpportunities`), so walking these pages cannot repeat or skip a
 * record within one snapshot of the data.
 */
export function Pagination({
  values,
  page,
  totalPages,
}: {
  values: CatalogueSearch;
  page: number;
  totalPages: number;
}) {
  if (totalPages <= 1) {
    return null;
  }

  const windowStart = Math.max(1, Math.min(page - 2, totalPages - 4));
  const windowEnd = Math.min(totalPages, windowStart + 4);
  const pages: number[] = [];
  for (let candidate = windowStart; candidate <= windowEnd; candidate += 1) {
    pages.push(candidate);
  }

  const linkClass =
    'inline-flex min-w-9 items-center justify-center rounded-sm border px-3 py-2 text-sm transition-colors';
  const idle = 'border-line-strong text-muted-strong hover:border-gold-500 hover:text-gold-200';
  const current = 'border-gold-500 bg-gold-500/15 font-semibold text-gold-200';

  return (
    <nav aria-label="Catalogue pages" className="mt-10 flex flex-wrap items-center gap-2">
      {page > 1 ? (
        <Link
          href={catalogueHref(values, { page: page - 1 })}
          rel="prev"
          className={`${linkClass} ${idle}`}
        >
          Previous
        </Link>
      ) : null}

      {windowStart > 1 ? (
        <>
          <Link href={catalogueHref(values, { page: 1 })} className={`${linkClass} ${idle}`}>
            1
          </Link>
          {windowStart > 2 ? <span className="px-1 text-muted">…</span> : null}
        </>
      ) : null}

      {pages.map((candidate) => (
        <Link
          key={candidate}
          href={catalogueHref(values, { page: candidate })}
          aria-current={candidate === page ? 'page' : undefined}
          className={`${linkClass} ${candidate === page ? current : idle}`}
        >
          {candidate}
        </Link>
      ))}

      {windowEnd < totalPages ? (
        <>
          {windowEnd < totalPages - 1 ? <span className="px-1 text-muted">…</span> : null}
          <Link
            href={catalogueHref(values, { page: totalPages })}
            className={`${linkClass} ${idle}`}
          >
            {totalPages}
          </Link>
        </>
      ) : null}

      {page < totalPages ? (
        <Link
          href={catalogueHref(values, { page: page + 1 })}
          rel="next"
          className={`${linkClass} ${idle}`}
        >
          Next
        </Link>
      ) : null}
    </nav>
  );
}
