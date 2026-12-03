import Link from "next/link";

export interface Crumb {
  readonly href: string;
  readonly label: string;
}

export function Breadcrumbs({ items }: { readonly items: readonly Crumb[] }) {
  if (items.length === 0) return null;

  return (
    <nav aria-label="Breadcrumb" className="mb-6">
      <ol className="flex flex-wrap items-center gap-2 text-xs text-caravan-muted">
        {items.map((item, index) => {
          const isLast = index === items.length - 1;
          return (
            <li key={item.href} className="flex items-center gap-2">
              {isLast ? (
                <span aria-current="page" className="text-caravan-ink">
                  {item.label}
                </span>
              ) : (
                <>
                  <Link href={item.href} className="hover:text-caravan-gold-bright">
                    {item.label}
                  </Link>
                  <span aria-hidden="true" className="text-caravan-line">
                    /
                  </span>
                </>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

export function BreadcrumbJsonLd({ items }: { readonly items: readonly Crumb[] }) {
  const data = {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: items.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.label,
      item: item.href,
    })),
  };

  return (
    <script
      type="application/ld+json"
      // Structured data is generated from the page's own breadcrumbs.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }}
    />
  );
}
