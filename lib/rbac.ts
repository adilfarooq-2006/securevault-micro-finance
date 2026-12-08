/**
 * SecureVault — Role-Based Access Control (RBAC) & Route Guards
 *
 * Stakeholder served: All 4 stakeholder groups (least-privilege separation of
 *                     duties + object-level ownership enforcement for customers).
 * Rejected alternatives: Pure DAC (staff must not delegate financial PII) and
 *                        pure MAC (overly rigid for a 4-role seed fintech).
 */

import { redirect } from "next/navigation";
import { NextResponse, type NextRequest } from "next/server";
import type { Role } from "@/generated/prisma/client";
import { appendAuditLog } from "@/lib/audit";
import {
  clearSessionCookie,
  inspectApiSession,
  inspectPageSession,
  type AuthenticatedSession,
  type AuthenticatedUser,
} from "@/lib/session";

export const ROLE_HOME: Record<Role, string> = {
  CUSTOMER: "/customer",
  LOAN_OFFICER: "/officer",
  AUDITOR: "/auditor",
  IT_OPS: "/admin",
};

export const ROLE_LABELS: Record<Role, string> = {
  CUSTOMER: "Customer",
  LOAN_OFFICER: "Loan Officer",
  AUDITOR: "Compliance Auditor",
  IT_OPS: "IT Operations",
};

export type ApiGuardResult =
  | {
      ok: true;
      user: AuthenticatedUser;
      session: AuthenticatedSession;
      ipAddress: string;
      userAgent: string;
    }
  | {
      ok: false;
      response: NextResponse;
    };

/**
 * Enforces session validity, mandatory staff MFA, and allowed RBAC roles on API routes.
 */
export async function requireApiSession(
  request: NextRequest,
  options?: {
    allowedRoles?: Role[];
    requireMfa?: boolean;
  }
): Promise<ApiGuardResult> {
  const requireMfa = options?.requireMfa ?? true;
  const inspection = await inspectApiSession(request);

  if (inspection.status === "TAMPERED") {
    const res = NextResponse.json(
      {
        error: "SESSION_TAMPERED",
        message:
          "Session integrity check failed. Cookie tampering has been logged.",
      },
      { status: 401 }
    );
    clearSessionCookie(res, request);
    return { ok: false, response: res };
  }

  if (inspection.status === "UNAUTHENTICATED" || inspection.status === "EXPIRED") {
    const res = NextResponse.json(
      {
        error: "UNAUTHENTICATED",
        message: "Please sign in to continue.",
      },
      { status: 401 }
    );
    if (inspection.status === "EXPIRED") {
      clearSessionCookie(res, request);
    }
    return { ok: false, response: res };
  }

  const { user, session, ipAddress, userAgent } = inspection;

  if (requireMfa && !session.mfaVerified) {
    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "MFA_REQUIRED",
          message: "Two-step authenticator verification is required.",
          mfaSetupRequired: !user.mfaConfigured,
        },
        { status: 403 }
      ),
    };
  }

  if (options?.allowedRoles && !options.allowedRoles.includes(user.role)) {
    await appendAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "ACCESS_DENIED",
      targetType: "ApiRoute",
      targetId: `${request.method} ${request.nextUrl.pathname}`,
      metadata: {
        requiredRoles: options.allowedRoles,
        ipAddress,
        userAgent,
      },
    });

    return {
      ok: false,
      response: NextResponse.json(
        {
          error: "FORBIDDEN",
          message: "You do not have permission to perform this action.",
        },
        { status: 403 }
      ),
    };
  }

  return { ok: true, user, session, ipAddress, userAgent };
}

/**
 * Enforces session, MFA, and RBAC on App Router Server Components.
 * Must be rendered inside a <Suspense> boundary (Next.js 16 Cache Components).
 */
export async function requirePageSession(
  pathname: string,
  options?: {
    allowedRoles?: Role[];
    requireMfa?: boolean;
  }
): Promise<{
  user: AuthenticatedUser;
  session: AuthenticatedSession;
}> {
  const requireMfa = options?.requireMfa ?? true;
  const inspection = await inspectPageSession(pathname);

  if (inspection.status === "TAMPERED") {
    redirect("/api/auth/tampered");
  }

  if (inspection.status === "UNAUTHENTICATED" || inspection.status === "EXPIRED") {
    redirect("/login");
  }

  const { user, session, ipAddress, userAgent } = inspection;

  if (requireMfa && !session.mfaVerified) {
    redirect("/mfa");
  }

  if (options?.allowedRoles && !options.allowedRoles.includes(user.role)) {
    await appendAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "ACCESS_DENIED",
      targetType: "PageRoute",
      targetId: pathname,
      metadata: {
        requiredRoles: options.allowedRoles,
        ipAddress,
        userAgent,
      },
    });
    redirect("/unauthorized");
  }

  return { user, session };
}
