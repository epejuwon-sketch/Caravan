import Link from 'next/link';

const NAV_LINKS = [
  { href: '/opportunities', label: 'Opportunities' },
  { href: '/#verification', label: 'Verification' },
  { href: '/#auriela', label: 'AURIELA' },
  { href: '/#organisations', label: 'For organisations' },
];

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-line bg-ink-950/95 backdrop-blur">
      <div className="container-page flex flex-col gap-3 py-4 md:flex-row md:items-center md:justify-between md:gap-6">
        <div className="flex items-center justify-between gap-4">
          <Link href="/" className="group flex items-center gap-3" aria-label="CARAVAN home">
            <span aria-hidden="true" className="size-2 rotate-45 bg-gold-500" />
            <span className="text-base font-semibold tracking-[0.28em] text-cream">CARAVAN</span>
          </Link>
          <Link
            href="/opportunities"
            className="rounded-sm border border-gold-600 px-3 py-1.5 text-xs font-semibold tracking-wide text-gold-300 transition-colors hover:border-gold-400 hover:text-gold-200 md:hidden"
          >
            Browse
          </Link>
        </div>
        <nav aria-label="Primary" className="-mx-3 md:mx-0">
          <ul className="flex flex-wrap items-center gap-x-1 gap-y-0.5 text-sm md:flex-nowrap">
            {NAV_LINKS.map((link) => (
              <li key={link.href}>
                <Link
                  href={link.href}
                  className="rounded-sm px-3 py-2 text-muted-strong transition-colors hover:text-gold-300"
                >
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </header>
  );
}
