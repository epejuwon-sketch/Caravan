import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FALLBACK_APP_URL, appBaseUrl } from '@/lib/app-url';

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return path.endsWith('.ts') || path.endsWith('.tsx') ? [path] : [];
  });
}

describe('appBaseUrl', () => {
  it('uses the documented public app URL', () => {
    expect(appBaseUrl({ NEXT_PUBLIC_APP_URL: 'https://caravan.example' })).toBe(
      'https://caravan.example',
    );
  });

  it('strips trailing slashes so joined paths never double up', () => {
    expect(appBaseUrl({ NEXT_PUBLIC_APP_URL: 'https://caravan.example///' })).toBe(
      'https://caravan.example',
    );
  });

  it('falls back to localhost when nothing is configured', () => {
    expect(appBaseUrl({})).toBe(FALLBACK_APP_URL);
    expect(appBaseUrl({ NEXT_PUBLIC_APP_URL: '   ' })).toBe(FALLBACK_APP_URL);
  });

  it('is the only variable that builds absolute links', () => {
    // A second variable name silently falling back to localhost sends real
    // users to a host that does not exist once payments or email go live.
    const offenders = sourceFiles(join(process.cwd(), 'src'))
      .filter((file) => !file.endsWith('lib/app-url.ts'))
      .filter((file) => /process\.env\.APP_URL\b/.test(readFileSync(file, 'utf8')))
      .map((file) => file.replace(`${process.cwd()}/`, ''));
    expect(offenders).toEqual([]);
  });
});
