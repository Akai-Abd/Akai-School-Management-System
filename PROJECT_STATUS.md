# Akai School Management System — Project Status

**Last Verified:** 2026-12-09
**Baseline PRD:** [Akai-School-Management-System Production.md](Akai-School-Management-System%20Production.md) (v3.0)
**Readiness Tracker:** [docs/production-readiness.md](docs/production-readiness.md)

---

## 1. Project Overview

**Akai School Management System** is a multi-tenant modular monolith designed to operate in two modes from a single codebase (`APP_MODE`):

- **`standalone`:** Self-hosted school ERP with first-run browser/CLI school & administrator provisioning.
- **`saas`:** Multi-tenant SaaS storefront, customer billing/licensing portal, WhatsApp-assisted ECDSA P-256 license engine, and a dedicated Super Admin Console.

Akai enforces a strict **zero payment gateway** policy (`npm run check:no-gateway`): both SaaS subscriptions (Direct UPI / bank transfer + UTR verification) and school student fees (staff-entered offline receipts) record payments completed outside the product.

---

## 2. Technology Stack

| Layer | Implemented Stack |
| :--- | :--- |
| **Language & Runtime** | Node.js `>=22`, TypeScript `5.9.3` (strict mode + `noUncheckedIndexedAccess` + `exactOptionalPropertyTypes`) |
| **School Web & Portal (`@akai/web`)** | React `18.3.1`, Vite `7.0.0`, Bootstrap `5.3.3`, Bootstrap Icons `1.11.3` |
| **Super Admin UI (`@akai/saas-admin`)** | React `18.3.1`, Vite `7.0.0`, Bootstrap `5.3.3`, Bootstrap Icons `1.11.3` |
| **Backend API (`@akai/api`)** | Express `4.21.2`, Zod `3.25.76`, Argon2 (`argon2` `0.41.1`), `express-session`, `connect-redis`, `helmet`, `cors`, `express-rate-limit`, `pino` / `pino-http`, `nodemailer` |
| **Shared Contracts (`@akai/contracts`)** | Zod `3.25.76` validation schemas, phone/installation ID normalizers, GST/coupon calculators |
| **Database & Cache** | PostgreSQL 16 (Prisma `6.19.0` ORM, 33 models, 5 SQL migrations with RLS), Redis 7 (`ioredis` `5.4.2`) |
| **Cloud Cron** | Cloudflare Worker (`infra/cloudflare-cron`) invoking `POST /api/v1/internal/cron/run` |
| **Testing** | Node native test runner (`node --import tsx --test`) with unit and live DB/Redis integration tests |

---

## 3. Current Folder Structure

```text
.
├── apps/
│   ├── api/                 # Express 4 API, auth/RBAC, RLS tenant helpers, SaaS/WhatsApp/license services, tests
│   ├── web/                 # School ERP dashboard, public SaaS site, and Customer Portal (port 5173)
│   └── saas-admin/          # Super Admin SaaS console (port 5174)
├── packages/
│   └── contracts/           # Shared Zod schemas and billing/validation helpers (@akai/contracts)
├── prisma/
│   ├── schema.prisma        # 33 models across School ERP and SaaS Licensing
│   └── migrations/          # 0001_initial through 0005_saas_whatsapp_licensing
├── infra/
│   └── cloudflare-cron/     # Cloudflare Worker scheduled trigger
├── docker/postgres/init/    # Local non-superuser PostgreSQL role bootstrap (akai_app)
├── docs/
│   └── production-readiness.md
├── scripts/
│   ├── check-no-gateway.mjs
│   └── create-initial-migration.sh
├── Akai-School-Management-System Production.md
├── PROJECT_STATUS.md
├── README.md
├── compose.yaml
└── render.yaml
```

---

## 4. Architecture Overview

