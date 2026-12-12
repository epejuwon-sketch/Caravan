import { metricDefinitionsFor, type MetricSurface } from '@/modules/analytics/definitions';

const PRIVACY_LABELS: Record<string, string> = {
  public: 'Public records',
  aggregate: 'Aggregate (small cohorts suppressed)',
  authorised: 'Authorised scope',
};

/** The provenance panel that sits under every report. */
export function MetricDefinitions({ surface }: { surface: MetricSurface }) {
  const definitions = metricDefinitionsFor(surface);
  if (definitions.length === 0) return null;

  return (
    <details className="rounded-sm border border-line bg-ink-900/40 p-4 text-sm">
      <summary className="cursor-pointer text-muted-strong">
        How these figures are calculated ({definitions.length})
      </summary>
      <ul className="mt-4 space-y-4">
        {definitions.map((definition) => (
          <li key={definition.key} className="border-t border-line pt-3 first:border-0 first:pt-0">
            <p className="text-cream">{definition.label}</p>
            <p className="mt-1 text-xs leading-relaxed text-muted">{definition.description}</p>
            <p className="mt-1 text-xs text-muted">
              <span className="text-muted-strong">Source:</span>{' '}
              <code className="text-gold-300/90">{definition.source}</code>
              {' · '}
              {PRIVACY_LABELS[definition.privacy]}
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}
