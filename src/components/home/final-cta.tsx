import { ActionGroup, ButtonLink } from "@/components/ui/button-link";

export function FinalCta() {
  return (
    <section className="py-16 sm:py-20">
      <div className="mx-auto w-full max-w-6xl px-6">
        <div className="rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal p-8 sm:p-12">
          <p className="text-xs tracking-[0.16em] text-caravan-gold uppercase">
            Start here
          </p>
          <h2 className="mt-3 max-w-2xl text-2xl font-semibold tracking-tight text-balance sm:text-3xl">
            Find the pathway that fits, then see what is actually available.
          </h2>
          <p className="mt-4 max-w-2xl text-sm leading-relaxed text-caravan-muted">
            The catalogue is live, and every listing names its funder, links to the
            official source and shows the date CARAVAN last checked it. If nothing matches
            your circumstances yet, the page says so instead of filling the gap with
            invented programmes.
          </p>
          <ActionGroup>
            <ButtonLink href="/who-we-serve">Find your pathway</ButtonLink>
            <ButtonLink href="/contact" variant="secondary">
              Contact CARAVAN
            </ButtonLink>
          </ActionGroup>
        </div>
      </div>
    </section>
  );
}
