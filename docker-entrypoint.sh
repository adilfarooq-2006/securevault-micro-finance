#!/bin/sh
set -eu

echo "[securevault] Applying Prisma database migrations..."
npx prisma migrate deploy

echo "[securevault] Running idempotent database seed..."
npx tsx prisma/seed.ts

echo "[securevault] Starting Next.js production server on 0.0.0.0:3000..."
exec npx next start -H 0.0.0.0 -p 3000
