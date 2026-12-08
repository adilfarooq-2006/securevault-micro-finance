import { NextResponse, type NextRequest } from "next/server";
import { Role } from "@/generated/prisma/client";
import { requireApiSession } from "@/lib/rbac";
import { verifyAuditChain } from "@/lib/audit";

export async function GET(request: NextRequest) {
  const guard = await requireApiSession(request, {
    allowedRoles: [Role.AUDITOR],
  });
  if (!guard.ok) return guard.response;

  const result = await verifyAuditChain();
  return NextResponse.json(result);
}
