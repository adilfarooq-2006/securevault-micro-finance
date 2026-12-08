import { NextResponse, type NextRequest } from "next/server";
import { prisma } from "@/lib/prisma";
import { clearSessionCookie, inspectApiSession } from "@/lib/session";
import { appendAuditLog } from "@/lib/audit";

export async function POST(request: NextRequest) {
  const inspection = await inspectApiSession(request);

  if (inspection.status === "AUTHENTICATED") {
    await prisma.session.update({
      where: { id: inspection.session.id },
      data: { revokedAt: new Date() },
    });

    await appendAuditLog({
      actorId: inspection.user.id,
      actorRole: inspection.user.role,
      action: "LOGOUT",
      targetType: "Session",
      targetId: inspection.session.id,
      metadata: { ipAddress: inspection.ipAddress },
    });
  }

  const response = NextResponse.json({ ok: true });
  clearSessionCookie(response, request);
  return response;
}
