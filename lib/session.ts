/**
 * SecureVault — Opaque Session Management & HMAC-SHA256 Signed Cookies
 *
 * Stakeholder served: All users (fast shift sessions for staff, short sessions
 *                     for customers, instant revocation, cookie tamper detection).
 * Design choice: Opaque 32-byte CSPRNG tokens stored hashed (SHA-256) in
 *                PostgreSQL and signed with HMAC-SHA256 in an HttpOnly,
 *                SameSite=Strict, Secure cookie ("sv_session").
 * Why not JWT:   Server-side sessions allow instant revocation on logout and
 *                keep all identity/PII out of client-side cookies, while HMAC
 *                verification catches single-character tampering before querying
 *                the database and writes a TAMPER_ALERT audit entry.
 */

import {
  createHash,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from "node:crypto";
import { cookies, headers } from "next/headers";
import type { NextRequest, NextResponse } from "next/server";
import type { Role } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { appendAuditLog } from "@/lib/audit";

export const SESSION_COOKIE_NAME = "sv_session";

const STAFF_TTL_SECONDS = 8 * 60 * 60; // 8-hour staff work shift
const CUSTOMER_TTL_SECONDS = 60 * 60; // 1-hour customer session

export interface AuthenticatedUser {
  id: string;
  email: string;
  fullName: string;
  role: Role;
  mfaEnabled: boolean;
  mfaConfigured: boolean;
}

export interface AuthenticatedSession {
  id: string;
  userId: string;
  mfaVerified: boolean;
  expiresAt: Date;
}

export type SessionInspectionResult =
  | { status: "UNAUTHENTICATED"; ipAddress: string; userAgent: string }
  | { status: "TAMPERED"; ipAddress: string; userAgent: string }
  | { status: "EXPIRED"; ipAddress: string; userAgent: string }
  | {
      status: "AUTHENTICATED";
      user: AuthenticatedUser;
      session: AuthenticatedSession;
      ipAddress: string;
      userAgent: string;
    };

function getHmacSecret(): string {
  const secret = process.env.SESSION_HMAC_SECRET?.trim();
  if (!secret || secret.length < 32) {
    throw new Error(
      "SESSION_HMAC_SECRET must be set (minimum 32 characters; 64 hex chars recommended)."
    );
  }
  return secret;
}

export function hashRawToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function signSessionToken(rawTokenHex: string): string {
  const mac = createHmac("sha256", getHmacSecret())
    .update(rawTokenHex, "utf8")
    .digest("hex");
  return `${rawTokenHex}.${mac}`;
}

export function verifySignedCookieValue(
  cookieValue: string
): { valid: true; rawToken: string } | { valid: false } {
  const parts = cookieValue.split(".");
  if (parts.length !== 2) {
    return { valid: false };
  }

  const [rawToken, providedMac] = parts;
  if (
    !/^[0-9a-f]{64}$/i.test(rawToken) ||
    !/^[0-9a-f]{64}$/i.test(providedMac)
  ) {
    return { valid: false };
  }

  const expectedMac = createHmac("sha256", getHmacSecret())
    .update(rawToken, "utf8")
    .digest("hex");

  const providedBuf = Buffer.from(providedMac, "hex");
  const expectedBuf = Buffer.from(expectedMac, "hex");

  if (
    providedBuf.length !== expectedBuf.length ||
    !timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return { valid: false };
  }

  return { valid: true, rawToken };
}

export function isStaffRole(role: Role): boolean {
  return role === "LOAN_OFFICER" || role === "AUDITOR" || role === "IT_OPS";
}

export function extractClientMetadata(hdrs: Headers): {
  ipAddress: string;
  userAgent: string;
} {
  const forwarded = hdrs.get("x-forwarded-for");
  const ipAddress =
    forwarded?.split(",")[0]?.trim() ||
    hdrs.get("x-real-ip")?.trim() ||
    "127.0.0.1";
  const userAgent = (hdrs.get("user-agent") || "Unknown").slice(0, 250);
  return { ipAddress, userAgent };
}

export function shouldUseSecureCookie(request?: NextRequest): boolean {
  const setting = (process.env.COOKIE_SECURE ?? "auto").toLowerCase().trim();
  if (setting === "true") return true;
  if (setting === "false") return false;

  if (request) {
    const proto = request.headers.get("x-forwarded-proto");
    if (proto?.toLowerCase() === "https") return true;
    if (request.nextUrl.protocol === "https:") return true;
  }
  return false;
}

export function attachSessionCookie(
  response: NextResponse,
  signedCookieValue: string,
  maxAgeSeconds: number,
  request?: NextRequest
) {
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: signedCookieValue,
    httpOnly: true,
    sameSite: "strict",
    secure: shouldUseSecureCookie(request),
    path: "/",
    maxAge: maxAgeSeconds,
  });
}

