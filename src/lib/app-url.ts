/**
 * Absolute base URL for links CARAVAN builds itself (verification and reset
 * links, invitation links, payment return URLs).
 *
 * One variable decides it. A second, differently named variable silently
 * falling back to localhost would send real users to a host that does not
 * exist, which is the kind of defect that only shows up after launch.
 */
export type AppUrlEnvironment = Record<string, string | undefined>;

export const FALLBACK_APP_URL = 'http://localhost:3000';

export function appBaseUrl(env: AppUrlEnvironment = process.env): string {
  const configured = env.NEXT_PUBLIC_APP_URL?.trim();
  return (configured || FALLBACK_APP_URL).replace(/\/+$/, '');
}