- **Monorepo Workspaces:** `packages/contracts`, `apps/api`, `apps/web`, and `apps/saas-admin` managed with npm workspaces.
- **API & Static Hosting (`apps/api`):** Mounts all JSON endpoints under `/api/v1` and serves built `apps/web/dist` assets as a fallback SPA in production/Render. `apps/saas-admin` deploys independently as a static site (`VITE_API_BASE`).
- **Tenant Isolation:** Every school-scoped route runs inside `forTenant(schoolId, ...)` (`apps/api/src/db.ts`), setting `app.current_school_id` for PostgreSQL Row-Level Security (`NOBYPASSRLS` application role).
- **Authentication & Security:** Redis-backed `akai.sid` cookies (`HttpOnly`, configurable `SameSite`), 30-minute idle / 12-hour absolute timeout, `X-CSRF-Token` (`timingSafeEqual`) + strict `Origin` allowlist for browser mutations, Argon2id password hashing, and append-only database triggers on `AuditLog` and `FinancialEvent`.
- **Background Jobs:** `runExpiryAndRetryPass` (`apps/api/src/saas/scheduler.ts`) runs on an in-process 5-minute interval and via `POST /api/v1/internal/cron/run` (`Bearer CRON_SECRET`), triggered externally by `infra/cloudflare-cron`.

---

## 5. Implemented Features

### Core Security, Auth & Multi-Tenancy
- First-time school + `school_admin` setup (`GET|POST /api/v1/auth/setup` and `npm run setup:school`), permanently locked after first school/user creation.
- Dedicated Super Admin setup & login (`GET|POST /api/v1/auth/super-admin-setup`, `POST /api/v1/auth/super-admin-login`), isolated from school memberships (`requirePlatformAdmin`).
- Multi-school login selection & runtime school switching (`POST /api/v1/auth/switch-school`).
- Single-use SHA-256 30-minute password reset flow with TLS SMTP (`POST /api/v1/auth/password-reset/request`, `POST /api/v1/auth/password-reset/complete`).
- Live health & readiness probes (`GET /api/v1/healthz`, `GET /api/v1/readyz`).

### School ERP (`apps/web` + `apps/api`)
- **Overview Dashboard:** Active student counts, timezone-aware daily attendance %, today's offline fee totals (role-gated to `school_admin`/`accountant`), class counts, and upcoming events.
- **Students & CSV Import/Export:** Paginated search, admission creation (`school_admin`), CSV template generation, bulk CSV import (2 MB / 2,000-row client guard + formula-injection escaping).
- **Academics & Attendance:** Class/section creation, section roster lookup, and PostgreSQL `jsonb_to_recordset` bulk attendance upsert.
- **Offline Fee Desk:** Paginated invoice list + outstanding totals, idempotent invoice creation (`Idempotency-Key`), idempotent offline payment recording (`cash`, `cheque`, `demand_draft`, `bank_transfer`, `upi`, `card_pos`), due-date allocation, surplus `StudentCredit`, and `DocumentSequence` numbering.
- **School Settings & Reports:** School profile, board, affiliation, academic year, working days, timezone, currency, invoice/receipt prefixes, and CSV summary export.
- **Demo Seeder:** Built-in sample data loader for students, attendance, fees, and workspace modules.

### SaaS Storefront, Licensing & Super Admin (`apps/web` + `apps/saas-admin` + `apps/api`)
- **Public Storefront & Customer Portal:** Plan catalog, coupon validation, customer registration, UPI order creation (`upi://pay?...` + `wa.me` links), UTR submission, printable tax invoice view, Installation ID submission, renewal/upgrade ordering, and license transfer requests.
- **Super Admin Console:** KPI dashboard, customer search & suspension, plan & coupon CRUD, UPI/bank billing configuration, UTR payment confirmation (auto-creating GST invoice + subscription + license when Installation ID is present), order refunds (with license revocation), manual/renewal/transfer/revocation license management, and platform audit logs.
- **Cryptographic Licensing:** ECDSA P-256 (`AKAI-LIC-`) payload signing & offline verification, key ring rotation (`LICENSE_ACTIVE_KID`, `LICENSE_PUBLIC_KEYS_JSON`), activation/validation/deactivation endpoints (`/api/v1/licenses/*`), and deactivation proofs (`AKAI-DEACT-` / `ARS-DEACT-`).
- **WhatsApp Integration:** Sandbox & Meta Cloud API outbound delivery, AES-256-GCM encrypted token storage, HMAC-SHA256 webhook verification, inbound Installation ID auto-issuance, inbound transfer requests, keyword replies (`STATUS`, `RENEW`, `HELP`), and automated expiry reminders + retry queue.

