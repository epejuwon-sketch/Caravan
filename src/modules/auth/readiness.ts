import "server-only";

import { getEnv } from "@/modules/config/env";

/**
 * Configuration checks that must not load the Auth.js runtime, so readiness and
 * route modules stay importable in tests and during static analysis.
 */

export function isAuthConfigured(): boolean {
  const secret = getEnv("AUTH_SECRET");
  return typeof secret === "string" && secret.length >= 32;
}

export function isAuthUsable(): boolean {
  return isAuthConfigured() && Boolean(getEnv("DATABASE_URL"));
}
