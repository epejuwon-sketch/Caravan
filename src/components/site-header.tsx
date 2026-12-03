import Link from "next/link";

export function SiteHeader() {
  return (
    <header className="border-b border-caravan-line">
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-6 px-6 py-4">
        <Link
          href="/"
          className="flex items-center gap-3 text-caravan-ink no-underline"
          aria-label="CARAVAN home"
        >
          <span
            aria-hidden="true"
            className="inline-block size-2.5 rounded-full bg-caravan-gold"
          />
          <span className="text-lg font-semibold tracking-[0.22em]">CARAVAN</span>
        </Link>

        <nav aria-label="Primary" className="flex items-center gap-5 text-sm">
          <Link
            href="/status"
            className="text-caravan-muted no-underline transition-colors hover:text-caravan-ink"
          >
            System status
          </Link>
          <span
            className="rounded-full border border-caravan-line px-3 py-1 text-xs text-caravan-muted"
            aria-label="Build stage"
          >
            Foundation build
          </span>
        </nav>
      </div>
    </header>
  );
}
