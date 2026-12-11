# **SecureVault Micro-Finance — Technical Specification & Team Execution Playbook**

**Course:** CSC232 — Information Security (Fall-2026) \| COMSATS University Islamabad  
**Deliverable:** Semester Lab Project (50 Marks)

## **Team & Ownership Split**

* **Adil Farooq:** Full-Stack Web Application, Cryptography at Rest, Integrity/Signatures, RBAC, and Docker Handoff Package (Tasks 1, 2 \[at rest\], 3, 4).  
* **Huda & Arwa:** 3-Machine Network Lab, Server Hardening, HTTPS/TLS Proxy, Firewall, Network Attacks & Detection, Consented Phishing Exercise, Design Note, Threat Table, Phishing Report, and Presentation Slides (Tasks 2 \[in transit\], 5, 6, 7).

# **1\. Executive Summary & Stakeholder Requirements**

SecureVault Micro-Finance is an early-stage fintech start-up onboarding its first 500 customers. The scope is a self-hosted internal web application (authentication, customer records, loan approval workflow) deployed on a 3-machine local office network (1 server \+ 2 workstations).

Every design choice in this specification maps directly to the four stakeholder groups defined in the project brief:

| Stakeholder Group | Core Need | Primary Security Controls |
| :---- | :---- | :---- |
| **Loan Officers** | Fast access to customer records and rapid loan approvals without excessive friction | Single-session login with TOTP MFA (trusted for 8-hour work shift), streamlined RBAC dashboard |
| **Customers** | Confidentiality of personal/financial PII (CNIC/ID, income, bank details, repayment history) and protection against account takeover | Argon2id password hashing, AES-256-GCM field-level encryption at rest, TLS 1.3 in transit, account lockout |
| **Compliance / Audit** | Complete, tamper-evident trail of every loan decision and every access to customer records | Ed25519 digital signatures on loan decisions, SHA-256 hash-chained append-only audit logs, dedicated read-only Auditor role |
| **IT Operations** | Availability and resilience against credential theft, phishing, network interception, and unauthorized access with low maintenance overhead | Containerized deployment (Docker Compose), UFW default-deny firewall, Nginx TLS proxy, arpwatch ARP spoofing detection, staff phishing training |

# **2\. Zero-Overlap Ownership Matrix**

To avoid merge conflicts and remote coordination bottlenecks, all work is strictly partitioned:

| Team Member | Exclusive Scope | Concrete Outputs |
| :---- | :---- | :---- |
| **Adil** | 100% of Web App source code & database | Working, commented Next.js \+ PostgreSQL \+ Prisma app, crypto/signature modules, RBAC enforcement, `docker-compose.yml` handoff bundle, app-level attack tests |
| **Huda**  | 3-VM VirtualBox Lab, Server Hardening & Network Exploits | 3-VM LAN setup, Ubuntu Server hardening, Nginx HTTPS/TLS reverse proxy, UFW firewall rules, Ettercap/Bettercap ARP spoofing \+ Wireshark \+ Nmap tests, arpwatch detection logs & screenshots |
| **Arwa** | Human-Layer Exercise & All Written Deliverables | Consented team phishing exercise (Gophish or controlled simulation), 2–4 page Design Note, Top 3 Threat & Mitigation Table, Phishing-Exercise Report, Final Presentation Deck & Live Demo Script |

*(Note: Huda and Arwa can swap or co-work any item inside Section 4 & Section 5, as long as all deliverables in their shared scope are completed and no edits to the app codebase are required.)*

# **3\. PART 1 — Adil's Scope: Web Application Technical Specification**

## **3.1 Tech Stack & Packaging**

* **Framework:** Next.js (App Router) with TypeScript (strict mode)  
* **Database & ORM:** PostgreSQL 17 \+ Prisma ORM (parameterized queries prevent SQL injection by default)  
* **Styling:** Tailwind CSS (clean, high-contrast operational dashboard)  
* **Cryptography Libraries:**  
  * `argon2` — OWASP-recommended Argon2id password hashing  
  * Node.js built-in `node:crypto` — AES-256-GCM field encryption, Ed25519 digital signatures, HMAC-SHA256 session tokens, SHA-256 audit log chaining, CSPRNG key generation  
  * `otplib` \+ `qrcode` — RFC 6238 TOTP Multi-Factor Authentication  
* **Deployment Packaging:** `Dockerfile` \+ `docker-compose.yml` binding the Next.js server strictly to `127.0.0.1:3000`, Prisma Studio strictly to `127.0.0.1:5555` (loopback only, never exposed on LAN), and PostgreSQL 17 strictly to an internal Docker bridge network (zero exposed host ports). Huda deploys it on the Ubuntu Server VM using a single command: `docker compose up -d --build`.

## **3.2 Repository & Module Structure**

