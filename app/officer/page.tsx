import { Suspense } from "react";
import { Role } from "@/generated/prisma/client";
import { ROLE_LABELS, requirePageSession } from "@/lib/rbac";
import { PortalShell } from "@/components/PortalShell";
import { PageLoader } from "@/components/PageLoader";
import { OfficerPortal } from "./OfficerPortal";

async function OfficerContent() {
  const { user } = await requirePageSession("/officer", {
    allowedRoles: [Role.LOAN_OFFICER],
  });

  return (
    <PortalShell
      userName={user.fullName}
      userEmail={user.email}
      roleLabel={ROLE_LABELS[user.role]}
    >
      <OfficerPortal />
    </PortalShell>
  );
}

export default function OfficerPage() {
  return (
    <Suspense fallback={<PageLoader label="Loading loan queue..." />}>
      <OfficerContent />
    </Suspense>
  );
}
