import "server-only";

import type { NextAuthConfig } from "next-auth";

import { getEnv } from "@/modules/config/env";

/**
 * Auth.js integration boundary.
 *
 * The approved architecture is Auth.js, but the account, organisation,
 * invitation and role model belongs to a later stage. This module therefore
 * prepares the configuration surface only. It never fabricates a provider and
 * never accepts a login, because an insecure placeholder would be worse than
 * an honest "not configured" response.
 */

export function isAuthConfigured(): boolean {
  const secret = getEnv("AUTH_SECRET");
  return typeof secret === "string" && secret.length >= 32;
}

export function getConfiguredProviders(): NextAuthConfig["providers"] {
  // Providers are registered in the identity stage. Intentionally empty here.
  return [];
}

export function isAuthUsable(): boolean {
  return isAuthConfigured() && getConfiguredProviders().length > 0;
}

export function buildAuthConfig(): NextAuthConfig | null {
  if (!isAuthConfigured()) return null;

  const secret = getEnv("AUTH_SECRET");
  if (!secret) return null;

  return {
    secret,
    trustHost: getEnv("AUTH_TRUST_HOST") === "true",
    providers: getConfiguredProviders(),
    session: { strategy: "jwt" },
    pages: {},
  };
}
