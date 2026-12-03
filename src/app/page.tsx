import Link from "next/link";

export const metadata = {
  title: "Funding opportunities, verified first",
};

const FOUNDATION_FACTS = [
  {
    title: "Verification before publication",
    body: "An opportunity may only be published after a named human reviewer confirms it against a stored source snapshot. Automated discovery cannot verify anything.",
  },
  {
    title: "Eligibility with reasons",
    body: "Matching is designed to explain every pass and fail against a structured rule, rather than producing confident-sounding guesses.",
  },
  {
    title: "Documents kept private",
    body: "Applicant documents are designed for private storage, tenant-scoped access and malware screening, never a public bucket.",
  },
] as const;

const NOT_LIVE = [
  "User accounts and organisations",
  "The opportunity catalogue",
  "Applications and document upload",
  "Subscriptions and payments",
] as const;

export default function HomePage() {
  return (
    <div className="mx-auto w-full max-w-6xl px-6">
      <section className="border-b border-caravan-line py-20 sm:py-28">
        <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-caravan-line px-3 py-1 text-xs tracking-[0.18em] text-caravan-muted uppercase">
          <span aria-hidden="true" className="size-1.5 rounded-full bg-caravan-gold" />
          Foundation build
        </p>
        <h1 className="max-w-3xl text-4xl leading-tight font-semibold tracking-tight text-balance sm:text-6xl">
          Funding opportunities, <span className="text-caravan-gold">verified</span>{" "}
          before they reach you.
        </h1>
        <p className="mt-6 max-w-2xl text-lg leading-relaxed text-caravan-muted">
          CARAVAN is being built to organise legitimate grants, competitions, accelerators
          and support programmes for individuals, entrepreneurs, NGOs, hospitals, schools
          and larger organisations — starting with Nigeria.
        </p>
        <div className="mt-10 flex flex-wrap items-center gap-4">
          <Link
            href="/status"
            className="rounded-md bg-caravan-gold px-5 py-3 text-sm font-semibold text-caravan-black no-underline transition-colors hover:bg-caravan-gold-bright"
          >
            View system status
          </Link>
          <a
            href="/api/health/ready"
            className="rounded-md border border-caravan-line px-5 py-3 text-sm font-semibold text-caravan-ink no-underline transition-colors hover:border-caravan-gold/60"
          >
            Readiness JSON
          </a>
        </div>
      </section>

      <section aria-labelledby="principles" className="py-16">
        <h2 id="principles" className="text-2xl font-semibold tracking-tight">
          How CARAVAN will earn trust
        </h2>
        <div className="mt-8 grid gap-5 md:grid-cols-3">
          {FOUNDATION_FACTS.map((item) => (
            <article
              key={item.title}
              className="rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal p-6"
            >
              <h3 className="text-base font-semibold text-caravan-ink">{item.title}</h3>
              <p className="mt-3 text-sm leading-relaxed text-caravan-muted">
                {item.body}
              </p>
            </article>
          ))}
        </div>
      </section>

      <section
        aria-labelledby="not-live"
        className="mb-20 rounded-[var(--radius-card)] border border-caravan-line bg-caravan-charcoal p-6 sm:p-8"
      >
        <h2 id="not-live" className="text-xl font-semibold tracking-tight">
          What is not live yet
        </h2>
        <p className="mt-3 max-w-2xl text-sm leading-relaxed text-caravan-muted">
          This deployment is an engineering foundation. It has no accounts and no
          opportunity data, so nothing here should be read as a working funding service.
        </p>
        <ul className="mt-5 grid gap-2 text-sm text-caravan-muted sm:grid-cols-2">
          {NOT_LIVE.map((item) => (
            <li key={item} className="flex items-start gap-2">
              <span
                aria-hidden="true"
                className="mt-2 size-1 shrink-0 rounded-full bg-caravan-gold-dim"
              />
              {item}
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
