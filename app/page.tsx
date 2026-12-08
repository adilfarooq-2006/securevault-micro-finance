import { Suspense } from "react";
import { redirect } from "next/navigation";
import { inspectPageSession } from "@/lib/session";
import { ROLE_HOME } from "@/lib/rbac";
import { PageLoader } from "@/components/PageLoader";

async function HomeRedirect(): Promise<null> {
  const inspection = await inspectPageSession("/");

  if (inspection.status === "TAMPERED") {
    redirect("/api/auth/tampered");
  }

  if (inspection.status !== "AUTHENTICATED") {
    redirect("/login");
  }

  if (!inspection.session.mfaVerified) {
    redirect("/mfa");
  }

  redirect(ROLE_HOME[inspection.user.role]);
}

export default function HomePage() {
  return (
    <Suspense fallback={<PageLoader />}>
      <HomeRedirect />
    </Suspense>
  );
}
