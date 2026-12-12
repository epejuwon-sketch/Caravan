import type { Metadata, Viewport } from 'next';
import type { ReactNode } from 'react';
import './globals.css';
import { FloatingAssistantMount } from '@/components/auriela/floating-assistant-mount';
import { SiteFooter } from '@/components/site-footer';
import { SiteHeader } from '@/components/site-header';

const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'http://localhost:3000';

export const metadata: Metadata = {
  metadataBase: new URL(appUrl),
  title: {
    default: 'CARAVAN — funding and opportunity infrastructure',
    template: '%s · CARAVAN',
  },
  description:
    'CARAVAN helps individuals, organisations and institutions in Nigeria discover, verify and pursue legitimate funding opportunities.',
  applicationName: 'CARAVAN',
  robots: { index: true, follow: true },
};

export const viewport: Viewport = {
  themeColor: '#050505',
  colorScheme: 'dark',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en-NG">
      <body className="min-h-screen antialiased">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:absolute focus:top-3 focus:left-3 focus:z-50 focus:rounded-sm focus:bg-gold-500 focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-ink-950"
        >
          Skip to content
        </a>
        <SiteHeader />
        <main id="main" className="min-h-[60vh]">
          {children}
        </main>
        <SiteFooter />
        <FloatingAssistantMount />
      </body>
    </html>
  );
}
