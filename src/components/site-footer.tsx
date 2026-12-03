import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="border-t border-caravan-line">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-3 px-6 py-8 text-sm text-caravan-muted sm:flex-row sm:items-center sm:justify-between">
        <p className="max-w-xl">
          CARAVAN is in a foundation build. Accounts, opportunities, applications and
          payments are not yet available.
        </p>
        <nav aria-label="Footer" className="flex items-center gap-4">
          <Link href="/status" className="text-caravan-muted hover:text-caravan-ink">
            Status
          </Link>
          <a href="/api/health" className="text-caravan-muted hover:text-caravan-ink">
            Health API
          </a>
        </nav>
      </div>
    </footer>
  );
}