---

## 6. Partially Implemented Features

- **10 Generic Module Registers (`ModuleWorkspace.tsx` + `workspaces.ts`):** `Staff`, `Timetable`, `Examinations`, `Homework`, `Accounting`, `Library`, `Transport`, `Hostel`, `Messages`, and `Website` currently share a single JSON-backed `SchoolModuleRecord` CRUD model rather than dedicated PRD relational workflows (e.g., payroll slips, exam marks/report cards, library circulation, double-entry ledger, or live SMS/email notice dispatch).
- **Role Matrix:** `school_admin`, `teacher`, `accountant`, `librarian`, `customer`, `platform_admin`, and `super_admin` are active; `driver`, `parent`, and `student` exist in the `RoleCode` enum without dedicated portals.
- **License Plan Limits:** Plan limits/features are embedded in signed license payloads, while runtime quota enforcement (e.g., student caps or read-only grace mode) is not enforced across school routes.

---

## 7. Missing Features (vs. Production PRD v3.0)

- **Security & Auth Lifecycle:** TOTP MFA enrollment/enforcement, step-up MFA for sensitive actions, failed-login lockout/backoff, staff invite acceptance flow, active session management UI, and time-limited support access grants.
- **Finance & Documents:** Downloadable PDF fee receipts and SaaS GST invoice PDFs, fee refunds/maker-checker approvals, bounced cheque reversal, cash close/bank reconciliation, and payroll/statutory processing.
- **Privacy & DPDP Act 2023:** Private file storage (`local`/S3) + malware scanning, field-level PII encryption, guardian consent capture/withdrawal, data-subject export/erasure workflows, automated retention purging, and breach workflow.
- **Online Exams & Public Website:** M08 online examinations and M17 SSR public school websites with custom domains.
- **API & QA/Ops Evidence:** OpenAPI 3.1 spec, Playwright cross-browser E2E suite, k6 load testing, axe accessibility audit, Prometheus `/metrics` & alerting, backup/restore drills, and external penetration testing (`G1–G12`).

---

## 8. Important Dependencies & Integrations

- **Runtime Services:** PostgreSQL 16 (`DATABASE_URL` using non-superuser `akai_app` role for RLS) and Redis 7 (`REDIS_URL` for `connect-redis` sessions).
- **External Integrations (Optional in Dev / Required in Staging+):** TLS SMTP (`nodemailer`) for password reset emails; Meta WhatsApp Business Cloud API (`WHATSAPP_PROVIDER=meta`, `WHATSAPP_ENCRYPTION_KEY`); Cloudflare Cron Worker (`infra/cloudflare-cron`) calling `/api/v1/internal/cron/run`.
- **Workspace Packages:** `@akai/contracts` is built before `@akai/api`, `@akai/web`, and `@akai/saas-admin` (`npm run build:contracts`).

---

## 9. Changes Made During This Cleanup & Update

1. **Cleanup & Repo Hygiene:**
   - Removed accidental file `Untitled Document` and git-tracked `.wrangler/tmp/*.pid` files; added `.wrangler/` to `.gitignore`.
   - Removed empty unused directories `apps/api/src/middleware` and `apps/api/src/services`.
   - Fixed unused `req` parameter in `apps/api/src/routes/saas-customer.ts` so `tsc --noUnusedLocals --noUnusedParameters` passes across all workspaces.
   - Consolidated duplicated `formatRs` helpers in `apps/web/src/pages/CustomerPortal.tsx` and `apps/web/src/pages/PublicSite.tsx` into `formatPaise` in `apps/web/src/lib/format.ts`.
