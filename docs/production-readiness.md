# Production readiness tracker

This tracker separates product requirements in the supplied PRD from evidence actually present in this repository. A feature being described in the PRD is not evidence that the feature is implemented or accepted.

## Delivered in this initial build

- Responsive React school overview, sign-in and student directory screens.
- Argon2id password verification and Redis-backed server sessions with `HttpOnly`, `SameSite=Lax` cookies.
- CSRF token plus exact Origin checks for state-changing API requests.
- Security headers, API/auth rate limits, structured request logging with selected credential redaction, health and readiness routes.
- Core tenant models, composite school-scoped references, scoped transaction helper, and a generated initial migration that enables and forces RLS on initial tenant tables.
- Student creation/listing, section roster, daily bulk attendance, invoice creation, out-of-band payment recording, invoice allocation, student credit, and audit/financial-event append-only triggers.
- A source scan that rejects gateway package and route references.

## Not production-ready; required before pilot or launch

- **MFA / step-up:** required roles can currently sign in with password only. TOTP enrollment, recovery codes, enforcement and sensitive-action step-up are not implemented.
- **Authorization:** full permission grants, record scopes, platform roles, support-access grants, module checks, subscription-state enforcement and quota locking are not implemented. Some initial routes use coarse role checks.
- **Tenancy:** RLS is generated only for the tables currently modeled. SaaS onboarding, complete composite constraints, cross-tenant fuzzing and production pooled-connection verification are absent.
- **Authentication lifecycle:** invite acceptance, password reset, lockout/backoff, active-session listing/revocation and MFA flows are absent.
- **M01 licensing:** subscription plans, WhatsApp requests, ECDSA P-256 keys, activation, renewal, revocation, GST invoice and platform billing desk are absent.
- **M02–M19:** most PRD workflows are not implemented, including guardian/consent, year history and promotion, staff/payroll, academic calendar, exams/report cards, homework, refunds/maker-checker, accounting, library, transport, hostel, messaging, website/admissions, import/export, integrations and complete configuration.
- **Finance correctness:** no receipt PDF, gap-free counter concurrency evidence, GST calculation, refunds, bounced cheque flow, reconciliation, accounting posting, refund maker-checker, cash close or bank reconciliation.
- **Files and privacy:** no private file store, malware scan, field encryption, data-subject rights, retention worker, breach workflow, privacy notices, DPA or data dictionary.
- **API contract:** OpenAPI 3.1, complete route validation, stable documented pagination/filtering and versioning are incomplete.
- **Operations:** no production deployment pipeline, worker, metrics, alerts, status page, backup schedule, restore drill, upgrade tool, incident runbook or evidence pack.
- **Quality gates:** automated acceptance and tenant-isolation suites, browser E2E, load test, dependency/container scans, accessibility audit, external penetration test and signed pilot UAT have not been run or supplied.
- **Legal/finance approvals:** DPDPA counsel review, GST expert review and payroll statutory review are not present.

## PRD gates

G1–G12 remain open. The PRD itself says production readiness depends on automated isolation evidence, MFA, lifecycle walkthroughs, no-gateway enforcement, finance review, load and recovery drills, external security and accessibility work, legal sign-off, operational readiness and pilot UAT. Those cannot be represented as complete from source changes alone.

## Initial release boundary

The first code increment is a technical foundation and a small vertical slice. It does not complete the PRD's MVP boundary. Treat it as development software until the missing controls, modules, reviews and launch evidence are delivered.
