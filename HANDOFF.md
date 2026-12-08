# SecureVault Micro-Finance — Deployment & Live Demo Handoff Guide

This guide covers deploying Adil's containerized web application on **VM 1 (Ubuntu Server — `192.168.56.10`)** behind Nginx TLS and running all four built-in adverse-condition demos.

---

## 1. Quick Deployment (3 Commands on VM 1)

```bash
# 1. Generate strong AES-256, HMAC-SHA256, Ed25519, and PostgreSQL keys (.env with chmod 600)
npx tsx scripts/generate-keys.ts --write

#    (Optional for VM 1 behind Nginx HTTPS: set COOKIE_SECURE=true inside .env,
#     though the default COOKIE_SECURE=auto already enforces Secure whenever
#     Nginx sends X-Forwarded-Proto: https.)
chmod 600 .env

# 2. Build and start PostgreSQL 17 (internal network only) + Next.js (127.0.0.1:3000 only)
sudo docker compose up -d --build

# 3. Verify loopback-only binding and healthy startup
sudo docker compose ps
curl -I http://127.0.0.1:3000
```

> **Network Isolation Check:** `db` publishes **no** host ports, and `app` binds strictly to `127.0.0.1:3000`. External LAN devices can only reach SecureVault via Nginx HTTPS on port `443`.

---

## 2. Seeded Demo Accounts

Migrations and seeding run automatically on first container boot (idempotent on restarts).

| Role | Email | Password | MFA Behavior |
| :--- | :--- | :--- | :--- |
| **Customer 1** | `customer@securevault.local` | `SecureCustomer!2026` | Password login (1h session) |
| **Customer 2** *(IDOR test)* | `customer2@securevault.local` | `SecureCustomer!2026` | Password login (1h session) |
| **Loan Officer** | `officer@securevault.local` | `SecureOfficer!2026` | **Mandatory TOTP** — scans QR on first login (8h shift) |
| **Compliance Auditor** | `auditor@securevault.local` | `SecureAuditor!2026` | **Mandatory TOTP** — scans QR on first login (8h shift) |
| **IT Operations** | `itops@securevault.local` | `SecureItOps!2026` | **Mandatory TOTP** — scans QR on first login (8h shift) |

*Scan the first-login QR code with Google Authenticator, Aegis, or Authy (or click "Enter setup key manually"). Once confirmed with a valid 6-digit code, enrollment locks permanently for that account.*

---

## 3. Standalone Cryptography Proof (Task 2 & 3)

Run the self-contained cryptographic pipeline (keygen → Argon2id → AES-256-GCM + tamper test → Ed25519 + tamper test → SHA-256 hash chain → HMAC cookie):

```bash
npm run crypto:demo
```

To inspect raw encrypted PII visually in **Prisma 7 Studio** (bound strictly to `127.0.0.1:5555`, keeping PostgreSQL isolated):

```bash
npm run db:studio
# Then open http://127.0.0.1:5555 in your browser (Ctrl+C to stop)
```

Or inspect directly via `psql`:

```bash
docker compose exec db psql -U securevault -d securevault \
  -c 'SELECT "cnicLast4", left("cnicCiphertext", 42) AS cnic_enc, left("monthlyIncomeCiphertext", 42) AS income_enc FROM "CustomerProfile";'
```

---

## 4. Live Demo Playbook — 4 Built-In Adverse Conditions

### Demo 1 — Modified Session Cookie (`TAMPER_ALERT`)
1. Sign in as any user in Firefox/Chrome.
2. Open DevTools (`F12`) → **Application / Storage** → **Cookies** → `sv_session`.
3. Change any single character in the cookie value and refresh (`F5`).
4. **Expected Result:** Cookie is invalidated immediately, browser redirects to `/login` with a red **"Session integrity check failed"** banner, and a `TAMPER_ALERT` row appears in the Auditor and IT Ops portals.

### Demo 2 — Unauthorized Role Escalation & IDOR (`ACCESS_DENIED`)
1. Sign in as `customer@securevault.local`.
2. Navigate manually to `/officer` (or `/auditor` / `/admin`) in the address bar.
3. **Expected Result:** Blocked with `403 · Access Restricted` (`/unauthorized`) and an `ACCESS_DENIED` entry is appended to the signed `AuditLog`.

### Demo 3 — Direct PostgreSQL Loan Tampering (`TAMPERING DETECTED`)
1. Simulate a rogue DB insider changing the seeded approved loan amount from `50000` to `500000`:
   ```bash
   docker compose exec db psql -U securevault -d securevault \
     -c 'UPDATE "LoanApplication" SET "requestedAmount" = 500000 WHERE status = '\''APPROVED'\'' AND "requestedAmount" = 50000;'
   ```
2. Sign in as **Compliance Auditor** (`auditor@securevault.local`) → **Loan Integrity** tab → click **Verify integrity** on that loan.
3. **Expected Result:** UI immediately flags **`Tampering detected`** (Ed25519 signature mismatch) and records a `TAMPER_ALERT` in the audit trail while the rest of the application keeps operating normally.
4. Restore the legitimate amount after the demo:
   ```bash
   docker compose exec db psql -U securevault -d securevault \
     -c 'UPDATE "LoanApplication" SET "requestedAmount" = 50000 WHERE status = '\''APPROVED'\'' AND "requestedAmount" = 500000;'
   ```

### Demo 4 — Brute-Force Lockout & IT Ops Recovery
1. On `/login`, submit 5 wrong passwords for `customer2@securevault.local`.
2. **Expected Result:** On the 5th attempt the account locks for 15 minutes (`423 Locked`).
3. Sign in as **IT Operations** (`itops@securevault.local`) → view `ACCOUNT_LOCKED` under **Security Events** (zero customer PII exposed) → switch to **Accounts** → click **Unlock** next to `customer2@securevault.local`.

---

## 5. Resetting Demo Data Cleanly

To wipe the database volume and restart from a clean seeded state (including fresh TOTP QR setup for staff):

```bash
docker compose down -v && docker compose up -d
```