```
secure-vault/
├── docker-compose.yml
├── docker-entrypoint.sh
├── Dockerfile
├── .env.example
├── prisma.config.ts
├── proxy.ts                      # Next.js 16 security headers & unauthenticated pre-check
├── prisma/
│   ├── schema.prisma
│   ├── migrations/
│   └── seed.ts                   # Seeds 5 demo accounts (2 Customers, Officer, Auditor, IT Ops)
├── scripts/
│   ├── generate-keys.ts          # CLI utility to generate AES-256 master key, HMAC secret, Ed25519 keypair
│   ├── studio.ts                 # Loopback-only Prisma 7 Studio proxy for Docker Compose
│   ├── test-adverse-conditions.ts # End-to-end security & adverse-condition verification suite
│   └── verify-crypto-demo.ts     # End-to-end keygen -> encrypt -> decrypt -> sign -> verify script
├── lib/
│   ├── prisma.ts                 # Singleton PostgreSQL 17 adapter client
│   ├── password.ts               # Argon2id hash & verify helpers
│   ├── crypto.ts                 # AES-256-GCM encryptField / decryptField + key versioning
│   ├── integrity.ts              # Ed25519 signDecision / verifyDecision + SHA-256 log chain
│   ├── tamper-recovery.ts        # Controlled zero-PII IT Ops snapshot verification & restore
│   ├── session.ts                # Opaque token generation + HMAC-SHA256 cookie signing/verification
│   ├── mfa.ts                    # TOTP secret generation, QR code URI, 6-digit verification
│   ├── rbac.ts                   # Role-based route guards & permission matrix
│   ├── audit.ts                  # Append-only hash-chained audit logger
│   └── validation.ts             # Shared client + server Zod validation schemas
├── components/                   # Shared portal shell, status badges, inline errors, proof modal
└── app/
    ├── (auth)/login/page.tsx
    ├── (auth)/mfa/page.tsx
    ├── customer/page.tsx         # Customer portal (own profile + loan status)
    ├── officer/page.tsx          # Loan officer portal (review records + approve/reject)
    ├── auditor/page.tsx          # Compliance portal (verify signatures + audit chain)
    ├── admin/page.tsx            # IT Ops portal (lockouts, tamper recovery, security events, health)
    ├── unauthorized/page.tsx     # 403 access restricted page
    └── api/                      # All REST API routes detailed in Section 3.6
```

## **3.3 Database Schema (Prisma Models)**

1. **User**  
   * `id` (UUID, PK)  
   * `email` (String, Unique)  
   * `fullName` (String)  
   * `passwordHash` (String — PHC-formatted Argon2id string)  
   * `role` (Enum: `CUSTOMER`, `LOAN_OFFICER`, `AUDITOR`, `IT_OPS`)  
   * `mfaEnabled` (Boolean — mandatory `true` for staff roles)  
   * `mfaSecretEnc` (String, Nullable — confirmed AES-256-GCM encrypted TOTP seed)  
   * `mfaPendingSecretEnc` (String, Nullable — pending AES-256-GCM encrypted TOTP enrollment seed until first valid 6-digit code locks enrollment)  
   * `failedLoginCount` (Int, default `0`)  
   * `lockedUntil` (DateTime, Nullable)  
   * `createdAt` (DateTime)  
2. **Session**  
   * `id` (UUID, PK)  
   * `userId` (UUID, FK \-\> User)  
   * `tokenHash` (String, Unique — SHA-256 hash of raw opaque token)  
   * `ipAddress` (String)  
   * `userAgent` (String)  
   * `mfaVerified` (Boolean, default `false`)  
   * `expiresAt` (DateTime — 8 hours for staff, 1 hour for customers)  
   * `revokedAt` (DateTime, Nullable)  
3. **CustomerProfile** (Sensitive PII Encrypted at Rest)  
   * `id` (UUID, PK)  
   * `userId` (UUID, Unique FK \-\> User)  
   * `cnicCiphertext` (String — AES-256-GCM ciphertext, IV, and authTag serialized as `v1:<iv>:<tag>:<ct>`)  
   * `cnicLast4` (String — masked last 4 digits for auditor/search usability without full decryption)  
   * `monthlyIncomeCiphertext` (String — AES-256-GCM encrypted)  
   * `bankAccountCiphertext` (String — AES-256-GCM encrypted)  
   * `repaymentHistoryCiphertext` (String — AES-256-GCM encrypted JSON summary)  
   * `updatedAt` (DateTime)  
4. **LoanApplication** (Digitally Signed Decisions)  
   * `id` (UUID, PK)  
   * `customerProfileId` (UUID, FK \-\> CustomerProfile)  
   * `requestedAmount` (Int)  
   * `termMonths` (Int)  
   * `purpose` (String)  
   * `status` (Enum: `PENDING`, `APPROVED`, `REJECTED`)  
   * `decidedById` (UUID, Nullable FK \-\> User)  
   * `decidedAt` (DateTime, Nullable)  
   * `decisionNotes` (String, Nullable)  
   * `decisionPayloadHash` (String, Nullable — SHA-256 of canonical decision JSON)  
   * `decisionSignature` (String, Nullable — Base64 Ed25519 signature over canonical decision payload)  
   * `createdAt` (DateTime)  
