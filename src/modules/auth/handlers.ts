import "server-only";

import { isAuthUsable } from "./readiness";

export type AuthRequestHandler = (request: Request) => Promise<Response>;

export interface AuthHandlers {
  readonly GET: AuthRequestHandler;
  readonly POST: AuthRequestHandler;
}

/**
 * Returns Auth.js handlers only when a usable configuration exists. Without
 * AUTH_SECRET the route responds 503 rather than pretending to authenticate.
 *
 * The runtime is imported lazily so this module, and the route that uses it,
 * stay importable without the Next.js server runtime present.
 */
export async function getAuthHandlers(): Promise<AuthHandlers | null> {
  // Check configuration before importing the runtime: an unconfigured build
  // must answer 503 without needing the Next.js server modules at all.
  if (!isAuthUsable()) return null;

  const { getAuthInstance } = await import("./index");
  const instance = getAuthInstance();
  if (!instance) return null;
  return {
    GET: (request) => instance.handlers.GET(request as never),
    POST: (request) => instance.handlers.POST(request as never),
  };
}
