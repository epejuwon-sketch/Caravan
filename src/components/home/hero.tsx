import Link from "next/link";

import { ActionGroup, ButtonLink } from "@/components/ui/button-link";
import { SITE } from "@/content/site";

export function Hero() {
  return (
    <section className="relative isolate overflow-hidden border-b border-caravan-line/70">
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 -z-10 bg-[radial-gradient(60%_60%_at_75%_0%,rgba(255,189,85,0.10),transparent_70%)]"
      />
      <div className="mx-auto grid w-full max-w-6xl gap-14 px-6 py-16 sm:py-24 lg:grid-cols-[1.15fr_0.85fr] lg:items-start">
        <div>
          <p className="inline-flex items-center gap-2 rounded-full border border-caravan-line px-3 py-1 text-xs tracking-[0.16em] text-caravan-muted uppercase">
            <span aria-hidden="true" className="size-1.5 rounded-full bg-caravan-gold" />
            {SITE.primaryMarket} first · International expansion planned
          </p>

          <h1 className="mt-6 max-w-3xl text-4xl leading-[1.05] font-semibold tracking-tight text-balance sm:text-6xl">
            Funding opportunities, <span className="text-caravan-gold">verified</span>{" "}
            before they reach you.
          </h1>

          <p className="mt-6 max-w-xl text-lg leading-relaxed text-caravan-muted">
            CARAVAN helps eligible applicants discover, assess and prepare for legitimate
            grants, competitions, accelerators and support programmes — with a named
            funder, an official source and a human check behind every published listing.
          </p>

          <ActionGroup>
            <ButtonLink href="/opportunities">Explore opportunities</ButtonLink>
            <ButtonLink href="/how-it-works" variant="secondary">
              Learn how it works
            </ButtonLink>
          </ActionGroup>

          <p className="mt-6 max-w-xl text-sm leading-relaxed text-caravan-muted">
            CARAVAN does not award funding or guarantee application success. The
            Opportunities page shows exactly what is published, what each listing is based
            on, and how recently the source was checked.
          </p>
        </div>

        <aside
          aria-label="How a CARAVAN listing is verified"
          className="rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal p-6 shadow-[0_24px_60px_-40px_rgba(0,0,0,0.9)] sm:p-7"
        >
          <p className="text-[0.7rem] font-medium tracking-[0.24em] text-caravan-gold uppercase">
            Verification pipeline
          </p>
          <ol className="mt-5 space-y-4">
            {[
              [
                "Discovered",
                "A lead from a curated source, a partner feed or a reviewer.",
              ],
              [
                "Under review",
                "A named reviewer checks the funder, amount, eligibility and dates.",
              ],
              ["Verified", "Source evidence is stored, with the date it was checked."],
              [
                "Published",
                "Only verified records appear publicly, with provenance shown.",
              ],
            ].map(([title, description], index) => (
              <li key={title} className="flex gap-4">
                <span
                  aria-hidden="true"
                  className="mt-1 font-mono text-xs text-caravan-gold-dim"
                >
                  0{index + 1}
                </span>
                <div>
                  <p className="text-sm font-medium text-caravan-ink">{title}</p>
                  <p className="mt-1 text-sm leading-relaxed text-caravan-muted">
                    {description}
                  </p>
                </div>
              </li>
            ))}
          </ol>
          <p className="mt-6 border-t border-caravan-line pt-4 text-xs leading-relaxed text-caravan-muted">
            Automated discovery can never verify a listing. Expired and withdrawn
            programmes are marked, not quietly deleted.{" "}
            <Link
              href="/how-it-works#verification"
              className="text-caravan-gold hover:underline"
            >
              Read the verification approach
            </Link>
            .
          </p>
        </aside>
      </div>
    </section>
  );
}
