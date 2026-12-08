import { NextResponse, type NextRequest } from "next/server";
import { ROLE_HOME, requireApiSession } from "@/lib/rbac";

export async function GET(request: NextRequest) {
  const guard = await requireApiSession(request, { requireMfa: false });
  if (!guard.ok) return guard.response;

  return NextResponse.json({
    user: {
      id: guard.user.id,
      email: guard.user.email,
      fullName: guard.user.fullName,
      role: guard.user.role,
      mfaEnabled: guard.user.mfaEnabled,
      mfaConfigured: guard.user.mfaConfigured,
    },
    session: {
      mfaVerified: guard.session.mfaVerified,
      expiresAt: guard.session.expiresAt.toISOString(),
    },
    homeRoute: ROLE_HOME[guard.user.role],
  });
}
