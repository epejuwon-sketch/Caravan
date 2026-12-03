import { NextResponse, type NextRequest } from "next/server";

import { buildContentSecurityPolicy, buildSecurityHeaders } from "@/lib/csp";
import { resolveRequestId } from "@/lib/request-id";

/**
 * Generates a per-request nonce and applies security headers.
 *
 * The CSP is set on the request as well as the response because Next.js reads
 * the nonce from the request header when rendering its script tags.
 */
export default function proxy(request: NextRequest): NextResponse {
  const isDev = process.env.NODE_ENV !== "production";
  const nonce = crypto.randomUUID().replaceAll("-", "");
  const csp = buildContentSecurityPolicy({ nonce, isDev });

  const requestId = resolveRequestId(request);
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("content-security-policy", csp);
  requestHeaders.set("x-request-id", requestId);

  const response = NextResponse.next({ request: { headers: requestHeaders } });

  response.headers.set("content-security-policy", csp);
  for (const [name, value] of Object.entries(buildSecurityHeaders({ isDev }))) {
    response.headers.set(name, value);
  }
  response.headers.set("x-request-id", requestId);

  return response;
}

export const config = {
  matcher: [
    // Everything except static assets and image optimisation, which do not
    // execute application code.
    "/((?!_next/static|_next/image|favicon.ico|robots.txt|sitemap.xml).*)",
  ],
};