2. **Bug Fixes & Wiring Improvements:**
   - **Renewal & Upgrade Auto-Issuance (`apps/api/src/routes/saas-customer.ts`, `apps/api/src/saas/upi-billing.ts`):** Carried forward `installationId` from both `active` and `expired` prior licenses on renewal/upgrade/downgrade orders, ensured `confirmSaaSOrderPayment` resolves prior installation IDs and transitions missing-ID subscriptions to `awaiting_installation_id`, and treated `upgrade`/`downgrade` orders with `issueType: 'renewal'` so prior active licenses are superseded cleanly.
   - **Manual License Transfer Approval (`apps/api/src/routes/saas-super-admin.ts`):** Reused `computeTransferExpiry` from `license-crypto.ts`, deactivated active `LicenseActivation` records on the old license during admin approval, and recorded `license.transfer_approved` in `PlatformAuditLog`.
   - **Public Registration + Order Retry (`apps/web/src/pages/PublicSite.tsx`):** Preserved `accountCreated` state if `/api/v1/public/register` succeeds and `/api/v1/public/orders` fails, preventing `409 EMAIL_EXISTS` loops on retry.
3. **Tests & Documentation Sync:**
   - Added `formatPaise` unit test assertion in `apps/api/tests/unit.test.ts` and end-to-end transfer-approval & renewal-confirmation assertions in `apps/api/tests/integration.test.ts`.
   - Synced `docs/production-readiness.md`, added repository state pointer in `Akai-School-Management-System Production.md`, and created `PROJECT_STATUS.md`.

---

## 10. Known Issues & Limitations

- **No Standalone Lint Script:** There is no ESLint/Prettier configuration in `package.json`; static verification relies on strict TypeScript (`tsc`) and `check:no-gateway`.
- **Single-Process Scheduler:** Expiry reminders and WhatsApp retries run via `setInterval` in `apps/api/src/index.ts` or external Cloudflare cron HTTP triggers rather than an isolated BullMQ worker.
- **Open Launch Gates:** All 12 PRD launch gates (`G1–G12`) remain open; preview/development use only.

---

## 11. Testing & Build Results (Verified After Final Code Edits)

| Check | Command | Result |
| :--- | :--- | :--- |
| **Typecheck (all workspaces)** | `npm run typecheck` | **Passed** (exit 0) |
| **Unused Locals/Params Check** | `tsc --noEmit --noUnusedLocals --noUnusedParameters` (`api`, `web`, `saas-admin`) | **Passed** (0 errors) |
| **Production Build** | `npm run build` | **Passed** (`@akai/contracts`, `@akai/api`, `@akai/web` 322.28 kB JS, `@akai/saas-admin` 195.90 kB JS) |
| **No-Gateway Guard** | `npm run check:no-gateway` | **Passed** (`No payment gateway packages or paths found in application sources.`) |
| **Unit + Live Integration Tests** | `RUN_INTEGRATION_TESTS=1 npm test` | **Passed** (`19` tests, `19` passed, `0` failed, `0` skipped; live PostgreSQL 16 + Redis 7) |

---

## 12. Recommended Next Development Steps

1. **Security & Gate G2:** Implement TOTP MFA enrollment, recovery codes, privileged-role enforcement, failed-login backoff, and step-up checks for sensitive actions.
2. **Documents & Finance Correctness (Gate G5):** Add `pdfkit` fee receipts and SaaS GST tax invoice PDFs, plus fee refund maker-checker workflows.
3. **Domain Depth (MVP Boundary):** Upgrade `SchoolModuleRecord` workspaces (starting with `Staff`, `Timetable`, `Examinations`/report cards, `Homework`, and `Messages`) to dedicated relational tables and role-scoped portals (`teacher`, `parent`, `student`).
4. **Quality & Operations (Gates G1, G6–G11):** Add ESLint/Prettier CI checks, Playwright E2E suite, OpenAPI 3.1 generation, k6 load testing, and backup/restore automation.
