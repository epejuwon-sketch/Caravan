import { ButtonLink } from '@/components/ui/button-link';

export default function NotFound() {
  return (
    <div className="container-page py-24">
      <div className="mx-auto max-w-xl rounded-sm border border-line bg-ink-900 p-8 text-center">
        <p className="mb-3 eyebrow">404</p>
        <h1 className="font-display text-3xl text-cream">This page does not exist</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted">
          The page may have moved, or the opportunity may no longer be published. CARAVAN only shows
          opportunities that are verified and currently published.
        </p>
        <div className="mt-6 flex flex-wrap justify-center gap-3">
          <ButtonLink href="/opportunities">Browse the catalogue</ButtonLink>
          <ButtonLink href="/" variant="secondary">
            Back to home
          </ButtonLink>
        </div>
      </div>
    </div>
  );
}
