/**
 * SecureVault — Singleton Prisma Client (PostgreSQL 17)
 *
 * Security note: Prisma enforces parameterized SQL queries by default,
 * eliminating SQL injection across all application routes while keeping
 * a single connection pool across Next.js hot reloads.
 */

import { PrismaClient } from "@prisma/client";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

export const prisma =
  globalForPrisma.prisma ??
  new PrismaClient({
    log: process.env.NODE_ENV === "development" ? ["error", "warn"] : ["error"],
  });

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.prisma = prisma;
}