5. **AuditLog** (Append-Only Hash-Chained & Signed Trail)  
   * `id` (BigInt, Auto-Increment PK)  
   * `actorId` (UUID, Nullable FK \-\> User)  
   * `actorRole` (String)  
   * `action` (String — e.g., `LOGIN_SUCCESS`, `LOGIN_FAILED`, `RECORD_VIEWED`, `LOAN_APPROVED`, `TAMPER_ALERT`, `VIEWED_TAMPER_ALERT`, `TAMPER_RESOLVED`, `ACCESS_DENIED`)  
   * `targetType` (String)  
   * `targetId` (String)  
   * `metadataJson` (String)  
   * `prevLogHash` (String — SHA-256 of previous AuditLog row, `"GENESIS"` for row 1\)  
   * `currentLogHash` (String — `SHA-256(prevLogHash || actorId || action || targetId || metadataJson || timestamp)`)  
   * `signature` (String — Ed25519 signature over `currentLogHash`)  
   * `timestamp` (DateTime)

## **3.4 Cryptographic Design & Justification**

| Purpose | Algorithm & Parameters | Crypto Type | Why Chosen (and What Was Rejected) |
| :---- | :---- | :---- | :---- |
| **Password Storage** | **Argon2id** (`m=65536 KiB` \[64 MiB\] or minimum `19456 KiB`, `t=3`, `p=1`, 16-byte random salt, 32-byte output) | One-way memory-hard KDF | Follows current OWASP Password Storage guidelines; resists both GPU brute-force (memory-hard) and side-channel timing attacks. Rejected SHA-256 (too fast, trivially cracked offline) and bcrypt (legacy 72-byte input truncation, lower memory hardness). |
| **Multi-Factor Auth** | **TOTP (RFC 6238\)** — 6 digits, 30-second step, stored seed encrypted via AES-256-GCM | Symmetric shared secret | Works offline via any authenticator app at zero SMS cost; stops stolen-password takeovers. Rejected SMS OTP (vulnerable to SIM swapping and carrier interception). |
| **Customer PII at Rest** | **AES-256-GCM** (256-bit key, unique random 96-bit/12-byte IV per encryption, 128-bit authentication tag) | Symmetric AEAD | Authenticated encryption provides both confidentiality and ciphertext integrity in one fast hardware-accelerated primitive (AES-NI). Rejected RSA for bulk records (too slow, small plaintext limit) and AES-CBC (lacks built-in integrity, vulnerable to padding oracle attacks). |
| **Data in Transit** | **TLS 1.3** (Nginx reverse proxy, RSA-2048 or ECDSA P-256 cert \+ ECDHE key exchange \+ AES-256-GCM) | Hybrid (Asymmetric handshake \+ Symmetric session) | Protects all credentials, cookies, and PII over the office LAN against ARP spoofing and sniffing. Rejected plain HTTP (credentials visible in cleartext in Wireshark). |
| **Loan Decisions & Audit Trail Integrity** | **Ed25519** digital signatures \+ **SHA-256** hash chaining | Asymmetric signing \+ Cryptographic hash | Provides tamper detection and non-repudiation: even if an attacker compromises the DB and alters a loan amount or deletes an audit row, verification fails immediately because the Ed25519 private key lives outside the DB. Rejected plain SHA-256 without signatures (attacker with DB access could recompute plain hashes). |
| **Session Cookies** | 32-byte CSPRNG opaque token signed with **HMAC-SHA256**, stored in `HttpOnly; Secure; SameSite=Strict` cookie | Symmetric MAC | Fast per-request validation; any single-character modification to the cookie breaks the HMAC signature before hitting the database and triggers a `TAMPER_ALERT` audit entry. Rejected unsigned cookies and storing sensitive PII inside client-side JWTs. |

### **Key Storage & Rotation Policy**

* Keys (`AES_MASTER_KEY`, `SESSION_HMAC_SECRET`, `ED25519_PRIVATE_KEY`, `ED25519_PUBLIC_KEY`) are generated via `scripts/generate-keys.ts` and loaded exclusively from root-owned environment files (`chmod 600 .env`) on the Server VM — never committed to Git and never stored in PostgreSQL.  
* Every encrypted PII field carries a version prefix (`v1:`), allowing zero-downtime future key rotation.

## **3.5 Access Control Model — RBAC Matrix (Task 4\)**

