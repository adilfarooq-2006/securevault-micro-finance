import { Suspense } from "react";
import { redirect } from "next/navigation";
import { ROLE_HOME, ROLE_LABELS, requirePageSession } from "@/lib/rbac";
import { PageLoader } from "@/components/PageLoader";
import { MfaClient } from "./MfaClient";

async function MfaGate() {
  const { user, session } = await requirePageSession("/mfa", {
    requireMfa: false,
  });

  if (session.mfaVerified) {
    redirect(ROLE_HOME[user.role]);
  }

  return (
    <MfaClient
      userName={user.fullName}
      userEmail={user.email}
      roleLabel={ROLE_LABELS[user.role]}
      alreadyConfigured={user.mfaConfigured}
    />
  );
}

export default function MfaPage() {
  return (
    <Suspense fallback={<PageLoader label="Preparing verification..." />}>
      <MfaGate />
    </Suspense>
  );
}
