import Link from 'next/link';

const PLATFORM_LINKS = [
  { href: '/opportunities', label: 'Opportunity catalogue' },
  { href: '/#verification', label: 'Verification policy' },
  { href: '/#auriela', label: 'AURIELA' },
  { href: '/#organisations', label: 'For organisations' },
  { href: '/pricing', label: 'Plans and pricing' },
];

const TRUST_LINKS = [
  { href: '/#data-handling', label: 'Data handling' },
  { href: '/#verification', label: 'Source provenance' },
  { href: '/#status', label: 'Platform status' },
];

export function SiteFooter() {
  return (
    <footer className="mt-20 border-t border-line bg-ink-900">
      <div className="container-page grid gap-10 py-12 md:grid-cols-[1.4fr_1fr_1fr]">
        <div className="space-y-3">
          <div className="flex items-center gap-3">
            <span aria-hidden="true" className="size-2 rotate-45 bg-gold-500" />
            <span className="text-sm font-semibold tracking-[0.28em]">CARAVAN</span>
          </div>
          <p className="max-w-sm text-sm leading-relaxed text-muted">
            Funding and opportunity infrastructure. Built for Nigeria, architected for global
            expansion.
          </p>
          <p className="text-xs text-muted">
            CARAVAN does not guarantee funding and does not submit applications on your behalf.
          </p>
        </div>

        <nav aria-label="Platform">
          <h2 className="mb-3 eyebrow">Platform</h2>
          <ul className="space-y-2 text-sm">
            {PLATFORM_LINKS.map((link) => (
              <li key={link.href}>
                <Link href={link.href} className="text-muted-strong hover:text-gold-300">
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>

        <nav aria-label="Trust">
          <h2 className="mb-3 eyebrow">Trust</h2>
          <ul className="space-y-2 text-sm">
            {TRUST_LINKS.map((link) => (
              <li key={link.href}>
                <Link href={link.href} className="text-muted-strong hover:text-gold-300">
                  {link.label}
                </Link>
              </li>
            ))}
          </ul>
        </nav>
      </div>
      <div className="border-t border-line">
        <div className="container-page flex flex-col gap-2 py-5 text-xs text-muted md:flex-row md:items-center md:justify-between">
          <p>© {new Date().getFullYear()} CARAVAN. All rights reserved.</p>
          <p>Every published opportunity links to its official source.</p>
        </div>
      </div>
    </footer>
  );
}
