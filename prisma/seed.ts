/**
 * SecureVault Micro-Finance — Idempotent Database Seed Script
 *
 * Creates 5 demo accounts across all 4 stakeholder roles:
 *   - customer@securevault.local   (CUSTOMER — Ayesha Khan)
 *   - customer2@securevault.local  (CUSTOMER — Bilal Ahmed, for IDOR demos)
 *   - officer@securevault.local    (LOAN_OFFICER — Hamza Tariq, MFA live QR enrollment)
 *   - auditor@securevault.local    (AUDITOR — Sana Malik, MFA live QR enrollment)
 *   - itops@securevault.local      (IT_OPS — Usman Raza, MFA live QR enrollment)
 *
 * All customer PII is encrypted with AES-256-GCM before storage, decided loans
 * are signed with Ed25519, and initial events establish a valid GENESIS audit chain.
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { LoanStatus, Role } from "../generated/prisma/client";
import { prisma } from "../lib/prisma";
import { hashPassword } from "../lib/password";
import { encryptField, extractCnicLast4 } from "../lib/crypto";
import { signLoanDecision } from "../lib/integrity";
import { appendAuditLog } from "../lib/audit";

function loadEnvIfPresent() {
  const envPath = resolve(process.cwd(), ".env");
  if (!existsSync(envPath)) return;
  const lines = readFileSync(envPath, "utf8").split(/\r?\n/);
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const eq = line.indexOf("=");
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) {
      process.env[key] = val;
    }
  }
}

loadEnvIfPresent();

async function main() {
  const existingUsers = await prisma.user.count();
  if (existingUsers > 0) {
    console.log(
      `[seed] Database already contains ${existingUsers} users — skipping seed.`
    );
    return;
  }

  console.log("[seed] Seeding SecureVault Micro-Finance demo dataset...");

  const [customerPass, officerPass, auditorPass, itopsPass] = await Promise.all([
    hashPassword("SecureCustomer!2026"),
    hashPassword("SecureOfficer!2026"),
    hashPassword("SecureAuditor!2026"),
    hashPassword("SecureItOps!2026"),
  ]);

  // 1. Create the 5 demo accounts (staff start un-enrolled so TOTP QR can be scanned live)
  const customer1 = await prisma.user.create({
    data: {
      email: "customer@securevault.local",
      fullName: "Ayesha Khan",
      passwordHash: customerPass,
      role: Role.CUSTOMER,
      mfaEnabled: false,
      mfaSecretEnc: null,
    },
  });

  const customer2 = await prisma.user.create({
    data: {
      email: "customer2@securevault.local",
      fullName: "Bilal Ahmed",
      passwordHash: customerPass,
      role: Role.CUSTOMER,
      mfaEnabled: false,
      mfaSecretEnc: null,
    },
  });

  const officer = await prisma.user.create({
    data: {
      email: "officer@securevault.local",
      fullName: "Hamza Tariq",
      passwordHash: officerPass,
      role: Role.LOAN_OFFICER,
      mfaEnabled: true,
      mfaSecretEnc: null,
    },
  });

  await prisma.user.create({
    data: {
      email: "auditor@securevault.local",
      fullName: "Sana Malik",
      passwordHash: auditorPass,
      role: Role.AUDITOR,
      mfaEnabled: true,
      mfaSecretEnc: null,
    },
  });

  await prisma.user.create({
    data: {
      email: "itops@securevault.local",
      fullName: "Usman Raza",
      passwordHash: itopsPass,
      role: Role.IT_OPS,
      mfaEnabled: true,
      mfaSecretEnc: null,
    },
  });

  // 2. Create AES-256-GCM encrypted CustomerProfile records
  const cnic1 = "35202-4819201-4";
  const profile1 = await prisma.customerProfile.create({
    data: {
      userId: customer1.id,
      cnicCiphertext: encryptField(cnic1),
      cnicLast4: extractCnicLast4(cnic1),
      monthlyIncomeCiphertext: encryptField("85000"),
      bankAccountCiphertext: encryptField("PK36SCBL0000001123456702"),
      repaymentHistoryCiphertext: encryptField(
        JSON.stringify({
          summary: "On-time — 2 prior micro-loans repaid in full",
          onTimeRate: "100%",
          priorLoans: 2,
        })
      ),
    },
  });

  const cnic2 = "61101-7734109-3";
  const profile2 = await prisma.customerProfile.create({
    data: {
      userId: customer2.id,
      cnicCiphertext: encryptField(cnic2),
      cnicLast4: extractCnicLast4(cnic2),
      monthlyIncomeCiphertext: encryptField("62000"),
      bankAccountCiphertext: encryptField("PK19HABB0004527890011203"),
      repaymentHistoryCiphertext: encryptField(
        JSON.stringify({
          summary: "New borrower — verified retail shop lease",
          onTimeRate: "N/A",
          priorLoans: 0,
        })
      ),
    },
  });

  // 3. Create 3 sample LoanApplications (1 APPROVED signed, 1 PENDING, 1 REJECTED signed)
  const approvedAt = new Date(Date.now() - 1000 * 60 * 60 * 48);
  const approvedLoan = await prisma.loanApplication.create({
    data: {
      customerProfileId: profile1.id,
      requestedAmount: 50000,
      termMonths: 12,
      purpose: "Solar sewing unit expansion",
      status: LoanStatus.APPROVED,
      decidedById: officer.id,
      decidedAt: approvedAt,
      decisionNotes: "Verified steady income and 100% prior repayment record.",
    },
  });
  const approvedSig = signLoanDecision(approvedLoan);
  await prisma.loanApplication.update({
    where: { id: approvedLoan.id },
    data: approvedSig,
  });

  const pendingLoan = await prisma.loanApplication.create({
    data: {
      customerProfileId: profile1.id,
      requestedAmount: 120000,
      termMonths: 18,
      purpose: "Seasonal fabric inventory purchase",
      status: LoanStatus.PENDING,
    },
  });

  const rejectedAt = new Date(Date.now() - 1000 * 60 * 60 * 24);
  const rejectedLoan = await prisma.loanApplication.create({
    data: {
      customerProfileId: profile2.id,
      requestedAmount: 350000,
      termMonths: 24,
      purpose: "Second retail kiosk setup",
      status: LoanStatus.REJECTED,
      decidedById: officer.id,
      decidedAt: rejectedAt,
      decisionNotes:
        "Requested amount exceeds seed-tier micro-loan cap for first-time borrowers.",
    },
  });
  const rejectedSig = signLoanDecision(rejectedLoan);
  await prisma.loanApplication.update({
    where: { id: rejectedLoan.id },
    data: rejectedSig,
  });

  // 4. Establish Genesis + initial signed AuditLog chain
  await appendAuditLog({
    actorId: null,
    actorRole: "SYSTEM",
    action: "SYSTEM_INITIALIZED",
    targetType: "System",
    targetId: "securevault-v1",
    metadata: { note: "Initial SecureVault database seeded with encrypted PII" },
  });

  await appendAuditLog({
    actorId: officer.id,
    actorRole: Role.LOAN_OFFICER,
    action: "LOAN_APPROVED",
    targetType: "LoanApplication",
    targetId: approvedLoan.id,
    metadata: {
      requestedAmount: approvedLoan.requestedAmount,
      decisionPayloadHash: approvedSig.decisionPayloadHash,
      previousState: {
        status: LoanStatus.PENDING,
        requestedAmount: approvedLoan.requestedAmount,
        termMonths: approvedLoan.termMonths,
        purpose: approvedLoan.purpose,
      },
      updatedState: {
        status: approvedLoan.status,
        requestedAmount: approvedLoan.requestedAmount,
        termMonths: approvedLoan.termMonths,
        purpose: approvedLoan.purpose,
        decidedById: approvedLoan.decidedById ?? "",
        decidedAt: approvedLoan.decidedAt?.toISOString() ?? "",
        decisionNotes: approvedLoan.decisionNotes ?? "",
      },
    },
  });

  await appendAuditLog({
    actorId: customer1.id,
    actorRole: Role.CUSTOMER,
    action: "LOAN_APPLIED",
    targetType: "LoanApplication",
    targetId: pendingLoan.id,
    metadata: {
      requestedAmount: pendingLoan.requestedAmount,
      termMonths: pendingLoan.termMonths,
    },
  });

  await appendAuditLog({
    actorId: officer.id,
    actorRole: Role.LOAN_OFFICER,
    action: "LOAN_REJECTED",
    targetType: "LoanApplication",
    targetId: rejectedLoan.id,
    metadata: {
      requestedAmount: rejectedLoan.requestedAmount,
      decisionPayloadHash: rejectedSig.decisionPayloadHash,
      previousState: {
        status: LoanStatus.PENDING,
        requestedAmount: rejectedLoan.requestedAmount,
        termMonths: rejectedLoan.termMonths,
        purpose: rejectedLoan.purpose,
      },
      updatedState: {
        status: rejectedLoan.status,
        requestedAmount: rejectedLoan.requestedAmount,
        termMonths: rejectedLoan.termMonths,
        purpose: rejectedLoan.purpose,
        decidedById: rejectedLoan.decidedById ?? "",
        decidedAt: rejectedLoan.decidedAt?.toISOString() ?? "",
        decisionNotes: rejectedLoan.decisionNotes ?? "",
      },
    },
  });

  console.log("[seed] Completed successfully.");
  console.log(`       Approved Loan ID (Demo Case #3): ${approvedLoan.id}`);
  console.log(`       Pending Loan ID:                 ${pendingLoan.id}`);
}

main()
  .catch((err) => {
    console.error("[seed] Error:", err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
