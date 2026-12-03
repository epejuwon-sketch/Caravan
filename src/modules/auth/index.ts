import "server-only";

import NextAuth, { CredentialsSignin, type NextAuthConfig } from "next-auth";
import Credentials from "next-auth/providers/credentials";

import { createLogger } from "@/lib/logger";
import { getBooleanEnv, getEnv } from "@/modules/config/env";
import { getDatabase } from "@/modules/database/client";

import { endSession, startSession, authenticateWithPassword } from "./service";
import { SESSION_ABSOLUTE_MS } from "./policy";
import { isAuthConfigured, isAuthUsable } from "./readiness";
import { clientIpFromHeaders } from "./request-context";
import { findSessionWithAccount } from "./store";
import { loginSchema } from "./validation";
import "./types";

const log = createLogger({ module: "auth.nextauth" });

/**
 * Surfaced to the sign-in client as `code`, so the login page can explain a
 * blocked account without leaking whether an address exists. The code is only
 * produced after the password has been verified.
 */
class SignInFailure extends CredentialsSignin {
  constructor(
    code: "invalid_credentials" | "email_not_verified" | "account_unavailable",
  ) {
    super();
    this.code = code;
  }
}

function buildConfig(): NextAuthConfig {
  const secret = getEnv("AUTH_SECRET");
  if (!secret)
    throw new Error("AUTH_SECRET is required to build the auth configuration.");

  return {
    secret,
    trustHost: getBooleanEnv("AUTH_TRUST_HOST", false),
    session: { strategy: "jwt", maxAge: Math.floor(SESSION_ABSOLUTE_MS / 1000) },
    pages: { signIn: "/login", error: "/login" },
    providers: [
      Credentials({
        name: "Email and password",
        credentials: {
          email: { label: "Email", type: "email" },
          password: { label: "Password", type: "password" },
        },
        authorize: async (rawCredentials, request) => {
          const parsed = loginSchema.safeParse(rawCredentials);
          if (!parsed.success) throw new SignInFailure("invalid_credentials");

          const outcome = await authenticateWithPassword(getDatabase(), parsed.data, {
            ip: clientIpFromHeaders(request.headers),
            userAgent: request.headers.get("user-agent") ?? undefined,
          });

          if (!outcome.ok) throw new SignInFailure(outcome.code);
          return { id: outcome.userId };
        },
      }),
    ],
    callbacks: {
      async jwt({ token, user }) {
        // Runs once per sign-in: `user` is only present on the credentials
        // callback. The session row is what makes revocation possible.
        if (user?.id && !token.sid) {
          const session = await startSession(getDatabase(), user.id, {
            ip: undefined,
            userAgent: undefined,
          });
          token.uid = user.id;
          token.sid = session.id;
        }
        return token;
      },
      async session({ session, token }) {
        if (typeof token.uid === "string") session.user.id = token.uid;
        if (typeof token.sid === "string") session.sessionId = token.sid;
        return session;
      },
    },
    events: {
      async signOut(message) {
        const sid = (message as { token?: { sid?: string } }).token?.sid;
        if (!sid) return;
        try {
          const row = await findSessionWithAccount(getDatabase(), sid);
          if (row) {
            await endSession(getDatabase(), sid, row.session.userId, "logout");
          }
        } catch (error) {
          log.error("Session revocation on sign-out failed", { error });
        }
      },
    },
  };
}

let instance: ReturnType<typeof NextAuth> | null = null;

/** Returns the Auth.js instance, or null when the build is not configured. */
export function getAuthInstance(): ReturnType<typeof NextAuth> | null {
  if (!isAuthUsable()) return null;
  instance ??= NextAuth(buildConfig());
  return instance;
}

/** Session for the current request. Fails closed outside a request context. */
export async function getServerSession() {
  const auth = getAuthInstance();
  if (!auth) return null;
  try {
    return await auth.auth();
  } catch {
    return null;
  }
}

export { SignInFailure, isAuthConfigured, isAuthUsable };
