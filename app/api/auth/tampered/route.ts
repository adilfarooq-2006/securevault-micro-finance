import { NextResponse, type NextRequest } from "next/server";
import { clearSessionCookie } from "@/lib/session";

/**
 * Clears a tampered session cookie on browser navigation and sends the user
 * to /login with a clear security alert banner.
 */
export async function GET(request: NextRequest) {
  const loginUrl = new URL("/login?alert=tampered", request.url);
  const response = NextResponse.redirect(loginUrl);
  clearSessionCookie(response, request);
  return response;
}
