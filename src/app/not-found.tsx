import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto flex w-full max-w-2xl flex-col items-start px-6 py-24">
      <p className="font-mono text-xs tracking-[0.2em] text-caravan-gold uppercase">
        404
      </p>
      <h1 className="mt-4 text-3xl font-semibold tracking-tight">Page not found</h1>
      <p className="mt-4 text-sm leading-relaxed text-caravan-muted">
        The page you requested does not exist. If you followed a link from inside CARAVAN,
        that is a defect worth reporting.
      </p>
      <div className="mt-8 flex flex-wrap gap-3">
        <Link
          href="/"
          className="rounded-full bg-caravan-gold px-5 py-2.5 text-sm font-semibold text-caravan-black no-underline hover:bg-caravan-gold-bright"
        >
          Return home
        </Link>
        <Link
          href="/opportunities"
          className="rounded-md border border-caravan-line px-5 py-2.5 text-sm font-semibold text-caravan-ink no-underline hover:border-caravan-gold/60"
        >
          Opportunities
        </Link>
        <Link
          href="/contact"
          className="rounded-md border border-caravan-line px-5 py-2.5 text-sm font-semibold text-caravan-ink no-underline hover:border-caravan-gold/60"
        >
          Contact
        </Link>
      </div>
    </div>
  );
}
