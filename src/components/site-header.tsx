import Link from "next/link";

import { MainNavigation } from "@/components/nav/main-navigation";
import { MobileNavigation } from "@/components/nav/mobile-navigation";
import { ButtonLink } from "@/components/ui/button-link";
import { ACCOUNT_STATUS, SITE } from "@/content/site";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-caravan-line/80 bg-caravan-black/95 backdrop-blur">
      <div className="mx-auto flex w-full max-w-6xl flex-wrap items-center justify-between gap-x-6 gap-y-2 px-6 py-4">
        <Link
          href="/"
          aria-label="CARAVAN home"
          className="group flex items-center gap-3 text-caravan-ink no-underline"
        >
          <span
            aria-hidden="true"
            className="inline-block size-2.5 rounded-full bg-caravan-gold transition-transform group-hover:scale-110"
          />
          <span className="text-lg font-semibold tracking-[0.22em]">{SITE.name}</span>
        </Link>

        <div className="hidden min-w-0 flex-wrap items-center gap-x-6 gap-y-2 xl:flex">
          <MainNavigation />
          <div className="flex items-center gap-5">
            <Link
              href="/login"
              className="text-sm font-medium text-caravan-ink no-underline hover:text-caravan-gold-bright"
            >
              Sign in
            </Link>
            <Link
              href="/register"
              className="text-sm font-medium text-caravan-muted no-underline hover:text-caravan-gold-bright"
            >
              Create account
            </Link>
            <span className="sr-only">{ACCOUNT_STATUS.note}</span>
            <ButtonLink href="/opportunities" size="sm">
              Explore opportunities
            </ButtonLink>
          </div>
        </div>

        <MobileNavigation />
      </div>
    </header>
  );
}
