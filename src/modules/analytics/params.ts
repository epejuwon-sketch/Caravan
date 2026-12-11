import { parseAnalyticsRange, type RangeResult } from './range';

export type SearchParams = Record<string, string | string[] | undefined>;

export function firstParam(params: SearchParams, key: string): string | null {
  const value = params[key];
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

export function rangeFromSearchParams(params: SearchParams): RangeResult {
  return parseAnalyticsRange({
    preset: firstParam(params, 'preset'),
    from: firstParam(params, 'from'),
    to: firstParam(params, 'to'),
    timezone: firstParam(params, 'timezone'),
  });
}
