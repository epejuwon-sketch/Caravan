import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    /** Server-side session row; used by getActor(), never rendered. */
    sessionId?: string;
    user: {
      id?: string;
    } & DefaultSession["user"];
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    uid?: string;
    sid?: string;
  }
}

export {};
