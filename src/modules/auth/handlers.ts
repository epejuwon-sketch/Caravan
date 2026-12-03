import "server-only";

import { buildAuthConfig, isAuthUsable } from "./config";

export type AuthRequestHandler = (request: Request) => Promise<Response>;

export interface AuthHandlers {
  readonly GET: AuthRequestHandler;
  readonly POST: AuthRequestHandler;
}

let cached: AuthHandlers | null = null;

/**
 * Returns Auth.js handlers only when a usable configuration exists. Until the
 * identity stage registers providers this returns null, and the route responds
 * with an explicit 503 instead of pretending to authenticate.
 */
export async function getAuthHandlers(): Promise<AuthHandlers | null> {
  if (!isAuthUsable()) return null;
  if (cached) return cached;

  const config = buildAuthConfig();
  if (!config) return null;

  // Loaded lazily so an unconfigured build never pulls the auth runtime in.
  const { default: NextAuth } = await import("next-auth");
  const { handlers } = NextAuth(config);
  cached = {
    GET: (request) => handlers.GET(request as never),
    POST: (request) => handlers.POST(request as never),
  };
  return cached;
}
