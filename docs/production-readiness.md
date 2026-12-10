# Production readiness tracker

This tracker separates product requirements in [the Production PRD v3.0](../Akai-School-Management-System.md) from evidence actually present in this repository. A feature being described in the PRD is not evidence that the feature is implemented or accepted.

## Delivered in the current repository

- **School Web App (`apps/web`):** Responsive React 18 + Vite 7 School ERP (Overview, Students, Academics, Attendance, Fees, Reports, Import/Export, Settings, Help, plus 10 `SchoolModuleRecord` workspace registers: Staff, Timetable, Examinations, Homework, Accounting, Library, Transport, Hostel, Messages, Website), Public SaaS storefront (`/`, `/pricing`, `/register`, `/guide`, `/faq`), and Customer Portal (`/portal` with UPI QR, Installation ID generation, and School ERP launch/exit).
- **Super Admin SaaS Console (`apps/saas-admin`):** Dedicated React 18 + Vite 7 platform console for Overview KPIs, Orders & UTR verification (plus single/bulk order deletion), ECDSA P-256 Licenses & Transfers, WhatsApp Cloud/Sandbox automation, Plans & Coupons, UPI/Bank billing settings, Customers (status & full purge), and Reports & Audit Log (with log cleanup).
- **Authentication & Sessions (`apps/api`):** Argon2id password verification, Redis-backed server sessions (`akai.sid`, `HttpOnly`, configurable `SameSite`, 30-minute idle / 12-hour absolute expiration), CSRF token (`timingSafeEqual`) + exact `Origin` checks, and single-use SHA-256 30-minute password reset tokens via TLS SMTP.
- **Security & Multi-Tenancy (`apps/api`, `prisma/`):** Helmet CSP/headers, CORS allowlist, rate limits, structured Pino request logging with credential redaction, `forTenant()` transaction wrapper, and PostgreSQL migrations `0001_initial` through `0006_allow_platform_audit_delete` enabling and forcing RLS on tenant tables with a non-superuser runtime role (`akai_app`).
- **Core ERP & Offline Fees:** Student creation/listing, class/section rosters, daily bulk attendance, invoice creation, idempotent out-of-band payment recording (`Idempotency-Key`), due-date invoice allocation, student surplus credit, and append-only triggers on `AuditLog` and `FinancialEvent`.
- **M01 SaaS Billing, Licensing & Cron:** Plans, coupons, customer registration, Direct UPI order/UTR submission, GST invoice records, ECDSA P-256 key signing/activation/validation/deactivation/transfer/renewal/revocation, AES-256-GCM encrypted WhatsApp credentials, Meta HMAC webhook + sandbox simulator, internal scheduler (`scheduler.ts`), and `infra/cloudflare-cron` worker trigger.
- **No-Gateway & Automated Tests:** `npm run check:no-gateway` passes; unit tests (`apps/api/tests/unit.test.ts`) and live PostgreSQL+Redis integration tests (`apps/api/tests/integration.test.ts`, with `RUN_INTEGRATION_TESTS=1`) cover RLS isolation, RBAC, fees idempotency, SaaS order/UTR/WhatsApp/license/transfer/renewal flows, and internal cron auth.

## Not production-ready; required before pilot or launch

- **MFA / step-up:** Required roles can currently sign in with password only. TOTP enrollment, recovery codes, enforcement, and sensitive-action step-up are not implemented.
- **Fine-grained Authorization:** Full PRD permission grants, record scopes, support-access grants (time-limited school impersonation), module enablement checks, and subscription read-only/quota locking are not implemented.
- **Authentication Lifecycle:** Staff/member invite acceptance, failed-login lockout/backoff, and active-session listing/revocation UI are absent.
- **M02–M19 Domain Depth:** Dedicated relational workflows are not yet built for guardian/consent, year-end promotion, staff payroll/statutory deductions, academic calendar, marks/report cards, online exams, refund maker-checker, double-entry accounting, library circulation, transport boarding logs, hostel allocation, outbound email/SMS/DLT notifications, or custom-domain SSR school websites (10 modules currently use generic `SchoolModuleRecord` CRUD registers).
- **Finance Correctness:** No downloadable PDF fee receipts/SaaS GST invoice PDFs, no concurrent 5-counter sequence load proof, no fee refunds, bounced cheque flow, bank reconciliation, or double-entry ledger posting.
- **Files, Privacy & DPDP Act 2023:** No private object storage (`local`/`S3`), malware scanning, field-level PII encryption, consent management, data-subject export/erasure rights, retention worker, breach workflow, or legal privacy notices/data dictionary.
- **API Contract:** No generated OpenAPI 3.1 specification or automated contract validation.
- **Operations & Quality Gates:** No dedicated background worker process (scheduler runs in-process or via Cloudflare cron HTTP trigger), no Prometheus metrics/alerts/status page, no backup/restore drill, no Playwright browser E2E suite, no k6 load test, no accessibility (axe) audit, no external penetration test, and no signed pilot UAT.
- **Legal/Finance Approvals:** DPDP legal review, GST expert review, and payroll statutory review are absent.

## PRD gates

`G1–G12` remain open. Production readiness depends on automated cross-tenant fuzzing, MFA, complete domain lifecycle tests, finance/GST review, load and recovery drills, external security and accessibility audits, legal sign-off, operational readiness, and pilot UAT. Treat this repository as development/preview software until those gates are closed.