export function clearSessionCookie(
  response: NextResponse,
  request?: NextRequest
) {
  response.cookies.set({
    name: SESSION_COOKIE_NAME,
    value: "",
    httpOnly: true,
    sameSite: "strict",
    secure: shouldUseSecureCookie(request),
    path: "/",
    maxAge: 0,
  });
}

export async function createUserSession(
  user: { id: string; role: Role; mfaEnabled: boolean },
  client: { ipAddress: string; userAgent: string }
): Promise<{
  sessionId: string;
  signedCookieValue: string;
  expiresAt: Date;
  maxAgeSeconds: number;
  mfaVerified: boolean;
}> {
  const rawToken = randomBytes(32).toString("hex");
  const tokenHash = hashRawToken(rawToken);
  const maxAgeSeconds = isStaffRole(user.role)
    ? STAFF_TTL_SECONDS
    : CUSTOMER_TTL_SECONDS;
  const expiresAt = new Date(Date.now() + maxAgeSeconds * 1000);
  const mfaVerified = isStaffRole(user.role) ? false : !user.mfaEnabled;

  const session = await prisma.session.create({
    data: {
      userId: user.id,
      tokenHash,
      ipAddress: client.ipAddress,
      userAgent: client.userAgent,
      mfaVerified,
      expiresAt,
    },
  });

  return {
    sessionId: session.id,
    signedCookieValue: signSessionToken(rawToken),
    expiresAt,
    maxAgeSeconds,
    mfaVerified,
  };
}

async function resolveCookieAndSession(params: {
  rawCookie: string | undefined;
  ipAddress: string;
  userAgent: string;
  path: string;
}): Promise<SessionInspectionResult> {
  const { rawCookie, ipAddress, userAgent, path } = params;

  if (!rawCookie) {
    return { status: "UNAUTHENTICATED", ipAddress, userAgent };
  }

  const verified = verifySignedCookieValue(rawCookie);
  if (!verified.valid) {
    await appendAuditLog({
      actorId: null,
      actorRole: "ANONYMOUS",
      action: "TAMPER_ALERT",
      targetType: "SessionCookie",
      targetId: SESSION_COOKIE_NAME,
      metadata: {
        reason: "INVALID_SESSION_COOKIE_HMAC",
        path,
        ipAddress,
        userAgent,
      },
    });
    return { status: "TAMPERED", ipAddress, userAgent };
  }

  const tokenHash = hashRawToken(verified.rawToken);
  const record = await prisma.session.findUnique({
    where: { tokenHash },
    include: {
      user: {
        select: {
          id: true,
          email: true,
          fullName: true,
          role: true,
          mfaEnabled: true,
          mfaSecretEnc: true,
        },
      },
    },
  });

  if (!record || record.revokedAt !== null || record.expiresAt <= new Date()) {
    return { status: "EXPIRED", ipAddress, userAgent };
  }

  return {
    status: "AUTHENTICATED",
    user: {
      id: record.user.id,
      email: record.user.email,
      fullName: record.user.fullName,
      role: record.user.role,
      mfaEnabled: record.user.mfaEnabled,
      mfaConfigured: Boolean(record.user.mfaSecretEnc),
    },
    session: {
      id: record.id,
      userId: record.userId,
      mfaVerified: record.mfaVerified,
      expiresAt: record.expiresAt,
    },
    ipAddress,
    userAgent,
  };
}

export async function inspectApiSession(
  request: NextRequest
): Promise<SessionInspectionResult> {
  const rawCookie = request.cookies.get(SESSION_COOKIE_NAME)?.value;
  const { ipAddress, userAgent } = extractClientMetadata(request.headers);
  return resolveCookieAndSession({
    rawCookie,
    ipAddress,
    userAgent,
    path: request.nextUrl.pathname,
  });
}

export async function inspectPageSession(
  pathname: string
): Promise<SessionInspectionResult> {
  const cookieStore = await cookies();
  const hdrs = await headers();
  const rawCookie = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const { ipAddress, userAgent } = extractClientMetadata(hdrs);
  return resolveCookieAndSession({
    rawCookie,
    ipAddress,
    userAgent,
    path: pathname,
  });
}
