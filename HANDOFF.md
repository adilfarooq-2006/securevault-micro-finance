# SecureVault Micro-Finance — Team Setup & Exploit Testing Guide

This guide explains how to run **Adil's** SecureVault web application on your machine, where the app and database viewer run, and how to test every security exploit against it.

---

## 1. Prerequisites

### To Run the App & App-Level Security Tests Locally
* **Git** — to clone/pull the project.
* **Docker & Docker Compose** (`docker compose version`) — runs the database, Next.js web app, and Prisma Studio together.
* **Web Browser** — Chrome or Firefox (with `F12` DevTools).
* **Authenticator App on Your Phone** — Google Authenticator, Aegis, or Authy (used to scan the QR code when signing in as staff).
* **Node.js v22+ & npm** *(optional)* — only needed if you want to generate your own `.env` keys instead of using Adil's `.env`, or run the automated CLI test scripts.

### Additional Tools for the 3-VM Network & Phishing Lab (Tasks 2 [in transit], 5, 6)
* **Oracle VirtualBox** with 3 VMs on the same Host-Only / Internal network:
  * **VM 1 (`192.168.56.10`):** Ubuntu Server (Docker, Nginx, OpenSSL, UFW, `arpwatch`, `fail2ban`)
  * **VM 2 (`192.168.56.20`):** Workstation PC (Firefox/Chrome, standard non-root user, UFW enabled)
  * **VM 3 (`192.168.56.30`):** Kali Linux (Ettercap or Bettercap, Wireshark, Nmap, Gophish)
* **Written Teammate Consent** *(mandatory before Task 6 phishing test)* — screenshot of consent from everyone participating.

---

## 2. How to Start the App & What Runs Where

### Start in 2 Minutes

Choose **Option A** (easiest — use the `.env` file Adil shares with you privately) or **Option B** (generate fresh keys yourself):

```bash
# Option A (Easiest): Put the .env file Adil shared into the project folder, then run:
chmod 600 .env

# Option B (Generate fresh keys yourself — requires Node.js):
# npm install
# npx tsx scripts/generate-keys.ts --write
# chmod 600 .env

# Start PostgreSQL + Next.js App + Prisma Studio all together:
docker compose up -d --build
```

Wait ~10–15 seconds on the first start so the database can initialize and seed the demo accounts automatically.

### Where Everything Runs

| Service | URL / Address | What It Is |
| :--- | :--- | :--- |
| **SecureVault Web App (Next.js)** | **`http://127.0.0.1:3000`** | The main web application (login, customer, loan officer, auditor, and IT ops dashboards). |
| **Database Viewer (Prisma Studio)** | **`http://127.0.0.1:5555`** | Visual database browser that starts automatically with `docker compose up -d`. |
| **PostgreSQL 17 Database** | *Internal Docker network only* | Runs privately inside Docker with **no public port**. External machines cannot connect to it directly. |

> **Important:** Do **not** run `npx prisma studio` manually in your terminal — it cannot reach the private Docker database and will show a schema metadata error. Just run `docker compose up -d` and open **`http://127.0.0.1:5555`** directly in your browser.

### How to See Encrypted Customer Data at Rest
1. Open Prisma Studio at **`http://127.0.0.1:5555`**.
2. Click the **`CustomerProfile`** table.
3. You will see that CNICs, monthly incomes, bank accounts, and repayment histories are stored as scrambled encrypted strings (only `cnicLast4` is kept for masked display). Even someone with full database access cannot read customer PII.

---

## 3. Demo Login Accounts & Role Powers

