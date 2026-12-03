import Link from "next/link";

import { APPLICANT_TYPES } from "@/content/applicant-types";

export function PathwayGrid({ limit }: { readonly limit?: number }) {
  const entries =
    typeof limit === "number" ? APPLICANT_TYPES.slice(0, limit) : APPLICANT_TYPES;

  return (
    <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {entries.map((applicant) => (
        <li key={applicant.slug}>
          <Link
            href={applicant.route}
            className="group flex h-full flex-col rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal p-5 no-underline transition-colors hover:border-caravan-gold/50"
          >
            <h3 className="text-base font-semibold text-caravan-ink group-hover:text-caravan-gold-bright">
              {applicant.navLabel}
            </h3>
            <p className="mt-2 flex-1 text-sm leading-relaxed text-caravan-muted">
              {applicant.summary}
            </p>
            <p className="mt-4 text-xs tracking-[0.12em] text-caravan-gold uppercase">
              Open pathway
            </p>
          </Link>
        </li>
      ))}
    </ul>
  );
}
