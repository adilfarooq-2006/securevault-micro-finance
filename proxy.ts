/**
 * SecureVault — Next.js 16 Proxy (Security Headers & Unauthenticated Pre-Check)
 *
 * Note: In Next.js 16, `proxy.ts` replaces deprecated `middleware.ts`.
 * Behavior:
 *  - Applies defense-in-depth HTTP security headers on every response.
 *  - Redirects clearly unauthenticated visitors (no session cookie at all)
 *    away from protected portals to /login.
 *  - Intentionally forwards requests that carry a session cookie (even if
 *    modified/tampered) so `lib/session.ts` can verify the HMAC, log a
 *    `TAMPER_ALERT` to PostgreSQL, and clear the invalid cookie.
 */

import { NextResponse, type NextRequest } from "next/server";

const PROTECTED_PAGE_PREFIXES = [
  "/customer",
  "/officer",
  "/auditor",
  "/admin",
  "/mfa",
];

function applySecurityHeaders(response: NextResponse): NextResponse {
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=()"
  );
  response.headers.set("X-DNS-Prefetch-Control", "off");
  return response;
}

export function proxy(request: NextRequest) {
  const { pathname } = request.nextUrl;
  const hasCookie = request.cookies.has("sv_session");

  const isProtectedPage = PROTECTED_PAGE_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`)
  );

  if (isProtectedPage && !hasCookie) {
    const loginUrl = new URL("/login", request.url);
    return applySecurityHeaders(NextResponse.redirect(loginUrl));
  }

  return applySecurityHeaders(NextResponse.next());
}

export const config = {
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