| Role | Email | Password | Portal & Login | What This User Can Do (and Where to Use Them) |
| :--- | :--- | :--- | :--- | :--- |
| **Customer 1** | `customer@securevault.com` | `SecureCustomer!2026` | `/customer` · Password (`1h` session) | View/edit **only their own** encrypted profile (CNIC, income, bank account), apply for loans, and track their own loan status. Blocked (`403`) from seeing other customers or any staff portal. Use for normal borrower flows, **Exploit 1** (cookie tampering), and **Exploit 2** (role escalation / IDOR). |
| **Customer 2** | `customer2@securevault.com` | `SecureCustomer!2026` | `/customer` · Password (`1h` session) | Separate borrower account (own profile & loans only). Use as the target account for **IDOR testing** (trying to read Customer 2's profile while logged in as Customer 1) and **Exploit 4** (5 wrong passwords to trigger brute-force lockout). |
| **Loan Officer** | `officer@securevault.com` | `SecureOfficer!2026` | `/officer` · **TOTP MFA** (`8h` shift) | View **decrypted customer PII** (CNIC, income, bank account, repayment history — logged to audit trail), review pending loans, and **Approve & sign** / **Reject** loans using Ed25519 digital signatures (compulsory decision note required). Cannot view audit logs, unlock accounts, or alter/restore already-signed loans. Use for approving loans, verifying signatures, and testing staff MFA. |
| **Compliance Auditor** | `auditor@securevault.com` | `SecureAuditor!2026` | `/auditor` · **TOTP MFA** (`8h` shift) | **Strictly read-only watchdog.** Can verify Ed25519 signatures on loans (**Verify integrity**), verify the full SHA-256 + Ed25519 audit log hash chain (**Verify chain**), inspect all audit events, and view customers with **masked PII** (`****-1234`) — unmasking full PII requires typing a mandatory compliance reason (logged as `AUDITOR_PII_UNMASKED`). Cannot approve loans, unlock users, or modify/restore database rows. Use to detect tampering in **Exploit 3** and inspect `TAMPER_ALERT` / `ACCESS_DENIED` logs. |
| **IT Operations** | `itops@securevault.com` | `SecureItOps!2026` | `/admin` · **TOTP MFA** (`8h` shift) | System health & security operations with **zero customer PII access** (blocked `403` from customer PII). Can view **Security Events** (`LOGIN_FAILED`, `ACCOUNT_LOCKED`, `TAMPER_ALERT`, `VIEWED_TAMPER_ALERT`, `TAMPER_RESOLVED`, `ACCESS_DENIED`), **Unlock** brute-force locked accounts, and use **Tamper Recovery** to restore tampered loan records strictly back to their verified signed audit snapshot. Cannot approve loans or read customer financial records. Use for **Exploit 3** (Tamper Recovery) and **Exploit 4** (Unlock). |

* **First-Time Staff Login:** On the first login as Loan Officer, Auditor, or IT Ops, scan the QR code with your phone's Authenticator app and enter the 6-digit code. Once confirmed, QR enrollment is permanently locked for that account.
* **Loan Decisions:** When a Loan Officer approves (**Approve & sign**) or rejects a loan, a decision note is compulsory and is sealed inside the digital signature. Once signed, a loan cannot be re-decided.

---

## 4. App-Level Exploits & Security Tests (`http://127.0.0.1:3000`)

Run these four tests right in your browser to prove the application defends against tampering, unauthorized access, and brute-force attacks.

### Exploit 1 — Modify Session Cookie (`TAMPER_ALERT`)
1. Open **`http://127.0.0.1:3000/login`** and sign in as `customer@securevault.com`.
2. Open Browser DevTools (**`F12`**) → **Application** (Chrome) or **Storage** (Firefox) → **Cookies** → click **`sv_session`**.
3. Change **any 1 character** in the cookie value and refresh the page (**`F5`**).
4. **Expected Result:** You are immediately logged out and redirected to `/login` with a red **"Session integrity check failed"** banner, and a `TAMPER_ALERT` event is recorded for the Auditor and IT Ops.

### Exploit 2 — Unauthorized Role Access & IDOR (`ACCESS_DENIED`)
1. Sign in as `customer@securevault.com`.
2. In the browser address bar, try navigating to **`/officer`**, **`/auditor`**, or **`/admin`**.
3. **Expected Result:** Every restricted page is blocked with **`403 · Access Restricted`** (`/unauthorized`), and an `ACCESS_DENIED` entry is appended to the audit log.
4. *(Optional API check in `F12` Console while signed in as `customer@securevault.com`:)*
   ```js
   // Try listing all customers or approving a loan -> both must return 403 Forbidden
   fetch("/api/customers").then(r => console.log("Customers:", r.status));
   ```
   Also, IT Ops (`itops@securevault.com`) cannot view customer PII (`GET /api/customers` → `403`), and neither the Auditor nor the Loan Officer can overwrite signed loan records (`403`).

### Exploit 3 — Direct Database Tampering & IT Ops Recovery (`VIEWED_TAMPER_ALERT` → `TAMPER_RESOLVED`)
1. Open Prisma Studio at **`http://127.0.0.1:5555`** and click the **`LoanApplication`** table.
2. Find the **`APPROVED`** loan with `requestedAmount` = **`50000`**, change `50000` to **`500000`**, and click **Save 1 change**.
3. Sign in to SecureVault as **Compliance Auditor** (`auditor@securevault.com` + TOTP) → **Loan Integrity** tab → click **Verify integrity** on that loan.
4. **Expected Detection:** The app immediately flags **`Tampering detected`**, shows the exact mismatch (`requestedAmount: 50000 → 500000`), and logs **`VIEWED_TAMPER_ALERT`** (clearly showing the Auditor detected external tampering). You can also click **Verify chain** to confirm the audit log chain itself is intact.
5. **Restore Without Writing SQL:** Sign in as **IT Operations** (`itops@securevault.com` + TOTP) → open the **Tamper Recovery** tab on `/admin` (notice no customer PII is visible) → click **Restore verified snapshot** → type a short resolution note (at least 10 characters) → click **Confirm restore**.
6. **Verify Resolution:** The server verifies the signed audit snapshot, restores `50000`, and logs **`TAMPER_RESOLVED`**. Back in the **Auditor** portal, clicking **Verify integrity** now shows **`Signature valid`**.

### Exploit 4 — Brute-Force Login Lockout & IT Ops Unlock (`ACCOUNT_LOCKED`)
1. On `/login`, enter **5 wrong passwords** for `customer2@securevault.com`.
2. **Expected Result:** On the 5th attempt, the account locks for 15 minutes (`423 Locked`). Even entering the **correct** password (`SecureCustomer!2026`) is blocked while locked.
3. Sign in as **IT Operations** (`itops@securevault.com` + TOTP) → view `ACCOUNT_LOCKED` under **Security Events** (zero customer PII exposed) → go to **Accounts** → click **Unlock** next to `customer2@securevault.com`. The customer can now log in again.

*(Optional automated verification if Node.js is installed: `npm run crypto:demo` runs the 6-step cryptography proof, and `npm run test:security` runs all 9 live security checks automatically.)*

---

## 5. Network Lab & Phishing Exploits (3-VM Setup — Tasks 2 [in transit], 5, 6)

When testing on the 3-VM VirtualBox lab, first set up **VM 1 (`192.168.56.10`)** with Nginx HTTPS (`:443` → `127.0.0.1:3000`), UFW firewall, SSH hardening, `arpwatch`, and `fail2ban` by following [README.md §4.2](README.md#L241-L331).

### Network Test 1 — ARP Spoofing & Packet Sniffing (Ettercap / Bettercap + Wireshark + `arpwatch`)
1. **On VM 1 (Server):** Start ARP anomaly detection on your LAN interface (check interface name via `ip a`, e.g., `enp0s8`):
   ```bash
   sudo arpwatch -d -i enp0s8
   ```
2. **On VM 3 (Kali `192.168.56.30`):** Open **Wireshark** with filter `ip.addr == 192.168.56.10`, then start ARP poisoning between `192.168.56.10` and `192.168.56.20` using **Ettercap (`sudo ettercap -G`)** or **Bettercap**:
   ```bash
   sudo bettercap -iface eth0
   set arp.spoof.fullduplex true
   set arp.spoof.internal true
   set arp.spoof.targets 192.168.56.10,192.168.56.20
   arp.spoof on
   ```
3. **On VM 2 (Workstation `192.168.56.20`):** Open `https://192.168.56.10`, accept the lab certificate, sign in as `officer@securevault.com` + TOTP, and open **Customer Records**.
4. **Expected Result (Take Screenshots):**
   * **VM 1 (`arpwatch`):** Immediately flags `changed ethernet address` / `flip flop` showing Kali's MAC address.
   * **VM 3 (Wireshark):** Shows only encrypted **`TLSv1.3 Application Data`** — zero passwords, cookies, or customer PII visible.

### Network Test 2 — Nmap Port Scan & Direct Port Bypass Probe
1. **On VM 3 (Kali `192.168.56.30`):** Scan VM 1 and try reaching internal ports directly:
   ```bash
   sudo nmap -sS -sV -p 22,80,443,3000,5432,5555 192.168.56.10
   curl -vk --connect-timeout 3 http://192.168.56.10:3000 || true
   curl -vk --connect-timeout 3 http://192.168.56.10:5555 || true
   ```
2. **On VM 1 (Server):** Check firewall logs:
   ```bash
   sudo tail -n 25 /var/log/ufw.log
   ```
3. **Expected Result (Take Screenshots):** Only ports **`80`** (HTTPS redirect) and **`443`** (Nginx TLS) are open; **`22`**, **`3000`**, **`5432`**, and **`5555`** are `filtered`/unreachable and logged as `[UFW BLOCK]` from `192.168.56.30`.

### Human-Layer Test 3 — Consented Internal Phishing Exercise (Task 6)
1. Collect **written consent screenshots** from participating teammates *before* sending anything (never target outsiders or real credentials).
2. Send a realistic simulated MFA-reset email using **Gophish** (or controlled manual email) pointing to a harmless landing page stating: *"SIMULATION ONLY — Do not enter any real password."*
3. Record Sent / Opened / Clicked / Reported results and intentional red flags for the 1-page report (see [README.md §5.3](README.md#L455-L463)).

---

## 6. Resetting Demo Data Cleanly

To wipe the database and start fresh (for example, after running `npm run test:security` or testing lockouts, so staff TOTP QR codes can be scanned fresh in the live demo):

```bash
docker compose down -v && docker compose up -d
```

---

## 7. Security Guarantee & Reporting Any Bug or Loophole

> **Zero-Loophole Standard:**  
> None of the exploits above should succeed or expose any loophole. Unauthorized requests must be blocked (`401`/`403`/`423`), database tampering must be detected and cleanly restored, LAN traffic must remain encrypted under TLS 1.3, internal ports (`3000`, `5432`, `5555`) must stay unreachable from the network, and the app must keep running without crashing. The whole goal of our terminal project is a **rock-solid** application.
>
> **If ANY exploit bypasses a control, leaks customer PII, breaks Prisma Studio or tamper recovery, or causes an error/crash, report it to Adil immediately:**
> 1. Note the exact steps, URL, or command you ran.
> 2. Take a screenshot of the browser / terminal output.
> 3. Grab the recent app logs: `docker compose logs --tail=100 app` *(never share `.env` secrets publicly)*.
> 4. Send them to **Adil** right away so he can fix the issue and push an update.
