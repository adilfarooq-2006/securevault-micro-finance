import { NextResponse, type NextRequest } from "next/server";
import { Role } from "@/generated/prisma/client";
import { prisma } from "@/lib/prisma";
import { hashPassword } from "@/lib/password";
import { encryptField, extractCnicLast4 } from "@/lib/crypto";
import {
  attachSessionCookie,
  createUserSession,
  extractClientMetadata,
} from "@/lib/session";
import { appendAuditLog } from "@/lib/audit";
import { ROLE_HOME } from "@/lib/rbac";
import { extractFieldErrors, registerSchema } from "@/lib/validation";

export async function POST(request: NextRequest) {
  try {
    const body = await request.json();
    const parsed = registerSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "Invalid input.",
          fieldErrors: extractFieldErrors(parsed.error),
        },
        { status: 400 }
      );
    }

    const { fullName, email, password, cnic, monthlyIncome, bankAccount } =
      parsed.data;

    const existing = await prisma.user.findUnique({ where: { email } });
    if (existing) {
      return NextResponse.json(
        {
          error: "EMAIL_EXISTS",
          message: "An account with this email already exists.",
          fieldErrors: {
            email: "An account with this email already exists.",
          },
        },
        { status: 409 }
      );
    }

    const passwordHash = await hashPassword(password);
    const client = extractClientMetadata(request.headers);

    const user = await prisma.user.create({
      data: {
        email,
        fullName,
        passwordHash,
        role: Role.CUSTOMER,
        mfaEnabled: false,
        customerProfile: {
          create: {
            cnicCiphertext: encryptField(cnic),
            cnicLast4: extractCnicLast4(cnic),
            monthlyIncomeCiphertext: encryptField(String(monthlyIncome)),
            bankAccountCiphertext: encryptField(bankAccount),
            repaymentHistoryCiphertext: encryptField(
              JSON.stringify({
                summary: "New customer — no prior loan history yet",
                onTimeRate: "N/A",
                priorLoans: 0,
              })
            ),
          },
        },
      },
    });

    const session = await createUserSession(user, client);

    await appendAuditLog({
      actorId: user.id,
      actorRole: user.role,
      action: "USER_REGISTERED",
      targetType: "User",
      targetId: user.id,
      metadata: { email: user.email, ipAddress: client.ipAddress },
    });

    const response = NextResponse.json(
      {
        user: {
          id: user.id,
          email: user.email,
          fullName: user.fullName,
          role: user.role,
        },
        redirectTo: ROLE_HOME[user.role],
      },
      { status: 201 }
    );

    attachSessionCookie(
      response,
      session.signedCookieValue,
      session.maxAgeSeconds,
      request
    );

    return response;
  } catch {
    return NextResponse.json(
      { error: "INTERNAL_ERROR", message: "Unable to complete registration." },
      { status: 500 }
    );
  }
}
