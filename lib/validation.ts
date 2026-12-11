/**
 * SecureVault — Shared Zod Validation Schemas (Client + Server)
 *
 * Centralizes every input contract in one place so:
 *  - Client forms validate cleanly before submitting and show minimal inline
 *    errors directly below the invalid field.
 *  - API route handlers enforce identical server-side validation (never
 *    trusting client checks) and return structured `fieldErrors` maps.
 */

import { z } from "zod";

export type FieldErrors = Record<string, string>;

export function extractFieldErrors(error: z.ZodError): FieldErrors {
  const errors: FieldErrors = {};
  for (const issue of error.issues) {
    const key = issue.path[0] ? String(issue.path[0]) : "_form";
    if (!errors[key]) {
      errors[key] = issue.message;
    }
  }
  return errors;
}

export const uuidSchema = z.string().uuid("Invalid identifier format.");

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  password: z.string().min(1, "Password is required.").max(128),
});

const cnicField = z
  .string()
  .trim()
  .min(5, "Enter a valid CNIC / National ID (at least 5 characters).")
  .max(30, "CNIC / National ID must be 30 characters or fewer.")
  .regex(/^[0-9-]{5,30}$/, "Use digits and hyphens only (e.g. 35202-1234567-1).");

const monthlyIncomeField = z.coerce
  .number({ message: "Enter a valid monthly income amount." })
  .int("Monthly income must be a whole number.")
  .min(1000, "Monthly income must be at least PKR 1,000.")
  .max(100000000, "Monthly income cannot exceed PKR 100,000,000.");

const bankAccountField = z
  .string()
  .trim()
  .min(8, "Enter at least 8 characters for your bank account or IBAN.")
  .max(40, "Bank account / IBAN must be 40 characters or fewer.")
  .regex(/^[A-Za-z0-9 -]{8,40}$/, "Use letters, numbers, spaces, or hyphens only.");

export const registerSchema = z.object({
  fullName: z
    .string()
    .trim()
    .min(2, "Full name must be at least 2 characters.")
    .max(100, "Full name must be 100 characters or fewer."),
  email: z.string().trim().toLowerCase().email("Enter a valid email address."),
  password: z
    .string()
    .min(10, "Password must be at least 10 characters.")
    .max(128, "Password must be 128 characters or fewer."),
  cnic: cnicField,
  monthlyIncome: monthlyIncomeField,
  bankAccount: bankAccountField,
});

export const mfaVerifySchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^\d{6}$/, "Enter the 6-digit code from your authenticator app."),
});

export const createLoanSchema = z.object({
  requestedAmount: z.coerce
    .number({ message: "Enter a valid loan amount." })
    .int("Loan amount must be a whole number.")
    .min(5000, "Minimum loan amount is PKR 5,000.")
    .max(1000000, "Maximum micro-loan amount is PKR 1,000,000."),
  termMonths: z.coerce
    .number({ message: "Select a repayment term." })
    .int()
    .min(3, "Minimum repayment term is 3 months.")
    .max(60, "Maximum repayment term is 60 months."),
  purpose: z
    .string()
    .trim()
    .min(5, "Briefly describe the purpose (at least 5 characters).")
    .max(240, "Purpose must be 240 characters or fewer."),
});

export const profileFormSchema = z.object({
  cnic: cnicField,
  monthlyIncome: monthlyIncomeField,
  bankAccount: bankAccountField,
  repaymentSummary: z
    .string()
    .trim()
    .min(2, "Enter repayment history or notes (at least 2 characters).")
    .max(240, "Repayment summary must be 240 characters or fewer."),
});

export const updateProfileSchema = profileFormSchema
  .partial()
  .refine((data) => Object.values(data).some((v) => v !== undefined), {
    message: "Provide at least one field to update.",
  });

export const loanDecisionSchema = z.object({
  status: z.enum(["APPROVED", "REJECTED"]),
  decisionNotes: z
    .string({ message: "Decision note is required." })
    .trim()
    .min(1, "Decision note is required.")
    .max(300, "Decision note must be 300 characters or fewer."),
});

export const unmaskCustomerSchema = z.object({
  reason: z
    .string()
    .trim()
    .min(10, "Provide a compliance reason (at least 10 characters).")
    .max(300, "Reason must be 300 characters or fewer."),
});

export const restoreLoanSchema = z.object({
  reason: z
    .string({ message: "Incident resolution note is required." })
    .trim()
    .min(10, "Provide an incident resolution note (at least 10 characters).")
    .max(300, "Resolution note must be 300 characters or fewer."),
});

export const auditLogQuerySchema = z.object({
  action: z.string().trim().max(60).optional(),
  limit: z.coerce.number().int().min(1).max(250).optional().default(100),
});
