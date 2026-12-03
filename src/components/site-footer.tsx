import Link from "next/link";

import { FOOTER_NAV } from "@/content/navigation";
import { SITE } from "@/content/site";

export function SiteFooter() {
  return (
    <footer className="border-t border-caravan-line bg-caravan-black">
      <div className="mx-auto w-full max-w-6xl px-6 py-14">
        <div className="grid gap-10 lg:grid-cols-[1.3fr_2fr]">
          <div>
            <p className="flex items-center gap-3 text-caravan-ink">
              <span
                aria-hidden="true"
                className="inline-block size-2.5 rounded-full bg-caravan-gold"
              />
              <span className="text-base font-semibold tracking-[0.22em]">
                {SITE.name}
              </span>
            </p>
            <p className="mt-4 max-w-sm text-sm leading-relaxed text-caravan-muted">
              CARAVAN organises legitimate funding opportunities so that applicants can
              check eligibility, understand requirements and prepare properly. CARAVAN is
              not a funder and does not award grants.
            </p>
            <p className="mt-4 text-xs tracking-[0.14em] text-caravan-muted uppercase">
              Nigeria first · United Kingdom planned
            </p>
            <p className="mt-2 text-xs text-caravan-muted">
              {SITE.stageLabel}: accounts and applications are not available yet. The
              opportunity catalogue lists verified programmes only.
            </p>
          </div>

          <nav aria-label="Footer" className="grid gap-8 sm:grid-cols-2 lg:grid-cols-4">
            {FOOTER_NAV.map((group) => (
              <div key={group.title}>
                <h2 className="text-xs tracking-[0.16em] text-caravan-ink uppercase">
                  {group.title}
                </h2>
                <ul className="mt-4 space-y-2.5 text-sm">
                  {group.items.map((item) => (
                    <li key={`${group.title}-${item.href}-${item.label}`}>
                      <Link
                        href={item.href}
                        className="text-caravan-muted no-underline hover:text-caravan-gold-bright"
                      >
                        {item.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </nav>
        </div>

        <div className="mt-12 flex flex-col gap-3 border-t border-caravan-line pt-6 text-xs text-caravan-muted sm:flex-row sm:items-center sm:justify-between">
          <p>
            CARAVAN. Information about funding opportunities, not financial or legal
            advice.
          </p>
          <p className="flex items-center gap-4">
            <Link href="/status" className="no-underline hover:text-caravan-gold-bright">
              System status
            </Link>
            <a href="/api/health" className="no-underline hover:text-caravan-gold-bright">
              Health API
            </a>
          </p>
        </div>
      </div>
    </footer>
  );
}
