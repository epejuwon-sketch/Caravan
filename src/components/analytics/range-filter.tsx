import type { AnalyticsRange, RangePreset } from '@/modules/analytics/range';

const PRESETS: { value: RangePreset; label: string }[] = [
  { value: '7d', label: 'Last 7 days' },
  { value: '30d', label: 'Last 30 days' },
  { value: '90d', label: 'Last 90 days' },
  { value: '12m', label: 'Last 12 months' },
  { value: 'all', label: 'All time' },
];

const TIMEZONES = [
  'Africa/Lagos',
  'Africa/Accra',
  'Africa/Nairobi',
  'Africa/Johannesburg',
  'Europe/London',
  'America/New_York',
  'UTC',
];

const CONTROL =
  'w-full rounded-sm border border-line bg-ink-900 px-3 py-2 text-sm text-cream focus:border-gold-500 focus:outline-none';

/**
 * A plain GET form: no client JavaScript, the range lives in the URL, and the
 * same URL is what an export link carries.
 */
export function RangeFilter({
  action,
  range,
  hidden = {},
}: {
  action: string;
  range: AnalyticsRange;
  hidden?: Record<string, string>;
}) {
  const zones = TIMEZONES.includes(range.timezone) ? TIMEZONES : [range.timezone, ...TIMEZONES];

  return (
    <form
      method="get"
      action={action}
      className="grid gap-3 rounded-sm border border-line bg-ink-900/60 p-4 sm:grid-cols-2 lg:grid-cols-5"
    >
      {Object.entries(hidden).map(([name, value]) => (
        <input key={name} type="hidden" name={name} value={value} />
      ))}

      <div className="space-y-1">
        <label htmlFor="range-preset" className="block text-xs font-medium text-muted">
          Period
        </label>
        <select
          id="range-preset"
          name="preset"
          defaultValue={range.preset === 'custom' ? '30d' : range.preset}
          className={CONTROL}
        >
          {PRESETS.map((preset) => (
            <option key={preset.value} value={preset.value}>
              {preset.label}
            </option>
          ))}
        </select>
      </div>

      <div className="space-y-1">
        <label htmlFor="range-from" className="block text-xs font-medium text-muted">
          From (optional)
        </label>
        <input
          id="range-from"
          name="from"
          type="date"
          defaultValue={range.preset === 'custom' ? (range.fromDate ?? '') : ''}
          className={CONTROL}
        />
      </div>

      <div className="space-y-1">
        <label htmlFor="range-to" className="block text-xs font-medium text-muted">
          To (optional)
        </label>
        <input
          id="range-to"
          name="to"
          type="date"
          defaultValue={range.preset === 'custom' ? range.toDate : ''}
          className={CONTROL}
        />
      </div>

      <div className="space-y-1">
        <label htmlFor="range-timezone" className="block text-xs font-medium text-muted">
          Timezone
        </label>
        <select
          id="range-timezone"
          name="timezone"
          defaultValue={range.timezone}
          className={CONTROL}
        >
          {zones.map((zone) => (
            <option key={zone} value={zone}>
              {zone}
            </option>
          ))}
        </select>
      </div>

      <div className="flex items-end">
        <button
          type="submit"
          className="w-full rounded-sm bg-gold-500 px-4 py-2 text-sm font-semibold text-ink-950 hover:bg-gold-400"
        >
          Apply
        </button>
      </div>

      <p className="text-xs text-muted sm:col-span-2 lg:col-span-5">
        Dates are calendar dates in the selected timezone. Fill both to use a custom range.
      </p>
    </form>
  );
}
