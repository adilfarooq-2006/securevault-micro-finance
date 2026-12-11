/**
 * SecureVault — Automated End-to-End Security & Adverse-Condition Test Suite
 *
 * Exercises the live containerized application at http://127.0.0.1:3000 across:
 *   1. Security headers (proxy.ts) + HttpOnly; Secure; SameSite=Strict cookie flags
 *   2. Customer PII decryption, re-encryption with fresh IVs, and loan application
 *   3. Demo Case #1: 1-char session cookie modification -> 401 + TAMPER_ALERT
 *   4. Demo Case #2: Role escalation & cross-customer IDOR -> 403 + ACCESS_DENIED
 *   5. Staff MFA enforcement (403 MFA_REQUIRED), live TOTP enrollment + 409 lock
 *   6. Loan Officer Ed25519 loan signing & verification
 *   7. Demo Case #3: Raw SQL loan tampering inside Postgres 17 -> TAMPERING_DETECTED
 *   8. Auditor masked PII, justified audited unmask, and full SHA-256 chain verification
 *   9. Demo Case #4: 5-attempt lockout -> IT Ops zero-PII security events -> Unlock
 *
 * Run via: npm run test:security
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { generateTotpToken } from "../lib/mfa";

const BASE_URL = process.env.TEST_BASE_URL ?? "http://127.0.0.1:3000";

function extractSessionCookie(res: Response): string {
  const setCookie = res.headers.get("set-cookie") ?? "";
  const match = setCookie.match(/sv_session=([^;]+)/);
  assert.ok(match, `Expected sv_session cookie in Set-Cookie header: ${setCookie}`);
  return match[1];
}

function psqlQuery(sql: string): string {
  return execFileSync(
    "docker",
    [
      "compose",
      "exec",
      "-T",
      "db",
      "sh",
      "-c",
      'psql -v ON_ERROR_STOP=1 -U "$POSTGRES_USER" -d "$POSTGRES_DB" -t -A',
    ],
    { input: `${sql};\n`, encoding: "utf8" }
  ).trim();
}

async function login(
  email: string,
  password: string,
  extraHeaders?: Record<string, string>
) {
  const res = await fetch(`${BASE_URL}/api/auth/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...extraHeaders },
    body: JSON.stringify({ email, password }),
  });
  const data = await res.json();
  return { res, data };
}

async function enrollAndVerifyStaffMfa(cookie: string) {
  // Confirm MFA-gated endpoint is rejected before TOTP verification
  const preMfa = await fetch(`${BASE_URL}/api/loans`, {
    headers: { Cookie: `sv_session=${cookie}` },
  });
  // IT_OPS or others should get 403 MFA_REQUIRED before role check
  const preData = await preMfa.json();
  assert.equal(preMfa.status, 403);
  assert.equal(preData.error, "MFA_REQUIRED");

  // Setup TOTP
  const setupRes = await fetch(`${BASE_URL}/api/auth/mfa/setup`, {
    method: "POST",
    headers: { Cookie: `sv_session=${cookie}` },
  });
  assert.equal(setupRes.status, 200, "MFA setup should succeed on first login");
  const setupData = await setupRes.json();
  assert.ok(setupData.qrCodeDataUrl.startsWith("data:image/png;base64,"));
  assert.ok(setupData.manualKey.length >= 16);

  // Verify 6-digit TOTP token
  const code = generateTotpToken(setupData.manualKey);
  const verifyRes = await fetch(`${BASE_URL}/api/auth/mfa/verify`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: `sv_session=${cookie}`,
    },
    body: JSON.stringify({ code }),
  });
  assert.equal(verifyRes.status, 200, "MFA verify should succeed");

  // Confirm re-running setup after confirmation is blocked (409 Conflict)
  const reSetupRes = await fetch(`${BASE_URL}/api/auth/mfa/setup`, {
    method: "POST",
    headers: { Cookie: `sv_session=${cookie}` },
  });
  assert.equal(
    reSetupRes.status,
    409,
    "Re-enrolling MFA on an already-enrolled account must be blocked"
  );
}

async function main() {
  console.log(`\n=== SecureVault End-to-End Security Suite (${BASE_URL}) ===\n`);

  // 1. Verify security headers + HTTPS cookie attributes (simulating Nginx X-Forwarded-Proto: https)
  const custLogin = await login(
    "customer@securevault.local",
    "SecureCustomer!2026",
    { "X-Forwarded-Proto": "https" }
  );
  assert.equal(custLogin.res.status, 200);
  const setCookieHeader = custLogin.res.headers.get("set-cookie") ?? "";
  assert.ok(/HttpOnly/i.test(setCookieHeader), "Cookie must be HttpOnly");
  assert.ok(/SameSite=Strict/i.test(setCookieHeader), "Cookie must be SameSite=Strict");
  assert.ok(/Secure/i.test(setCookieHeader), "Cookie must set Secure behind HTTPS proxy");
  assert.equal(custLogin.res.headers.get("x-frame-options"), "DENY");
  assert.equal(custLogin.res.headers.get("x-content-type-options"), "nosniff");
  const customerCookie = extractSessionCookie(custLogin.res);
  const customerId = custLogin.data.user.id as string;
  console.log("[1/9] Security Headers & HttpOnly; Secure; SameSite=Strict Cookie: PASS");

  // 2. Verify Customer PII decryption, fresh-IV re-encryption, and new loan creation
  const beforeCipher = psqlQuery(
    `SELECT "monthlyIncomeCiphertext" FROM "CustomerProfile" WHERE "userId" = '${customerId}'`
  );
  assert.ok(beforeCipher.startsWith("v1:"), "Stored income must be AES-256-GCM v1 ciphertext");

  const profRes = await fetch(`${BASE_URL}/api/customers/${customerId}`, {
    headers: { Cookie: `sv_session=${customerCookie}` },
  });
  assert.equal(profRes.status, 200);
  const profData = await profRes.json();
  assert.equal(profData.customer.cnic, "35202-4819201-4");

  const patchRes = await fetch(`${BASE_URL}/api/customers/${customerId}`, {
    method: "PATCH",
    headers: {
      "Content-Type": "application/json",
      Cookie: `sv_session=${customerCookie}`,
    },
    body: JSON.stringify({ monthlyIncome: 92000 }),
  });
  assert.equal(patchRes.status, 200);
  const afterCipher = psqlQuery(
    `SELECT "monthlyIncomeCiphertext" FROM "CustomerProfile" WHERE "userId" = '${customerId}'`
  );
  assert.notEqual(afterCipher, beforeCipher, "Updating PII must re-encrypt with a fresh IV");

  const createLoanRes = await fetch(`${BASE_URL}/api/loans`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Cookie: `sv_session=${customerCookie}`,
    },
    body: JSON.stringify({
      requestedAmount: 40000,
      termMonths: 12,
      purpose: "Automated security verification loan",
    }),
  });
  assert.equal(createLoanRes.status, 201);
  const createdLoan = (await createLoanRes.json()).loan;
  console.log("[2/9] Customer AES-256-GCM Decryption, Fresh-IV Re-Encryption & Loan Apply: PASS");

  // 3. Demo Case #1: Modified Session Cookie -> 401 + TAMPER_ALERT
  const flipped = customerCookie.at(-1) === "a" ? "b" : "a";
  const tamperedCookie = customerCookie.slice(0, -1) + flipped;
  const tamperRes = await fetch(`${BASE_URL}/api/loans`, {
    headers: { Cookie: `sv_session=${tamperedCookie}` },
  });
  assert.equal(tamperRes.status, 401);
  const tamperBody = await tamperRes.json();
  assert.equal(tamperBody.error, "SESSION_TAMPERED");
  console.log("[3/9] Demo Case #1 — Modified Session Cookie Rejected (401 + TAMPER_ALERT): PASS");

  // 4. Demo Case #2: Role Escalation & Cross-Customer IDOR -> 403 + ACCESS_DENIED
  const customer2Id = psqlQuery(
    `SELECT id FROM "User" WHERE email = 'customer2@securevault.local'`
  );
  const idorRes = await fetch(`${BASE_URL}/api/customers/${customer2Id}`, {
    headers: { Cookie: `sv_session=${customerCookie}` },
  });
  assert.equal(idorRes.status, 403, "Cross-customer IDOR read must be blocked with 403");

  const custListRes = await fetch(`${BASE_URL}/api/customers`, {
    headers: { Cookie: `sv_session=${customerCookie}` },
  });
  assert.equal(custListRes.status, 403, "Customer listing all customers must be blocked with 403");

  const escalateRes = await fetch(
    `${BASE_URL}/api/loans/${createdLoan.id}/decision`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `sv_session=${customerCookie}`,
      },
      body: JSON.stringify({ status: "APPROVED", decisionNotes: "Self-approval attempt" }),
    }
  );
  assert.equal(escalateRes.status, 403, "Customer approving a loan must be blocked with 403");
  console.log("[4/9] Demo Case #2 — RBAC Role Escalation & IDOR Blocked (403 + ACCESS_DENIED): PASS");

  // 5. Staff TOTP MFA Enforcement & Enrollment Lock (Loan Officer)
  const officerLogin = await login(
    "officer@securevault.local",
    "SecureOfficer!2026"
  );
  assert.equal(officerLogin.res.status, 200);
  assert.equal(officerLogin.data.requiresMfa, true);
  assert.equal(officerLogin.data.mfaSetupRequired, true);
  const officerCookie = extractSessionCookie(officerLogin.res);
  await enrollAndVerifyStaffMfa(officerCookie);
  console.log("[5/9] Staff TOTP MFA Gate, QR Enrollment & 409 Lockout Guard: PASS");

  // 6. Loan Officer Decrypted PII Access + Ed25519 Signed Loan Approval
  const offCustRes = await fetch(`${BASE_URL}/api/customers`, {
    headers: { Cookie: `sv_session=${officerCookie}` },
  });
  assert.equal(offCustRes.status, 200);
  const offCustData = await offCustRes.json();
  assert.ok(
    offCustData.customers.some((c: { cnic: string }) => c.cnic === "35202-4819201-4"),
    "Loan officer must receive decrypted CNIC"
  );

  const blankNoteRes = await fetch(
    `${BASE_URL}/api/loans/${createdLoan.id}/decision`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `sv_session=${officerCookie}`,
      },
      body: JSON.stringify({
        status: "APPROVED",
        decisionNotes: "   ",
      }),
    }
  );
  assert.equal(
    blankNoteRes.status,
    400,
    "Loan decision without compulsory decision note must be rejected with 400"
  );
  const blankNoteBody = await blankNoteRes.json();
  assert.equal(blankNoteBody.error, "VALIDATION_ERROR");
  assert.ok(
    blankNoteBody.fieldErrors?.decisionNotes,
    "Blank decision note error must include fieldErrors.decisionNotes"
  );

  const approveRes = await fetch(
    `${BASE_URL}/api/loans/${createdLoan.id}/decision`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `sv_session=${officerCookie}`,
      },
      body: JSON.stringify({
        status: "APPROVED",
        decisionNotes: "Verified by officer during automated test",
      }),
    }
  );
  assert.equal(approveRes.status, 200);

  const verifyOkRes = await fetch(
    `${BASE_URL}/api/loans/${createdLoan.id}/verify`,
    { headers: { Cookie: `sv_session=${officerCookie}` } }
  );
  assert.equal(verifyOkRes.status, 200);
  assert.equal((await verifyOkRes.json()).valid, true);
  console.log("[6/9] Loan Officer PII Access & Ed25519 Loan Approval Signature: PASS");

  // 7. Demo Case #3: Raw SQL Loan Tampering inside PostgreSQL 17 -> TAMPERING_DETECTED
  const auditorLogin = await login(
    "auditor@securevault.local",
    "SecureAuditor!2026"
  );
  assert.equal(auditorLogin.res.status, 200);
  const auditorCookie = extractSessionCookie(auditorLogin.res);
  await enrollAndVerifyStaffMfa(auditorCookie);

  const seededApprovedId = psqlQuery(
    `SELECT id FROM "LoanApplication" WHERE status = 'APPROVED' AND "requestedAmount" = 50000 LIMIT 1`
  );
  assert.ok(seededApprovedId, "Seeded 50,000 APPROVED loan must exist");

  // Tamper directly in PostgreSQL: 50000 -> 500000
  psqlQuery(
    `UPDATE "LoanApplication" SET "requestedAmount" = 500000 WHERE id = '${seededApprovedId}'`
  );

  const tamperedVerifyRes = await fetch(
    `${BASE_URL}/api/loans/${seededApprovedId}/verify`,
    { headers: { Cookie: `sv_session=${auditorCookie}` } }
  );
  assert.equal(tamperedVerifyRes.status, 200);
  const tamperedVerifyBody = await tamperedVerifyRes.json();
  assert.equal(tamperedVerifyBody.valid, false);
  assert.equal(tamperedVerifyBody.reason, "TAMPERING_DETECTED");
  assert.ok(
    Array.isArray(tamperedVerifyBody.changedFields) &&
      tamperedVerifyBody.changedFields.some(
        (d: { field: string; previous: unknown; current: unknown }) =>
          d.field === "requestedAmount" &&
          d.previous === 50000 &&
          d.current === 500000
      ),
    "Tamper verification must report previous (50000) vs current (500000) field diff"
  );

  // Enforce Separation of Duties: Auditor & Loan Officer must be blocked (403) from restoring
  const audRestoreRes = await fetch(
    `${BASE_URL}/api/admin/loans/${seededApprovedId}/restore`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `sv_session=${auditorCookie}`,
      },
      body: JSON.stringify({
        reason: "Auditor should not be able to modify loan rows",
      }),
    }
  );
  assert.equal(audRestoreRes.status, 403, "Auditor must remain strictly read-only");

  const offRestoreRes = await fetch(
    `${BASE_URL}/api/admin/loans/${seededApprovedId}/restore`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `sv_session=${officerCookie}`,
      },
      body: JSON.stringify({
        reason: "Loan officer should not be able to overwrite signed loans",
      }),
    }
  );
  assert.equal(offRestoreRes.status, 403, "Loan officer must be blocked from restoring");

  // IT Ops login + MFA, detect tampered loan (zero PII), and restore verified snapshot
  const itopsLogin = await login("itops@securevault.local", "SecureItOps!2026");
  assert.equal(itopsLogin.res.status, 200);
  const itopsCookie = extractSessionCookie(itopsLogin.res);
  await enrollAndVerifyStaffMfa(itopsCookie);

  const preRestoreEventsRes = await fetch(`${BASE_URL}/api/admin/security-events`, {
    headers: { Cookie: `sv_session=${itopsCookie}` },
  });
  assert.equal(preRestoreEventsRes.status, 200);
  const preRestoreText = await preRestoreEventsRes.text();
  assert.ok(
    !preRestoreText.includes("35202-4819201-4"),
    "IT Ops tamper incident feed must never expose customer CNIC"
  );
  const preRestoreData = JSON.parse(preRestoreText) as {
    tamperedLoans: Array<{
      loanId: string;
      canRestore: boolean;
      changedFields: Array<{ field: string; previous: unknown; current: unknown }>;
    }>;
  };
  const incident = preRestoreData.tamperedLoans.find(
    (item) => item.loanId === seededApprovedId
  );
  assert.ok(incident, "IT Ops must see the tampered loan in tamperedLoans");
  assert.equal(incident.canRestore, true);

  // Short reason must fail Zod validation (400)
  const shortRestoreRes = await fetch(
    `${BASE_URL}/api/admin/loans/${seededApprovedId}/restore`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `sv_session=${itopsCookie}`,
      },
      body: JSON.stringify({ reason: "short" }),
    }
  );
  assert.equal(shortRestoreRes.status, 400);
  const shortRestoreBody = await shortRestoreRes.json();
  assert.equal(shortRestoreBody.error, "VALIDATION_ERROR");
  assert.ok(shortRestoreBody.fieldErrors?.reason);

  // Valid IT Ops restore from verified AuditLog snapshot
  const restoreRes = await fetch(
    `${BASE_URL}/api/admin/loans/${seededApprovedId}/restore`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `sv_session=${itopsCookie}`,
      },
      body: JSON.stringify({
        reason:
          "Reverted unauthorized SQL amount alteration using verified Ed25519 snapshot.",
      }),
    }
  );
  assert.equal(restoreRes.status, 200);
  const restoreBody = await restoreRes.json();
  assert.equal(restoreBody.restored, true);

  // Restoring an already-intact loan must return 409 ALREADY_INTACT
  const repeatRestoreRes = await fetch(
    `${BASE_URL}/api/admin/loans/${seededApprovedId}/restore`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `sv_session=${itopsCookie}`,
      },
      body: JSON.stringify({
        reason: "Repeat restore attempt on an intact loan record.",
      }),
    }
  );
  assert.equal(repeatRestoreRes.status, 409);
  assert.equal((await repeatRestoreRes.json()).error, "ALREADY_INTACT");

  const restoredVerifyRes = await fetch(
    `${BASE_URL}/api/loans/${seededApprovedId}/verify`,
    { headers: { Cookie: `sv_session=${auditorCookie}` } }
  );
  assert.equal((await restoredVerifyRes.json()).valid, true);
  console.log("[7/9] Demo Case #3 — SQL Loan Tampering (50,000 -> 500,000) Flagged & IT Ops Restored: PASS");

  // 8. Auditor Masked PII, Justified Unmask & Full Audit Hash Chain Verification
  const audCustRes = await fetch(`${BASE_URL}/api/customers`, {
    headers: { Cookie: `sv_session=${auditorCookie}` },
  });
  assert.equal(audCustRes.status, 200);
  const audCustomers = (await audCustRes.json()).customers;
  assert.ok(
    audCustomers.every((c: { masked: boolean; cnic: string }) => c.masked && c.cnic.startsWith("****-")),
    "Auditor default customer view must mask CNICs"
  );

  const targetProfileId = audCustomers[0].id as string;
  const unmaskRes = await fetch(
    `${BASE_URL}/api/customers/${targetProfileId}/unmask`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Cookie: `sv_session=${auditorCookie}`,
      },
      body: JSON.stringify({
        reason: "Compliance spot-check during automated end-to-end verification",
      }),
    }
  );
  assert.equal(unmaskRes.status, 200);
  assert.equal((await unmaskRes.json()).customer.masked, false);

  const chainRes = await fetch(`${BASE_URL}/api/audit-logs/verify-chain`, {
    headers: { Cookie: `sv_session=${auditorCookie}` },
  });
  assert.equal(chainRes.status, 200);
  const chainData = await chainRes.json();
  assert.equal(chainData.valid, true, `Audit chain must be valid: ${JSON.stringify(chainData)}`);
  assert.ok(chainData.totalChecked >= 10, "Audit log should record all actions");
  console.log(
    `[8/9] Auditor Masked PII, Justified Unmask & Hash Chain (${chainData.totalChecked} signed rows): PASS`
  );

  // 9. Demo Case #4: 5-Attempt Lockout -> IT Ops Security Events (Zero PII) -> Unlock
  for (let i = 1; i <= 5; i++) {
    const attempt = await login("customer2@securevault.local", "WrongPass!999");
    if (i < 5) {
      assert.equal(attempt.res.status, 401);
    } else {
      assert.equal(attempt.res.status, 423, "5th failed attempt must lock account (423)");
    }
  }

  // Confirm even correct password is blocked while locked
  const lockedAttempt = await login(
    "customer2@securevault.local",
    "SecureCustomer!2026"
  );
  assert.equal(lockedAttempt.res.status, 423);

  // IT Ops cannot view customer PII (reuse already MFA-verified IT Ops session)
  const itopsPiiRes = await fetch(`${BASE_URL}/api/customers`, {
    headers: { Cookie: `sv_session=${itopsCookie}` },
  });
  assert.equal(itopsPiiRes.status, 403, "IT Ops must be denied customer PII");

  const healthRes = await fetch(`${BASE_URL}/api/admin/health`, {
    headers: { Cookie: `sv_session=${itopsCookie}` },
  });
  assert.equal(healthRes.status, 200);
  const healthData = await healthRes.json();
  assert.equal(healthData.database.connected, true);
  assert.equal(healthData.tamperedLoans, 0);
  assert.ok(healthData.lockedAccounts >= 1);

  const secEventsRes = await fetch(`${BASE_URL}/api/admin/security-events`, {
    headers: { Cookie: `sv_session=${itopsCookie}` },
  });
  assert.equal(secEventsRes.status, 200);
  const secEventsText = await secEventsRes.text();
  assert.ok(secEventsText.includes("ACCOUNT_LOCKED"), "IT Ops must see ACCOUNT_LOCKED");
  assert.ok(secEventsText.includes("TAMPER_ALERT"), "IT Ops must see TAMPER_ALERT");
  assert.ok(
    secEventsText.includes("VIEWED_TAMPER_ALERT"),
    "IT Ops must see VIEWED_TAMPER_ALERT"
  );
  assert.ok(secEventsText.includes("TAMPER_RESOLVED"), "IT Ops must see TAMPER_RESOLVED");
  assert.ok(secEventsText.includes("ACCESS_DENIED"), "IT Ops must see ACCESS_DENIED");
  assert.ok(!secEventsText.includes("35202-4819201-4"), "IT Ops feed must never leak customer CNIC");

  // Unlock customer2
  const unlockRes = await fetch(
    `${BASE_URL}/api/admin/users/${customer2Id}/unlock`,
    {
      method: "POST",
      headers: { Cookie: `sv_session=${itopsCookie}` },
    }
  );
  assert.equal(unlockRes.status, 200);

  // Confirm customer2 can log in again
  const postUnlockLogin = await login(
    "customer2@securevault.local",
    "SecureCustomer!2026"
  );
  assert.equal(postUnlockLogin.res.status, 200, "Unlocked customer must be able to sign in");
  console.log("[9/9] Demo Case #4 — Brute-Force Lockout, Zero-PII IT Ops Alerts & Unlock: PASS");

  console.log("\nALL 9 END-TO-END SECURITY CHECKS PASSED.\n");
}

main().catch((err) => {
  console.error("\nSecurity test suite FAILED:", err);
  process.exit(1);
});