SecureVault implements **Role-Based Access Control (RBAC)** with **object-level ownership enforcement** for Customers (so Customer A can never query Customer B's ID — preventing IDOR). Pure DAC was rejected because staff should not arbitrarily delegate access to regulated financial data; pure MAC (Bell-LaPadula) was rejected as overly rigid for a 500-customer fintech start-up with four clear job functions.

| Resource / Action | CUSTOMER | LOAN\_OFFICER | AUDITOR | IT\_OPS |
| :---- | :---- | :---- | :---- | :---- |
| View/Edit Own Profile & Apply for Loan | **Yes** | No | No | No |
| View All Customer Decrypted PII | No | **Yes (logged)** | **Masked Only (full view requires logged audit reason)** | No |
| Approve / Reject Loan Applications | No | **Yes (signed)** | No | No |
| View Audit Logs & Verify Signatures/Chain | No | No | **Yes (Read-Only)** | **Security Events Only (no customer PII)** |
| Controlled Loan Tamper Recovery (verified snapshot only, zero PII) | No | No | No | **Yes (signed `TAMPER_RESOLVED`)** |
| Unlock Accounts & View Server/App Health | No | No | No | **Yes** |

## **3.6 Complete API Route Specification**

All API routes return JSON, validate input schemas with `zod`, enforce session \+ RBAC middleware, and write structured entries to `AuditLog`.

### **A. Authentication & Session Routes**

* `POST /api/auth/register` — Creates a `CUSTOMER` account, hashes password with Argon2id, encrypts initial PII profile with AES-256-GCM, logs `USER_REGISTERED`.  
* `POST /api/auth/login` — Verifies email \+ Argon2id password. Enforces 5-attempt lockout (15-minute cooldown). Issues an `HttpOnly; Secure; SameSite=Strict` HMAC-signed session cookie. If staff role (`LOAN_OFFICER`, `AUDITOR`, `IT_OPS`), marks `mfaVerified: false` and requires `/api/auth/mfa/verify` before granting dashboard access.  
* `POST /api/auth/mfa/setup` — Generates TOTP secret \+ QR code for authenticated user; encrypts secret with AES-256-GCM before saving.  
* `POST /api/auth/mfa/verify` — Validates 6-digit TOTP token, upgrades session to `mfaVerified: true`, logs `MFA_VERIFIED`.  
* `POST /api/auth/logout` — Revokes session in PostgreSQL (`revokedAt = now()`), clears cookie, logs `LOGOUT`.  
* `GET /api/auth/me` — Returns current authenticated user metadata and role (never password hash or raw secrets).  
* `GET /api/auth/tampered` — Clears a tampered `sv_session` cookie on page-route redirect and forwards to `/login?tampered=1`.

### **B. Customer Records Routes (AES-256-GCM Protected)**

* `GET /api/customers` — Allowed: `LOAN_OFFICER` (decrypted PII, triggers `PII_LIST_ACCESSED` audit entry) and `AUDITOR` (masked PII showing only `cnicLast4` \+ status). Denied (`403`) for `CUSTOMER` and `IT_OPS`.  
* `GET /api/customers/[id]` — Allowed: `CUSTOMER` (strictly if `id === session.userId`), `LOAN_OFFICER` (decrypted \+ logged), `AUDITOR` (masked).  
* `PATCH /api/customers/[id]` — Allowed: `CUSTOMER` (own financial profile updates only). Re-encrypts modified fields with fresh 12-byte IVs.  
* `POST /api/customers/[id]/unmask` — Allowed: `AUDITOR` only. Requires a justified 10–300 character compliance reason, returns decrypted PII for that customer, and logs `AUDITOR_PII_UNMASKED`.

### **C. Loan Workflow & Integrity Routes (Ed25519 Signed)**

* `GET /api/loans` — Scoped by role: `CUSTOMER` sees only own applications; `LOAN_OFFICER` and `AUDITOR` see all applications with signature verification status badges.  
* `POST /api/loans` — Allowed: `CUSTOMER`. Creates a new `PENDING` loan application.  
* `POST /api/loans/[id]/decision` — Allowed: `LOAN_OFFICER` only. Requires compulsory `decisionNotes` rationale and blocks re-deciding any loan that already carries a signature or hash (`409`). Updates status to `APPROVED` or `REJECTED`, builds canonical JSON payload, computes `SHA-256` hash \+ `Ed25519` digital signature, stores both on the record, and appends a signed `LOAN_APPROVED` or `LOAN_REJECTED` audit log containing the signed state snapshot.  
* `GET /api/loans/[id]/verify` — Allowed: `AUDITOR` and `LOAN_OFFICER`. Recomputes canonical JSON hash and verifies the stored `Ed25519` signature against the public key. Returns `{ valid: true }` or `{ valid: false, reason: "TAMPERING_DETECTED" }` with a field-level diff against the signed audit snapshot, and logs `VIEWED_TAMPER_ALERT` (clearly distinguishing the viewer/detector from external tampering).

### **D. Compliance & Audit Routes**

* `GET /api/audit-logs` — Allowed: `AUDITOR` (full read-only feed).  
* `GET /api/audit-logs/verify-chain` — Allowed: `AUDITOR`. Walks every row in `AuditLog` from row 1 to N, recomputing `currentLogHash` against `prevLogHash` and verifying each row's `Ed25519` signature. Identifies the exact tampered or deleted row ID if integrity fails.

### **E. IT Operations & Verification Routes**

* `GET /api/admin/health` — Allowed: `IT_OPS`. Returns DB connectivity, uptime, active session count, `tamperedLoans` count, and key-version status.  
* `GET /api/admin/security-events` — Allowed: `IT_OPS`. Returns failed logins, lockouts, `403 ACCESS_DENIED`, `TAMPER_ALERT`, `VIEWED_TAMPER_ALERT`, `TAMPER_RESOLVED`, and active zero-PII `tamperedLoans` incidents (without exposing customer financial PII).  
* `POST /api/admin/loans/[id]/restore` — Allowed: `IT_OPS` only (`403` for `AUDITOR` and `LOAN_OFFICER`). Requires a 10–300 character incident resolution note (`reason`). Verifies the `AuditLog` hash chain and checks that the recorded decision snapshot re-validates against the loan's `Ed25519` signature before atomically restoring the signed fields and appending `TAMPER_RESOLVED`.  
* `POST /api/admin/users/[id]/unlock` — Allowed: `IT_OPS`. Resets `failedLoginCount` and clears `lockedUntil`.

## **3.7 Built-In App-Level Adverse Condition Demos (Adil's Demo Cases)**

1. **Modified Session Cookie:** Edit 1 character of the session cookie in browser DevTools \-\> HMAC check fails \-\> app returns `401 Unauthorized`, forces re-login, and writes `TAMPER_ALERT` to `AuditLog`.  
2. **Unauthorized Role Escalation:** Log in as `CUSTOMER` and attempt to access `/officer` or call `POST /api/loans/[id]/decision` \-\> blocked with `403 Forbidden` and logged.  
3. **Database Loan Tampering & Controlled Recovery:** Alter an approved loan amount from `50000` to `500000` in Prisma Studio (`http://127.0.0.1:5555`) or `psql` \-\> Auditor clicks **"Verify integrity"** \-\> UI immediately flags **TAMPERING DETECTED (Invalid Ed25519 Signature)** and logs `VIEWED_TAMPER_ALERT` while the rest of the application continues operating normally \-\> IT Ops opens `/admin` → **Tamper Recovery** and clicks **"Restore verified snapshot"** with an incident note (`TAMPER_RESOLVED`, zero PII) \-\> Auditor re-verifies **Signature valid**.  
4. **Brute-Force / Cracked Password Defence:** Submit 5 wrong passwords \-\> account locks for 15 minutes \-\> IT Ops sees lockout alert and can unlock after verification.

# **4\. PART 2 — Huda & Arwa's Scope: Network Lab, Exploits & Phishing Playbook**

This section is written as a direct step-by-step execution guide so Huda and Arwa can complete Tasks 2 (in transit), 5, and 6 independently without editing any application code.

## **4.1 3-Machine VirtualBox Lab Topology (Task 5\)**

Create **3 Virtual Machines** in Oracle VirtualBox and attach **all three** to the same **Host-Only Adapter** (or **Internal Network** named `securevault-lan`) so they can communicate privately without exposing any attacks to the university or home Wi-Fi.

| VM Name | Operating System | Static IP | Role in Scenario | Key Software Installed |
| :---- | :---- | :---- | :---- | :---- |
| **VM 1 — Server** | Ubuntu Server 24.04 LTS (or Ubuntu Desktop minimal) | `192.168.56.10` | Hosts SecureVault WebApp \+ PostgreSQL | Docker, Nginx, OpenSSL, UFW, arpwatch, Fail2Ban |
| **VM 2 — Workstation** | Ubuntu Desktop / Xubuntu / Windows 10 | `192.168.56.20` | Legitimate Loan Officer / Customer PC | Web Browser (Firefox/Chrome) |
| **VM 3 — Attacker** | Kali Linux | `192.168.56.30` | Simulated insider/LAN attacker | Ettercap, Bettercap, Wireshark, Nmap, Burp Suite, Gophish |

**Quick Connectivity Check:** Before starting, verify `ping 192.168.56.10` succeeds from both VM 2 and VM 3\.

## **4.2 Server Hardening, HTTPS/TLS & Firewall Setup (Run on VM 1 — Server)**

### **Step 1: Deploy Adil's WebApp Bundle**

Copy Adil's project folder to `/opt/securevault` on VM 1, configure `.env` (`chmod 600 .env`), and start it:

```
cd /opt/securevault
sudo docker compose up -d --build
```

Verify it responds locally on port 3000 (`curl http://127.0.0.1:3000`), while staying unreachable directly from the LAN.

### **Step 2: Generate TLS Certificate & Configure Nginx Reverse Proxy (Task 2 — Data in Transit)**

```
sudo apt update && sudo apt install -y nginx openssl
sudo mkdir -p /etc/nginx/ssl
sudo openssl req -x509 -nodes -days 365 -newkey rsa:2048 \
  -keyout /etc/nginx/ssl/securevault.key \
  -out /etc/nginx/ssl/securevault.crt \
  -subj "/C=PK/ST=Islamabad/L=Islamabad/O=SecureVault Micro-Finance/CN=192.168.56.10"
sudo chmod 600 /etc/nginx/ssl/securevault.key
```

Create `/etc/nginx/sites-available/securevault`:

```nginx
server {
    listen 80;
    server_name 192.168.56.10;
    return 301 https://$host$request_uri;
}

server {
    listen 443 ssl;
    server_name 192.168.56.10;

    ssl_certificate     /etc/nginx/ssl/securevault.crt;
    ssl_certificate_key /etc/nginx/ssl/securevault.key;
    ssl_protocols       TLSv1.3 TLSv1.2;
    ssl_prefer_server_ciphers on;

    add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;
    add_header X-Frame-Options "DENY" always;
    add_header X-Content-Type-Options "nosniff" always;

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto https;
    }
}
```

Enable and reload Nginx:

```bash
sudo ln -sf /etc/nginx/sites-available/securevault /etc/nginx/sites-enabled/
sudo rm -f /etc/nginx/sites-enabled/default
sudo nginx -t && sudo systemctl reload nginx
```

### **Step 3: OS Hardening & UFW Default-Deny Firewall (Task 5\)**

1. **SSH Hardening** (`/etc/ssh/sshd_config`): Set `PermitRootLogin no`, `MaxAuthTries 3`, then `sudo systemctl restart ssh`.  
2. **UFW Firewall Policy** (Only allow HTTPS from LAN and SSH from the admin workstation; block direct access to ports 3000 and 5432):

```
sudo ufw default deny incoming
sudo ufw default allow outgoing
sudo ufw allow 443/tcp comment 'SecureVault HTTPS'
sudo ufw allow 80/tcp comment 'HTTP redirect to HTTPS'
sudo ufw allow from 192.168.56.20 to any port 22 proto tcp comment 'Admin SSH only'
sudo ufw logging high
sudo ufw enable
sudo ufw status numbered
```

3. **Install ARP Spoofing Detector (`arpwatch`) & Brute-Force Guard (`fail2ban`):**

```bash
sudo apt install -y arpwatch fail2ban
sudo systemctl enable --now fail2ban
```

4. **Workstation Hardening (VM 2 — Loan Officer / Customer PC):** Run the workstation under a standard non-root user account, enable UFW default-deny incoming (`sudo ufw default deny incoming && sudo ufw enable`), keep browser/OS packages updated, and verify no unnecessary listening ports remain open (`ss -tulnp`).

*(Capture a screenshot of `sudo ufw status numbered` for the Design Note and slides.)*

## **4.3 Exploits to Run & Exact Tools to Use (Huda's Attack Playbook)**

Run these **4 controlled tests** from **VM 3 (Kali Linux)** against **VM 1 (`192.168.56.10`)** and **VM 2 (`192.168.56.20`)**. Every tool listed below comes pre-installed on Kali Linux (or installs in one command).

### **Exploit 1 (Primary Required — Task 5): ARP Spoofing \+ Man-in-the-Middle Packet Sniffing**

* **Goal:** Prove that SecureVault detects LAN ARP spoofing in real time AND that intercepted login/customer traffic stays completely encrypted in transit.  
* **Apps Used:**  
  * **Ettercap Graphical (`ettercap -G`)** *(recommended — easiest GUI)* OR **Bettercap** *(CLI alternative)* on Kali (VM 3\)  
  * **Wireshark** (GUI) on Kali (VM 3\)  
  * **arpwatch** on Ubuntu Server (VM 1\)  
* **Step-by-Step Execution:**  
  1. **Start Detection on VM 1 (Server):** Open a terminal and run `arpwatch` in debug/live-alert mode on your LAN interface (check interface name with `ip a`, usually `eth0` or `enp0s3`):

```
sudo arpwatch -d -i enp0s3
```

  2. **Start Packet Capture on VM 3 (Kali):** Open **Wireshark**, select `eth0`, and enter display filter: `ip.addr == 192.168.56.10`.  
  3. **Launch ARP Spoofing on VM 3 (Kali):**  
     * *Option A — Ettercap GUI (Easiest):*  
       * Run `sudo ettercap -G`.  
       * Select interface `eth0` and click the checkmark to start.  
       * Click the magnifying glass (**Scan for hosts**), then open **Hosts List**.  
       * Select `192.168.56.10` \-\> click **Add to Target 1**.  
       * Select `192.168.56.20` \-\> click **Add to Target 2**.  
       * Open the **MITM Menu** (globe icon) \-\> **ARP poisoning...** \-\> check **"Sniff remote connections"** \-\> click **OK**.  
     * *Option B — Bettercap CLI:*

```
sudo bettercap -iface eth0
set arp.spoof.fullduplex true
set arp.spoof.internal true
set arp.spoof.targets 192.168.56.10,192.168.56.20
arp.spoof on
```

  4. **Simulate Victim Activity on VM 2 (Workstation):** Open browser \-\> go to `https://192.168.56.10` \-\> accept the self-signed lab cert \-\> log in as a Loan Officer and open a customer record.  
* **Evidence to Screenshot for Report & Live Demo:**  
  1. **VM 1 (`arpwatch`) terminal** showing immediate `changed ethernet address` / `flip flop` alerts identifying Kali's MAC address spoofing VM 2's IP.  
  2. **VM 3 (Wireshark)** showing intercepted `TLSv1.3 Application Data` packets where login passwords and CNIC/income data are unreadable ciphertext.

### **Exploit 2 (Firewall Verification — Task 5): Port Scan & Blocked Direct-Access Probe**

* **Goal:** Prove that UFW hides internal services (Next.js port 3000, PostgreSQL port 5432, and SSH port 22 from untrusted IPs) and logs unauthorized probes.  
* **App Used:** **Nmap** on Kali (VM 3\)  
* **Commands on Kali (VM 3):**

```
sudo nmap -sS -sV -p 22,80,443,3000,5432 192.168.56.10
```

* **Check Logs on Ubuntu Server (VM 1):**

```
sudo tail -n 20 /var/log/ufw.log
```

* **Evidence to Screenshot:**  
  1. Nmap output showing ONLY `80/tcp` (redirect) and `443/tcp` (HTTPS) open, while `22`, `3000`, and `5432` are `filtered`.  
  2. `/var/log/ufw.log` showing `[UFW BLOCK]` alerts recording Kali's IP (`192.168.56.30`).

### **Exploit 3 (App/Session Tampering Verification — Easy Visual Demo): Cookie Modification**

* **Goal:** Demonstrate the required adverse condition (modified cookie) handled gracefully.  
* **App Used:** **Firefox/Chrome DevTools (F12)** or **Burp Suite Community Edition** on VM 2/VM 3\.  
* **Steps:**  
  1. Log in on VM 2 at `https://192.168.56.10`.  
  2. Press `F12` \-\> **Application / Storage** \-\> **Cookies** \-\> locate the SecureVault session cookie.  
  3. Change any single character in the cookie value and refresh the page.  
* **Evidence to Screenshot:** App immediately rejects the request (`401 Unauthorized` / redirects to Login) and the Auditor/IT Ops portal displays a new `TAMPER_ALERT` entry.

### **Exploit 4 (Human-Layer Defence — Task 6): Consented Internal Phishing Awareness Exercise**

* **Goal:** Test human susceptibility to social engineering safely and ethically against **consenting teammates only** (Adil, Huda, Arwa — NEVER outside people or real organizations).  
* **Apps Used (Choose One):**  
  * **Option A — Gophish (Recommended, looks great in reports & slides):**  
    1. Download the free Gophish binary (or Docker image `gophish/gophish`) on Kali or a laptop (`https://getgophish.com`).  
    2. Start Gophish and open the admin UI at `https://127.0.0.1:3333`.  
    3. Create a **Landing Page** mimicking the SecureVault login screen, with an educational banner upon click: *"SIMULATION ONLY — Do not enter any real personal password. This is part of the CSC232 SecureVault Phishing Exercise."*  
    4. Create an **Email Template** (e.g., Subject: `URGENT: SecureVault Loan Portal MFA Reset Required Before 5:00 PM`, Sender display: `SecureVault IT Support`).  
    5. Add ONLY the consenting teammates' test email addresses as a **Group** and launch the campaign via a test SMTP profile (e.g., Mailtrap / local SMTP / Gmail App Password).  
    6. Export the Gophish timeline screenshot (Sent \-\> Opened \-\> Clicked \-\> Submitted/Reported).  
  * **Option B — Controlled Manual Email Simulation (Simpler Fallback):**  
    1. Obtain signed/WhatsApp written consent from all teammates first.  
    2. Send a crafted pretext email from a disposable/test account to teammates linking to a harmless local HTML awareness page hosted on VM 1/VM 3\.  
    3. Manually log timestamps of who opened, who noticed the red flags (spoofed domain, urgency, HTTP/IP link), and who clicked.  
* **Mandatory Ethics Rule:** Save screenshots of written team consent obtained **before** sending the phishing email. Include these directly in the Phishing-Exercise Report.

# **5\. PART 3 — Huda & Arwa's Scope: Written Deliverables & Presentation Blueprint**

## **5.1 Deliverable 1: Design Note (2–4 Pages)**

Structure the Design Note into these exact 8 sections so it hits every grading criterion cleanly:

1. **System Architecture & Stakeholder Alignment** — Brief overview of SecureVault (500 customers, 3-machine office network) and how the design balances Loan Officers, Customers, Auditors, and IT Ops.  
2. **Authentication & Credential Security** — Explain Argon2id parameters, TOTP MFA for staff, 5-attempt lockout, and why SHA-256 / bcrypt / SMS OTP were rejected.  
3. **Data Protection & Cryptographic Choices** — Explain AES-256-GCM (at rest), TLS 1.3 (in transit), and why **one algorithm was not used everywhere** (hashing vs. symmetric vs. asymmetric serve fundamentally different security goals). Include a clean **Symmetric vs. Asymmetric** comparison table showing exactly where each is used.  
4. **Integrity & Session Security** — Explain Ed25519 signed loan decisions, SHA-256 hash-chained audit logs, and HMAC-SHA256 cookies. Explicitly contrast **preventing unauthorized access (RBAC \+ Auth)** vs. **detecting tampering (Signatures \+ Hash Chains)** and why both are essential (defense in depth against compromised insiders or direct DB manipulation).  
5. **Access Control Model** — Explain RBAC \+ ownership scoping mapped to the four stakeholder groups; explain why pure DAC and pure MAC were rejected.  
6. **Network & Endpoint Defence** — Include the 3-VM network diagram, UFW default-deny rules, SSH hardening, and `arpwatch` detection setup.  
7. **Evaluation of the 5 Mandatory Trade-Offs** — Explicitly reason through each:  
   * *Security vs. Usability:* Staff authenticate with TOTP MFA once per 8-hour shift (not on every loan click); customers get fast password login \+ lockout without forced hardware tokens.  
   * *Confidentiality vs. Auditability:* Customer PII is AES-256-GCM encrypted in Postgres; Auditors view loan decisions, cryptographic verification statuses, and masked CNICs (`****-1234`), while any justified full PII inspection is itself logged in the immutable audit chain.  
   * *Performance vs. Strength of Cryptography:* Argon2id tuned to \~200–350 ms per login on modest VM hardware (negligible for 500 users, devastating to offline crackers); AES-256-GCM and Ed25519 run in sub-millisecond time even on a 2-vCPU VM.  
   * *Detection vs. False Alarms:* `arpwatch` alerts on MAC-IP flip-flops (low noise on a static 3-machine office LAN, unlike alerting on every normal TCP connection); UFW logs dropped packets on closed ports; account lockout triggers at 5 failed logins (not 1, avoiding typo lockouts).  
   * *Realism vs. Safety in Phishing:* Used realistic internal IT pretext (MFA reset urgency) to generate genuine behavioral observations, strictly scoped to consenting teammates on a non-credential-harvesting dummy page.  
8. **Deliberately Accepted Risks (Out of Scope for v1)** — Explicitly state what we chose *not* to defend against yet and why it is acceptable at seed stage:  
   * *Volumetric ISP-level DDoS attacks:* Mitigated later via cloud WAF/CDN when scaling beyond an internal office network.  
   * *Dedicated Hardware Security Modules (HSMs) / Physical Server Theft:* Over-budget for a 3-machine seed-stage office; compensated for now by root-only key permissions (`chmod 600`) and full-disk encryption recommendations.  
   * *Zero-day OS/Browser Kernel Exploits:* Managed via routine OS patching rather than custom EDR tooling.

## **5.2 Deliverable 2: Top 3 Threat & Mitigation Table**

Use this tailored table directly in both the Design Note and Presentation Slides:

| \# | Threat Specific to SecureVault | Target Asset / Stakeholder | Likelihood / Impact | Implemented Mitigation |
| :---- | :---- | :---- | :---- | :---- |
| **1** | **Credential Theft & Phishing of Loan Officer Accounts** (attacker tricks a Loan Officer via fake IT email to steal login credentials and approve fraudulent loans) | Staff credentials & Loan funds (Loan Officers / Customers) | **High / Critical** | Argon2id password hashing \+ mandatory TOTP MFA for staff \+ 5-attempt lockout \+ internal phishing awareness training & email red-flag playbook |
| **2** | **Insider Tampering or Unauthorized Access to Customer PII & Loan Decisions** (compromised staff member or DB attacker alters an approved loan amount or reads customer CNIC/income directly from PostgreSQL) | Customer PII & Loan integrity (Customers / Compliance Auditors) | **Medium / Critical** | Strict RBAC with object ownership \+ AES-256-GCM field-level encryption (keys outside DB) \+ Ed25519 digital signatures on loan decisions \+ SHA-256 hash-chained audit logs |
| **3** | **LAN Man-in-the-Middle (ARP Spoofing & Packet Sniffing)** (rogue device on the office network intercepts traffic between Loan Officer workstations and the server to harvest session cookies or customer data) | Traffic in transit & Session cookies (IT Ops / Customers) | **Medium / High** | Enforced TLS 1.3 via Nginx reverse proxy \+ HSTS \+ `Secure/HttpOnly` HMAC-signed cookies \+ UFW default-deny firewall \+ real-time `arpwatch` ARP anomaly alerting |

## **5.3 Deliverable 3: Short Phishing-Exercise Report (1 Page)**

Include these 5 subsections:

1. **Exercise Scope & Ethics Statement** (Target audience: consenting team members only; zero external impact; no real credentials captured).  
2. **Proof of Consent** (Screenshots/timestamps of teammate consent before campaign launch).  
3. **Phishing Pretext & Artifacts** (Screenshot of the email sent \+ Gophish/landing page red flags intentionally planted, such as mismatched sender domain, urgent deadline, and raw IP/unusual URL).  
4. **Results & Observations** (Table showing emails sent, opened, clicked, reported, and key behavioral takeaways).  
5. **Recommended Countermeasures for SecureVault** (SPF/DKIM/DMARC email authentication, external-sender warning banners, mandatory TOTP/FIDO2 MFA, "Report Phish" workflow, and quarterly micro-drills).  
   

# **6\. Remote Sync & Handoff Timeline**

1. **Milestone 1 (Day 1–2):**  
   * **Adil:** Initializes Next.js \+ Prisma \+ Docker repo, builds auth, AES-256-GCM crypto module, Ed25519 signing, and RBAC routes.  
   * **Huda:** Sets up the 3 VirtualBox VMs (`192.168.56.10`, `.20`, `.30`), configures static IPs, Nginx TLS cert, UFW firewall, and installs `arpwatch` \+ Kali tools.  
   * **Arwa:** Collects team phishing consent screenshots, drafts Design Note skeleton & Threat Table using Sections 3 and 5 of this spec.  
2. **Milestone 2 (Handoff — Mid-Project):**  
   * **Adil** delivers the finished Dockerized repo \+ `.env.example` \+ seed accounts to **Huda**.  
   * **Huda** runs `docker compose up -d --build` on VM 1 behind Nginx HTTPS, executes Exploits 1–3, and sends all terminal/Wireshark/Nmap/arpwatch screenshots to **Arwa**.  
   * **Arwa** runs the consented phishing test and finalizes the Phishing Report.  
3. **Milestone 3 (Final Polish & Dry Run):**  
   * **Arwa** finishes the 2–4 page Design Note and Presentation Slides using Huda's screenshots and Adil's final crypto configs.  
   * All three run one 10-minute mock live demo \+ Q\&A rehearsal so everyone can confidently defend every trade-off in front of the instructor and cluster head.

