import Link from "next/link";

import type { FundingCategory } from "@/content/funding-categories";

export function CategoryGrid({
  categories,
}: {
  readonly categories: readonly FundingCategory[];
}) {
  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {categories.map((category) => (
        <li key={category.slug}>
          <Link
            href={`/opportunities?category=${category.slug}`}
            className="group flex h-full flex-col justify-between rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal p-5 no-underline transition-colors hover:border-caravan-gold/50"
          >
            <div>
              <h3 className="text-base font-semibold text-caravan-ink group-hover:text-caravan-gold-bright">
                {category.name}
              </h3>
              <p className="mt-2 text-sm leading-relaxed text-caravan-muted">
                {category.summary}
              </p>
            </div>
            <p className="mt-4 text-xs tracking-[0.12em] text-caravan-gold uppercase">
              View category
            </p>
          </Link>
        </li>
      ))}
    </ul>
  );
}
