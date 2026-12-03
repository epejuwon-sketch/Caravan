import Link from "next/link";

import { MainNavigation } from "@/components/nav/main-navigation";
import { MobileNavigation } from "@/components/nav/mobile-navigation";
import { ButtonLink } from "@/components/ui/button-link";
import { ACCOUNT_STATUS, SITE } from "@/content/site";

export function SiteHeader() {
  return (
    <header className="relative border-b border-caravan-line bg-caravan-black">
      <div className="mx-auto flex w-full max-w-6xl items-center justify-between gap-6 px-6 py-4">
        <Link
          href="/"
          aria-label="CARAVAN home"
          className="flex items-center gap-3 text-caravan-ink no-underline"
        >
          <span
            aria-hidden="true"
            className="inline-block size-2.5 rounded-full bg-caravan-gold"
          />
          <span className="text-lg font-semibold tracking-[0.22em]">{SITE.name}</span>
        </Link>

        <div className="hidden items-center gap-8 lg:flex">
          <MainNavigation />
          <div className="flex items-center gap-4">
            <Link
              href="/login"
              className="text-sm font-medium text-caravan-ink no-underline hover:text-caravan-gold"
            >
              Sign in
            </Link>
            <Link
              href="/register"
              className="text-sm font-medium text-caravan-muted no-underline hover:text-caravan-gold"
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
