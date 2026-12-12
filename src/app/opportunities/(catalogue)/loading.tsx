export default function OpportunitiesLoading() {
  return (
    <div className="container-page py-12 md:py-16" aria-busy="true" aria-live="polite">
      <p className="eyebrow">Public catalogue</p>
      <h1 className="mt-3 font-display text-4xl text-cream md:text-5xl">Funding opportunities</h1>
      <p className="mt-4 text-sm text-muted">Loading verified opportunities…</p>
      <div className="mt-10 grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {[0, 1, 2, 3, 4, 5].map((index) => (
          <div
            key={index}
            className="h-64 rounded-sm border border-line bg-ink-900"
            aria-hidden="true"
          />
        ))}
      </div>
    </div>
  );
}
