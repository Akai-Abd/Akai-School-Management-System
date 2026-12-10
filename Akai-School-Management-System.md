# Akai School Management System — Product Requirements Document (Production)

| Field | Value |
|---|---|
| Document | Akai School Management System.md |
| Version | 3.0 (Production baseline) |
| Date | 9 December 2026 |
| Status | Approved for production build and launch readiness |
| Product type | Multi-tenant School ERP (`APP_MODE=saas`) and standalone school software (`APP_MODE=standalone`) from one codebase |
| Supersedes | All earlier PRD versions (v1.0 to v2.0) |
| Owners | Product (scope), Engineering lead (architecture), Operations (deployment, billing desk), Legal (privacy) |

> [!NOTE]
> **Repository State Sync (2026-12-10 · `d1788cd`):** This PRD defines the full 19-module (`M01–M19`) and 12-gate (`G1–G12`) production target. Current repository stats: `4` npm workspaces (`api`, `web`, `saas-admin`, `contracts`) + `1` Cloudflare Cron Worker (`infra/cloudflare-cron`); `66` `.ts`/`.tsx` source files (`14` web pages, `2` super-admin page modules); `87` `/api/v1` endpoints across `12` route modules + internal cron; `33` Prisma models, `20` enums, and `6` SQL migrations (`0001`–`0006`); production bundles `@akai/web` `347.12 kB` JS and `@akai/saas-admin` `209.62 kB` JS (`npm run build`); `check:no-gateway` and `typecheck` pass; `npm test` `15/15` unit tests pass (`1` live DB/Redis integration suite skipped without `RUN_INTEGRATION_TESTS=1`). Launch gates `G1–G12` remain open (see [`README.md`](README.md) and [`docs/production-readiness.md`](docs/production-readiness.md)).

## Summary

Akai is a school ERP for Indian K-12 schools. Schools can use it on a shared cloud platform (SaaS) or as a standalone installation on their own server. It covers 19 modules, from admissions and attendance through exams, offline fees, accounting, payroll, library, transport, hostel, messaging, the public website and data portability.

The commercial model is deliberately simple. **Akai has no payment gateway of any kind.** Schools request a plan from inside the product through a prefilled WhatsApp message. They pay the platform outside the application by bank transfer or UPI. The platform team records the payment and issues an ECDSA P-256 signed licence key, which activates the plan. **Student fees are always collected offline by school staff** and recorded in Akai. Parents see invoices, dues, receipts and the school's payment instructions, but they never pay inside the product.

Production readiness depends on 12 launch gates (§16.3). The main ones are zero cross-tenant exposure, MFA enforcement for privileged roles, DPDPA consent and breach workflows, GST-correct invoices, a tested disaster-recovery restore, a browser end-to-end suite, an external penetration test and a signed pilot school UAT.

### Document conventions

- **MUST / SHOULD / MAY** carry their standard requirement meanings.
- Modules are numbered `M01` to `M19`. Acceptance criteria are numbered `Mxx-ACn`. Every criterion MUST have at least one automated test that names it.
- Business rules are numbered `Mxx-BRn`.
- Values marked **(configurable)** are school or platform settings with the stated default.
- Values marked **(assumption)** are planning figures that the pilot will validate.

---

## 1. Product Overview

### 1.1 Problem

Most Indian schools run on a mix of registers, spreadsheets, standalone fee software and WhatsApp groups. This causes five recurring problems:

- Admission, attendance and marks are typed more than once.
- Nobody has a single view of a student across years.
- Fee dues and receipts are hard to reconcile.
- Communication with parents is ad hoc.
- Records are lost when staff leave.

Many schools also have limited IT support and are reluctant to share payment credentials with software vendors.

### 1.2 Vision

Akai gives a school one trustworthy system for its people, academics, money records and communication. It runs equally well on a shared cloud or on a single server in the school office, and it keeps money movement in the school's own existing channels.

### 1.3 Objectives

1. Cut daily administrative effort for attendance, fee receipting and report cards by at least 50% compared with the pilot school's baseline (assumption).
2. Keep every academic and financial record historically correct across academic years.
3. Make fee dues, collections and refunds reconcile exactly with receipts and the ledger.
4. Give parents and students a reliable portal for attendance, homework, results and dues.
5. Isolate every school's data completely in SaaS mode.
6. Make onboarding possible within five working days using bulk import.
7. Make leaving possible at any time through a complete export.
8. Run the platform's own billing without holding any payer's financial instruments.

### 1.4 Personas

| Persona | Primary goals | Key screens |
|---|---|---|
| Super Administrator (platform owner) | Onboard schools, manage plans, issue licences, keep the platform healthy | Platform console, licence desk, health dashboard |
| Platform Administrator (restricted) | Run the billing desk and support without full platform power | Licence desk, schools list, support grants |
| School Administrator / Principal | Run the school, configure, approve, report | Dashboard, settings, approvals, reports |
| Teacher | Mark attendance, set homework, enter marks, talk to parents | My classes, attendance, homework, marks, messages |
| Accountant | Invoice, collect, receipt, refund, reconcile, run payroll | Fees desk, receipts, refunds, accounting, payroll |
| Parent | Track children, see dues and results, get notices | Parent portal |
| Student | See timetable, homework, results; submit work; take tests | Student portal |
| Librarian | Catalogue, issue, return, fines | Library desk |
| Driver | See route roster, mark boarding | Driver view (mobile web) |
| Hostel Warden (role template) | Allocate beds, hostel attendance, outpasses | Hostel desk |
| Installation Owner (standalone) | Install, licence, back up, upgrade | Installation settings |

### 1.5 Scope

**Roles:** There are nine roles (Super Administrator, Platform Administrator, School Administrator, Teacher, Parent, Student, Accountant, Librarian, Driver), plus the pre-seeded Hostel Warden template and the standalone Installation Owner.

**Modules:**

| ID | Module | Production release |
|---|---|---|
| M01 | Platform, Schools, Subscription and Licensing | Yes |
| M02 | Student Management and Certificates | Yes |
| M03 | Staff Management and Payroll | Yes |
| M04 | Academic Setup | Yes |
| M05 | Attendance and Leave | Yes |
| M06 | Timetable | Yes |
| M07 | Examinations and Report Cards | Yes |
| M08 | Online Examinations | Yes |
| M09 | Homework and Assignments | Yes |
| M10 | Fee Management (offline collection) | Yes |
| M11 | Accounting | Yes |
| M12 | Library | Yes |
| M13 | Transport | Yes |
| M14 | Hostel | Yes |
| M15 | Notifications and Messaging | Yes |
| M16 | Reports and Analytics | Yes |
| M17 | School Website and Admissions | Yes |
| M18 | Import, Export and Offboarding | Yes |
| M19 | Configuration, Numbering and Integrations | Yes |

### 1.6 Out of Scope

- **Payment gateways, hosted checkout, gateway payment links, gateway webhooks, card or UPI capture inside the product, and settlement reconciliation with a gateway.** This applies to both platform subscriptions and student fees, and it is permanent (decision D13).
- Native mobile apps. The web app is responsive and optional web push is supported.
- Live GPS vehicle tracking, biometric or RFID attendance, library barcode hardware.
- Camera or screen-capture exam proctoring.
- AI-generated reports.
- Non-English UI languages at launch. All strings are externalised and an English bundle ships.
- Dedicated database per school in SaaS mode.
- Filing statutory returns. Akai produces the data and the forms; the school files the returns.

### 1.7 Success Metrics

| Metric | Target | Measured by |
|---|---|---|
| Attendance marked for a 40-student section | under 2 minutes | Event timestamps |
| Payment entry to printed receipt | under 30 seconds | Event timestamps |
| Onboarding, from import to first attendance | 5 working days or less | Onboarding checklist |
| Subscription request to active licence (business hours) | 4 working hours or less | `subscription_licenses` timestamps |
| Cross-tenant exposure incidents | 0 | Security monitoring, incident log |
| Monthly fee report against ledger and receipts | 100% reconciled | Reconciliation job |
| Teacher weekly active usage in pilot | 80% or more | Session analytics (aggregate) |
| Parents logging in within 30 days of invite | 60% or more | Portal login counts |
| SaaS monthly availability | 99.5% or more | Status page uptime |

### 1.8 Assumptions

- The initial market is India. Defaults are Asia/Kolkata, INR, the Indian GST regime for platform invoices, and an April to March fiscal year (configurable).
- Schools run one academic year at a time (April to March by default, configurable), optionally split into terms.
- A school uses one currency.
- The platform team operates one WhatsApp Business number and one bank/UPI account for subscription payments, and staffs a billing desk during business hours (Monday to Saturday, 10:00 to 18:00 IST).
- Standalone customers can run Docker Compose or follow a documented native install.

---

## 2. Deployment and Tenancy

### 2.1 Deployment Models

| Aspect | SaaS (`APP_MODE=saas`) | Standalone (`APP_MODE=standalone`) |
|---|---|---|
| Schools per deployment | Many | Exactly one, created by the installer |
| Database | Shared PostgreSQL 16 with Row-Level Security | Dedicated PostgreSQL 16 |
| Isolation | Tenant authorisation, `forTenant` write scoping, RLS, composite keys | Deployment boundary (tenant layers stay active) |
| Storage | S3-compatible object storage (default) or local | Local disk (default) or S3-compatible |
| Frontend | Edge proxy (Cloudflare Workers) to API and SSR | Served by the reverse proxy on the school's server |
| Licence | Signed key issued by the platform, activated automatically for the school | Signed key pasted by the Installation Owner, verified offline |
| Updates | Central rolling deployment | Versioned upgrade package with migration tool |
| Top administrator | Super Administrator | Installation Owner |

Both modes run the same build. Mode-specific behaviour is controlled only by `APP_MODE` and configuration, never by forked code.

### 2.2 Storage

- One storage interface, with two adapters: local disk and S3-compatible storage. Buckets are private and downloads use signed URLs that last 5 minutes (configurable).
- Every file has a metadata row: id, school id, original name, storage key, server-detected MIME type, size, SHA-256, scan status, visibility policy, uploader, owning entity, timestamps and soft-delete.
- Upload limits: 10 MB per file by default and a per-plan storage quota (configurable). Allowed types are PDF, JPEG, PNG, WebP, DOCX, XLSX and CSV.
- Malware scanning: a file is in `pending` status until it is scanned. Files that are `infected` or `scan_failed` are quarantined and cannot be downloaded. If the scanner is down, new files stay `pending` and an alert is raised. Files are never served unscanned.

### 2.3 Users, Memberships and Active School

- In SaaS, `users` are global and school access is granted through `school_memberships`. Email addresses are unique platform-wide in SaaS and unique per installation in standalone.
- A user with more than one membership MUST choose an active school after login. All tenant queries use only that school.
- Switching schools re-evaluates permissions, clears cached school-scoped state on the client, and writes an audit entry.
- A parent whose children are in different schools sees one school at a time.
- Super Administrators and Platform Administrators work in **Platform Mode** (`activeSchoolId = null`). They can enter a school only through a support access grant (§4.2).

### 2.4 Module Enablement

- Each school has `school_modules` rows. These are derived from the plan's `enabled_modules` and can be adjusted by a per-school override set by the Super Administrator.
- A disabled module is hidden from navigation, and its API returns `403 MODULE_DISABLED`. Its data is retained and comes back when the module is re-enabled.

---

## 3. Commercial Model: Subscription and Licensing

### 3.1 Principles

1. No payment is initiated, captured or verified inside Akai. PCI-DSS scope is nil.
2. The plan request travels over WhatsApp using a prefilled `wa.me` deep link. The WhatsApp Business API is not needed for billing.
3. Payment happens outside the product (bank transfer, UPI, cheque or cash). The billing desk records it manually, with a reference and optional proof.
4. A plan becomes active only through an ECDSA P-256 signed licence key.
5. Every billing state change is audited with the actor and reason.

### 3.2 Plans

`subscription_plans` fields: code, name, description, price, currency, GST rate (default 18%), billing period (monthly, quarterly, annual), `max_students`, `max_staff`, `storage_gb`, monthly message caps per channel, `enabled_modules`, is_public, is_active and sort order.

- The public pricing page (M17) and the school Billing tab list active public plans.
- Editing a plan's modules or limits re-syncs the modules of every subscribed school at once. Price changes apply only to future requests.
- A plan with active subscribers cannot be deleted. It can be deactivated, which hides it from new requests.

### 3.3 Subscription Flow

| # | Step | Actor | System behaviour |
|---|---|---|---|
| 1 | Choose plan | School Admin | Settings → Billing shows the current plan, usage (students, staff, storage, messages), expiry date and the available plans |
| 2 | Request | School Admin | "Request on WhatsApp" creates a `subscription_licenses` row with status `requested` and a request code `SMS-REQ-XXXX-XXXX`, then opens `https://wa.me/<WHATSAPP_BILLING_NUMBER>?text=<prefilled message>`. The message contains the school name, slug, plan, period and request code. The request appears in the platform licence desk immediately. |
| 3 | Quote | Billing desk (outside the system) | Sends the proforma amount including GST and the bank/UPI details on WhatsApp. The desk can download a proforma PDF from the licence desk. |
| 4 | Record payment | Platform user with `licenses.mark_paid` | Enters the amount, method (bank transfer, UPI, cheque, cash), payer reference (UTR or cheque number), payment date and optional proof file. This creates a `platform_payments` row and moves the request to `paid`. |
| 5 | Issue key | Platform user with `licenses.issue` (MFA step-up) | Signs the licence payload (§3.4), stores the key hash and nonce, generates a GST tax invoice PDF (§11.1), and moves the request to `issued`. |
| 6 | Deliver | System | SaaS: the key and invoice appear in the school's Billing tab and activation is automatic. Standalone: the desk gets a prefilled `wa.me` message containing the key and the invoice link to send to the school. |
| 7 | Activate | System or Installation Owner | The signature is verified, nonce replay is checked and the installation binding is checked. Then `school_subscriptions` is updated, modules are synced and the request moves to `active`. |
| 8 | Renew | System and School Admin | Reminders go out 30, 15, 7 and 1 days before `valid_until` (in-app, email and a WhatsApp deep link). A renewal key starts the day after the current period ends, so there is no downtime. |
| 9 | Expire | System | When `valid_until` passes, the status becomes `past_due` and the school enters read-only grace for 7 days (configurable): GET requests are allowed and changes are blocked. After that the status becomes `blocked`. Billing, export and login always stay reachable. |
| 10 | Cancel | Super Admin | Moves the subscription to `cancelled`, which blocks the school immediately. Data is retained according to §10.5. |

Business rules:

- **M01-BR1:** A request with no recorded payment lapses after 14 days (configurable). Lapsed requests are kept for audit.
- **M01-BR2:** A key may be issued without a recorded payment only for zero-price plans, or by a user holding `licenses.issue_unpaid`. The user must give a mandatory reason, and the action is audited.
- **M01-BR3:** An upgrade takes effect on activation. The desk enters the validity and amount, and the system never calculates proration or money owed.
- **M01-BR4:** A downgrade takes effect at the next period start. If current usage exceeds the new limits, the downgrade is still activated, but new creations are blocked until usage falls under the limits.
- **M01-BR5:** Trials are zero-price keys with a maximum of 30 days (configurable).
- **M01-BR6:** A wrongly issued key is corrected by revoking it and issuing a replacement with a new nonce. Keys are never edited.

### 3.4 Licence Key Specification

| Item | Specification |
|---|---|
| Algorithm | ECDSA P-256 (`prime256v1`) with SHA-256 |
| Format | `SMS-LIC-<base64url(payload)>.<base64url(signature)>` |
| Payload (canonical JSON, sorted keys) | `v`, `licenseId`, `schoolId` (SaaS) or `installationId` (standalone, `SMS-INST-…`), `planCode`, `maxStudents`, `maxStaff`, `storageGb`, `modules[]`, `validFrom`, `validUntil`, `nonce` (128-bit), `issuedAt`, `kid` (signing key id) |
| Public keys | Embedded in the build as a key ring indexed by `kid`, which supports rotation with overlap |
| Private key | Kept only on the platform, in a KMS or sealed secret. It is never in the database and never in logs. |
| Offline verification | Standalone verifies the signature, binding, validity window and the local nonce register without any network call |
| Clock tolerance | Up to 24 hours of skew is tolerated. A system clock that moves backwards by more than 24 hours puts the installation into read-only mode until the clock is corrected. |
| Deactivation | `POST /billing/license/deactivate` releases the key locally and produces a signed `SMS-DEACT-…` proof. The proof is sent to the desk, which then allows a transfer. |
| Transfer | Requires a recorded deactivation proof. A key is bound to one installation at a time. |
| Legacy | The legacy `/settings/license/verify` HMAC check is read-only and kept for one release for older keys. It cannot activate new plans. |

### 3.5 Licence and Subscription States

`subscription_licenses.status`: `requested` → `paid` → `issued` → `active` → (`superseded` | `expired` | `deactivated` | `transferred` | `revoked`). A request can also move from `requested` to `lapsed` or `cancelled`.

`school_subscriptions.status`: `trial`, `active`, `past_due` (read-only grace), `blocked`, `cancelled`.

### 3.6 Student Fee Money Flow

The school collects all student fees through its own channels: counter cash, cheque, DD, bank transfer, its own UPI or a card POS terminal. Staff record each payment in Akai (M10). The parent portal shows the dues together with the school's configured payment instructions: free text, bank details and an optional UPI VPA or QR image, plus the invoice number to quote. These instructions are information only. Nothing in the portal starts a payment, and no payment status is ever inferred automatically.

---

## 4. Roles and Permissions

### 4.1 Role Definitions

| Role | Level | Summary of authority |
|---|---|---|
| Super Administrator | Platform | Schools, plans, licences, platform admins, platform settings, aggregate analytics. No standing access to school records. |
| Platform Administrator | Platform | A restricted subset of platform permissions, assigned by the Super Administrator |
| School Administrator | School | Everything within one school, including roles, settings, integrations and billing requests |
| Teacher | School | Assigned classes, subjects and students |
| Accountant | School | Fees, refunds (under maker-checker), accounting and payroll if granted |
| Librarian | School | Library |
| Driver | School | Assigned routes and the minimised roster |
| Parent | School | Linked children only |
| Student | School | Own records only |
| Hostel Warden (template) | School | Assigned hostels |
| Installation Owner | Standalone | School Admin rights plus licence, backups, upgrades and storage |

### 4.2 Platform Access to School Data

- Platform users have **no standing access** to student, staff or financial records of any school.
- Access is possible only through a **support access grant** with these properties:
  - a mandatory reason;
  - a default duration of 4 hours, with a maximum of 72;
  - it is either approved by the school (the School Admin approves in Settings → Security) or break-glass (allowed immediately, flagged, and notified to all School Admins of that school);
  - the access level is either read-only (default) or read-write.
- Grants can be revoked before expiry by any School Admin of that school or by a platform user with `support_grants.revoke`. Sessions using a revoked grant lose access within 60 seconds.
- Every grant event and every request made under a grant is logged in both `platform_audit_logs` and the school's `audit_logs`, and the school can see it.

### 4.3 Platform Permissions

`schools.read`, `schools.write`, `schools.status`, `plans.read`, `plans.write`, `licenses.read`, `licenses.mark_paid`, `licenses.issue`, `licenses.issue_unpaid`, `licenses.revoke`, `licenses.transfer`, `support_grants.create`, `support_grants.revoke`, `platform_admins.manage`, `audit.read`, `health.read`, `incidents.manage`. Only the Super Administrator holds `platform_admins.manage`.

### 4.4 School Permission Model

- Permissions are `resource.action` strings. The actions are view, create, update, archive, approve, reject, export, publish and manage. Hard delete is never granted in normal operation; archive replaces deletion.
- `seedDefaultRolesForSchool` seeds the system role templates when a school is created. System roles cannot be deleted. Custom roles can be cloned from them, and nobody can grant permissions beyond their own.
- Record-level scoping (`resolveRecordScope`) narrows access as follows:
  - teachers: assigned sections and subjects in the current academic year;
  - parents: linked children;
  - students: themselves;
  - drivers: assigned routes;
  - wardens: assigned hostels.
- Permission changes take effect on the user's next request and are audited.
- **Step-up MFA** (an MFA check within the last 10 minutes) is required to approve refunds, publish or unpublish results, post payroll, activate or deactivate a licence, write integration secrets, change roles, download a full export, and approve support grants.

### 4.5 Default Permission Matrix

F = full within school, A = assigned records, O = own or linked records, R = read only, — = none. Schools can change every column except School Admin.

| Module | School Admin | Teacher | Parent | Student | Accountant | Librarian | Driver | Warden |
|---|---|---|---|---|---|---|---|---|
| M02 Students | F | A (R) | O (R) | O (R) | R (limited) | R (limited) | A (R, minimised) | A (R, limited) |
| M03 Staff | F | O (R) | — | — | — | — | O (R) | O (R) |
| M03 Payroll | F | O (payslip) | — | — | F if granted | O (payslip) | O (payslip) | O (payslip) |
| M04 Academic setup | F | R | — | — | — | — | — | — |
| M05 Attendance | F | A | O (R) | O (R) | — | — | — | — |
| M05 Leave | F (approve) | A (approve if enabled), O (own leave) | O (submit) | — | O (own leave) | O (own leave) | O (own leave) | O (own leave) |
| M06 Timetable | F | O (R) | O (R) | O (R) | — | — | — | — |
| M07 Exams | F (publish) | A (marks) | O (R, published) | O (R, published) | — | — | — | — |
| M08 Online exams | F | A | — | O | — | — | — | — |
| M09 Homework | F | A | O (R) | O (submit) | — | — | — | — |
| M10 Fees | F | — | O (R) | O (R, if enabled) | F (maker-checker) | — | — | — |
| M11 Accounting | F | — | — | — | F | — | — | — |
| M12 Library | F | — | — | O (R) | — | F | — | — |
| M13 Transport | F | — | O (R) | O (R) | — | — | A | — |
| M14 Hostel | F | — | O (R) | O (R) | — | — | — | F (assigned) |
| M15 Messaging | F | A | O | O (if enabled) | A | A | A | A |
| M16 Reports | F | A | — | — | Finance | Library | — | Occupancy |
| M17 Website | F | — | — | — | — | — | — | — |
| M18 Import/Export | F | — | — | — | — | — | — | — |
| M19 Configuration | F | — | — | — | — | — | — | — |
| Billing | F | — | — | — | R | — | — | — |

**Teacher-parent messaging rule:** A teacher may message a parent only if the teacher is the class teacher or a subject teacher of at least one of that parent's linked children in the current academic year. Schools can widen or narrow this rule with permissions.

---

## 5. Functional Requirements

### M01 — Platform, Schools, Subscription and Licensing

**Features**
- School creation through an onboarding wizard with six steps:
  1. profile;
  2. academic year;
  3. classes and sections;
  4. first admin invite;
  5. modules from the plan;
  6. import.
- School profile and branding: logo, colours, address, contact, GSTIN and UDISE code (optional).
- School status (`active`, `suspended`, `deactivated`), plus archive and restore.
- Plan management, quotas and module sync (§3.2).
- Subscription and licence lifecycle, licence desk, proforma and tax invoices (§3).
- Support access grants with approval and revocation (§4.2).
- Platform administrators with permission sets (§4.3).
- Platform dashboard (§8.2).
- Quota enforcement (`assertSchoolQuota`), serialised with `SELECT … FOR UPDATE` on create, import, reactivation and conversion paths.
- Startup schema guard (`ensureAdditiveSchema`), used for additive columns only. Destructive changes go through migrations.

**Business rules**
- M01-BR7: Deactivating a school ends all of its sessions within 60 seconds and blocks logins. Data is retained.
- M01-BR8: Quota checks count active students and active staff only. Archived records do not count.

**Acceptance criteria**
- M01-AC1: The Super Administrator can create, update, archive and restore schools, and can create, update and deactivate plans.
- M01-AC2: School Administrators can manage their own school's settings and cannot reach platform routes.
- M01-AC3: A user from School A cannot read or write any School B record through the UI, the API or a direct database session with School A's context. The cross-tenant suite proves this in CI.
- M01-AC4: Disabled modules return `403 MODULE_DISABLED` and their data is retained.
- M01-AC5: Creating or importing records beyond the plan quota is rejected with `409 QUOTA_EXCEEDED`, including under 10 concurrent requests.
- M01-AC6: A `past_due` school can read but not write for 7 days, and is then blocked. A `cancelled` school is blocked immediately. Billing, export and login stay reachable in both states.
- M01-AC7: A WhatsApp request creates a `requested` licence row and a `wa.me` link that contains the request code. The row is visible in the licence desk within 5 seconds.
- M01-AC8: A key cannot be issued for an unpaid request unless the plan price is zero or the actor holds `licenses.issue_unpaid` and gives a reason.
- M01-AC9: Issued keys verify offline. Tampered payloads, unknown `kid`s, replayed nonces and wrong installation bindings are all rejected.
- M01-AC10: A key active on one installation cannot activate on another until a valid deactivation proof has been recorded.
- M01-AC11: Support grants can be revoked before expiry, and affected sessions lose access within 60 seconds. Creation, use and revocation appear in the school's Security page.
- M01-AC12: Platform Administrators can call only the endpoints their permission set allows.
- M01-AC13: The codebase, lockfile, environment templates and OpenAPI document contain no payment gateway SDKs, hosts or routes. The `check-no-gateway` CI step enforces this.

### M02 — Student Management and Certificates

**Features**
- Admission, either manual or by one-click conversion of an approved online application. Conversion atomically creates the student, guardians, enrolment and mandatory subjects, within quota.
- Admission numbers from `document_sequences`. Profile fields include name, DOB, gender, blood group, category, religion (optional), Aadhaar or APAAR ID (optional, masked), photo, address, previous school, medical notes and emergency contact.
- Guardians: deduplicated by verified mobile or email, linked to many students, with relationship, primary contact flag and pickup authorisation. A merge tool handles existing duplicates.
- Enrolment per academic year (class, section, roll number), section change with an effective date, and promotion with three outcomes: promote, detain or graduate.
- Transfers: section change, transfer-out with a student data package (M18), and transfer-in.
- Certificates as PDFs: Transfer Certificate, bonafide, character and fee certificates. Templates are configurable and numbers are unique.
- ID card PDF in batch.
- Status: `active`, `withdrawn`, `transferred`, `alumni`. Each status change keeps the full history.
- Documents with category-based visibility.
- Consent records per guardian (§10).

**Acceptance criteria**
- M02-AC1: Admission numbers are unique per school and stay gap-free under concurrency.
- M02-AC2: A student has at most one active enrolment per academic year (enforced by the database).
- M02-AC3: Promotion creates new enrolments without changing earlier years' enrolments, attendance or marks.
- M02-AC4: TC numbers are unique. A TC PDF regenerated from stored data matches the original byte-for-byte apart from the "duplicate" mark.
- M02-AC5: Creating a guardian whose verified mobile or email matches an existing guardian offers a link instead of creating a duplicate.
- M02-AC6: Medical and ID documents can be viewed only by School Admins, linked guardians and holders of `students.documents.read`. Every view is audited.
- M02-AC7: Withdrawing a student closes future fee obligations as configured and keeps all past records.
- M02-AC8: Conversion of an admission application is all-or-nothing and respects the quota.

### M03 — Staff Management and Payroll

**Features**
- Staff records: personal details, department, designation, joining date, employment type, PAN, UAN, ESI number, bank account (masked), documents, and an optional linked user account.
- Teacher-subject and class-teacher assignments per academic year. Staff editing and deactivation.
- Staff attendance and leave balances (with M05).
- Salary structures with earnings and deductions, effective-dated.
- Payroll runs, monthly: draft → review → posted. Payslip PDFs and bank transfer CSV in a generic format.
- Statutory deductions (PF, ESI, Professional Tax by state slab, TDS on salary) and reports (§11.3).
- Posting to accounting (M11).

**Acceptance criteria**
- M03-AC1: Teacher assignments belong to a specific academic year, and history is kept.
- M03-AC2: Deactivating a staff member revokes their login and keeps their records.
- M03-AC3: Salary and payslip data is visible only to the staff member (own payslip only), School Admins and holders of `payroll.read`.
- M03-AC4: A posted run cannot be edited. Corrections are made through a supplementary run.
- M03-AC5: Statutory summary totals equal the sum of the payslip lines for the period.
- M03-AC6: The payroll run total equals the posted journal total.

### M04 — Academic Setup

**Features:** Academic years (one current per school), terms, school calendar (holidays, events, exam windows, working Saturdays), classes, sections with capacity, subjects (core, elective, co-scholastic), elective groups with min/max rules, student-subject enrolment, grading schemes (marks bands, grade points, CBSE/ICSE/state-style presets as editable templates), and periods.

**Acceptance criteria**
- M04-AC1: Only one academic year is marked current per school.
- M04-AC2: Terms in a year do not overlap.
- M04-AC3: Elective choices enforce each group's min/max.
- M04-AC4: Calendar holidays are excluded from attendance working days and late-fine day counts.
- M04-AC5: Closing an academic year makes its attendance and marks read-only, except through an audited correction.

### M05 — Attendance and Leave

**Features**
- Daily attendance, or per-period attendance (configurable). The statuses are present, absent, late, half-day, on-leave and excused.
- Bulk marking of a whole section in one request. The default is "all present" with exceptions marked.
- Staff attendance, single and bulk.
- Leave types with balances. Leave requests from parents (for children) and staff. An approval workflow approves the request, and approved leave pre-fills attendance as on-leave.
- Absence alerts to guardians, sent 30 minutes after marking (configurable) and respecting quiet hours.
- Attendance corrections with a reason, audited. Teachers can correct the same day; corrections after that need an admin.
- Reports: daily register, monthly register, percentage by student, defaulters below a threshold (default 75%).

**Acceptance criteria**
- M05-AC1: There is one record per student per date, or per period when period mode is on (enforced by the database).
- M05-AC2: Marking attendance on a holiday requires an admin override with a reason.
- M05-AC3: Approved leave appears as on-leave in attendance.
- M05-AC4: A section change keeps past attendance under the original section, and student-level percentages cover both.
- M05-AC5: A 60-row bulk submission completes with p95 under 800 ms while 20 sections submit at the same time.
- M05-AC6: Corrections keep the earlier value in the audit log.

### M06 — Timetable

**Features:** Period definitions per day type, a weekly timetable per section, teacher and room views, conflict detection (teacher, room, section), substitutions bound to a date with notification to the substitute, and optimistic concurrency on edits.

**Acceptance criteria**
- M06-AC1: A teacher cannot be scheduled in two places in the same period.
- M06-AC2: A room cannot be double-booked.
- M06-AC3: Substitutions apply only on their date and are audited.
- M06-AC4: Two admins editing the same timetable at once get a version conflict, not a silent overwrite.

### M07 — Examinations and Report Cards

**Features**
- Exam types and schedules, plus max and pass marks per subject.
- Marks entry by subject teachers. The statuses are absent, exempt and medical.
- Grade calculation and term aggregation with configurable weightages (term weightages must total 100%). Rules include best-of and co-scholastic grades.
- Re-exam and improvement attempts, configured to either replace or supplement the original. Originals are retained.
- A moderation lock, then publish. After publishing, the result is locked and can only be unpublished with a reason.
- Report card PDFs from templates, in batches, with fonts bundled.
- Result analysis: subject averages, toppers and pass percentage.

**Acceptance criteria**
- M07-AC1: Marks above the maximum are rejected.
- M07-AC2: Parents and students see results only after they are published.
- M07-AC3: Changing published results requires unpublishing with a reason, under step-up MFA, and is audited.
- M07-AC4: Publication is blocked unless a term's weightages total 100%.
- M07-AC5: Report cards regenerate identically from the same stored data.
- M07-AC6: Historical results stay available after promotion.

### M08 — Online Examinations

**Features**
- Question bank by subject and topic. Question types: MCQ, multi-select, true/false, short answer and descriptive.
- Randomisation of questions and options.
- Timed attempts with a server-authoritative clock, autosave every 30 seconds and on each change, and resume within a grace window (default 5 minutes) with the time deducted.
- Auto-submit when time runs out, and an attempt limit.
- Automatic grading of objective items and manual grading of descriptive answers.
- Release of results and answers on a schedule.
- Integrity signals: tab or focus loss counts, paste events, device fingerprint and IP. These are visible to the teacher per attempt and retained for 1 year.

**Acceptance criteria**
- M08-AC1: Correct answers cannot be fetched before they are released.
- M08-AC2: Time is enforced on the server, whatever the client clock says.
- M08-AC3: Submitted attempts are immutable for students.
- M08-AC4: Autosave survives brief network loss and never replaces a newer answer with an older one.
- M08-AC5: Integrity events are recorded and exportable per attempt.

### M09 — Homework and Assignments

**Features:** Homework per section and subject, with optional attachments, a due date, and either a submission requirement or "for information" only. Students submit text or files, and server timestamps mark late submissions. Teachers give feedback and marks. Parents can see homework and submissions. Notifications go out on create and on approaching deadlines.

**Acceptance criteria**
- M09-AC1: Students see only homework for their own enrolment (class, section and electives).
- M09-AC2: Submission times are set by the server, and late submissions follow the school policy (allow, flag or block).
- M09-AC3: Teachers can evaluate submissions only for homework they manage.
- M09-AC4: Attachments are downloadable only after a clean scan.

### M10 — Fee Management (offline collection)

**Features**
- Fee types (tuition, admission, transport, hostel, exam, library fine, miscellaneous), each with a refundable flag and an optional GST configuration.
- Fee structures per class and year, installment schedules, and student fee assignments. An assignment snapshots the structure, so later template edits never change existing obligations.
- Invoices: single or bulk. Bulk invoicing is idempotent per structure and due date. Transport fees come from stop fees and hostel fees from allocations.
- Discounts, concessions and scholarships, with percentage or fixed amounts, sibling rules and approval thresholds.
- Late fines: fixed, per-day or percentage, with grace days and a cap. Holidays are excluded where configured. Fine waivers need approval.
- **Payment recording (staff only):**
  - cash;
  - cheque (received → deposited → cleared or bounced);
  - demand draft;
  - bank transfer (with reference);
  - UPI (UTR entered manually);
  - card POS (terminal reference).
- Partial payments, allocation across invoices (oldest-first by default, manual override allowed) and student credit for overpayment.
- Receipts: PDF with unique, gap-free numbering, reprints marked "Duplicate", and an option to send by email or WhatsApp.
- Bank deposit register for cash and cheque batches.
- Refunds: a request, then approval by a different user (maker-checker), then the payout recorded offline, all referencing the original payment.
- Carry-forward of dues into the next academic year.
- Fee reminders, manual or scheduled, through any channel.
- Parent portal: invoices, dues, payment history, receipt downloads, and the school's payment instructions (§3.6). There is no pay button.
- Reports: daily collection by mode and collector, dues ageing, defaulters, concessions, fines, refunds, GST summary and cheque status.

**Business rules**
- M10-BR1: Every financial action appends a row to `financial_events`, which is the source for audit, reconciliation and posting.
- M10-BR2: Invoices are never deleted. Cancelling one needs approval and creates a reversal.
- M10-BR3: Each collector's day closes with a cash count. Differences are recorded, never hidden.

**Acceptance criteria**
- M10-AC1: Editing a structure does not change existing assignments or invoices.
- M10-AC2: Allocation cannot exceed the payment amount or the invoice's outstanding balance.
- M10-AC3: Any unallocated remainder becomes student credit.
- M10-AC4: Refunds cannot exceed the refundable amount, must reference the original payment, and cannot be approved by the person who requested them.
- M10-AC5: Receipt numbers are unique and gap-free with 5 collection counters posting at the same time.
- M10-AC6: Repeating a payment request with the same idempotency key does not create a second payment.
- M10-AC7: A bounced cheque reverses its allocations, restores the balances and can apply a configurable bounce charge.
- M10-AC8: Prior-year dues appear in the new year.
- M10-AC9: With GST enabled, tax is calculated per line using the rounding policy (D10), and the GST summary equals the sum of the invoice tax lines.
- M10-AC10: No route, UI element or job initiates, verifies or receives an online payment.
- M10-AC11: The daily collection report equals the sum of that day's receipts by mode.

### M11 — Accounting

**Features**
- Chart of accounts with an Indian school seed template (editable).
- Fiscal years and periods, and opening balances.
- Posting rules that turn financial events into journals: invoice, payment, refund, concession, fine, cheque bounce, deposit and payroll.
- Manual journals (maker-checker above a threshold).
- Ledger, day book, trial balance, income and expenditure, balance sheet, and receipts and payments.
- Period close with a soft lock (admins can post with a reason) or a hard lock (requires reopening, audited).
- Bank statement CSV import, a matching queue and a bank reconciliation statement.

**Acceptance criteria**
- M11-AC1: Every journal balances, enforced by the database.
- M11-AC2: Posted entries cannot be edited. Corrections are made by reversal and replacement.
- M11-AC3: Posting into a hard-locked period is rejected.
- M11-AC4: Every auto-posted entry links to its source document.
- M11-AC5: Enabling accounting after fees already exist requires an opening-balance step, and posting applies forward only.
- M11-AC6: Imported bank lines can be matched to deposits or journals. Unmatched lines stay in a queue, and matching is audited.

### M12 — Library

**Features:** Categories, catalogue (title, ISBN, authors, publisher, edition), copies with accession numbers and condition, members (students and staff) with limits and loan periods by type, issue, return, renew, overdue tracking, fines (collected at the counter, or billed through M10), lost or damaged handling, and reports (issued, overdue, popular titles, stock).

**Acceptance criteria**
- M12-AC1: A copy cannot have two active issues, enforced by the database.
- M12-AC2: Returning a copy updates its availability immediately.
- M12-AC3: Fines follow the configured rules, and waivers are audited.
- M12-AC4: Member limits are enforced.

### M13 — Transport

**Features**
- Vehicles with documents (RC, insurance, fitness, permit, PUC) and expiry alerts 30 and 7 days ahead.
- Capacity. Drivers and conductors (linked staff, licence details).
- Routes with multiple drivers (one primary), stops with sequence, times and `monthly_fee`.
- Student assignments with effective dates, which drive transport fees.
- Boarding and drop-off attendance by the driver for their assigned route.
- Maintenance log.
- Minimised roster: student name, stop, and one guardian name and phone number. It is visible only during the route's operating window.

**Acceptance criteria**
- M13-AC1: Assignments require a valid route and stop.
- M13-AC2: Vehicle capacity cannot be exceeded.
- M13-AC3: Drivers see only routes they are assigned to, and the roster is hidden outside the operating window.
- M13-AC4: Stop fees appear correctly in invoices and portals.
- M13-AC5: Expiring documents trigger admin notifications.

### M14 — Hostel

**Features:** Hostels, blocks, rooms and beds; allocations with dates that drive hostel fees; vacating; hostel attendance (night roll call); visitor log; outpass requests with approval and return check-in; occupancy reports; warden dashboard.

**Acceptance criteria**
- M14-AC1: A bed has at most one active allocation, enforced by the database.
- M14-AC2: Allocation dates drive fee generation.
- M14-AC3: Outpasses require approval and are audited.
- M14-AC4: Wardens see only the hostels assigned to them.

### M15 — Notifications and Messaging

**Features**
- In-app notifications, plus email, SMS, WhatsApp (Business API templates, optional) and web push through adapters.
- An event catalogue (Appendix B), templates per event and channel, and user preferences.
- Mandatory categories (for example emergency closures and fee due notices) that override preferences, are audited and carry a policy reference.
- Circulars and announcements to whole-school, class, section, role or custom audiences, with attachments and read receipts.
- One-to-one and group messaging within the authorisation rules (§4.5).
- India SMS compliance: a DLT registry per school storing the entity ID, headers and the template ID per event. Sends without a registered template are rejected.
- Transactional and promotional classification.
- Quiet hours (default 21:00 to 07:00, configurable). Unsubscribe links in email and STOP handling for SMS.
- Monthly caps per channel from the plan. The admin is warned at 80% and sending stops at 100%.
- A delivery log for each attempt, with retries and dead-letter handling.

**Acceptance criteria**
- M15-AC1: Every external send attempt is logged with the provider response.
- M15-AC2: Preferences are honoured, except for audited mandatory categories.
- M15-AC3: Teacher-parent messaging follows the authorisation rule.
- M15-AC4: In schools configured for India, SMS without a DLT template is rejected before it reaches the provider.
- M15-AC5: Channel caps stop sending and notify the admin.
- M15-AC6: Non-mandatory messages scheduled in quiet hours are deferred.

### M16 — Reports and Analytics

**Features:** Dashboards per role with Recharts charts; standard reports for every module; filters, saved views, export to Excel, CSV and PDF; large exports processed in the background and delivered with a download link that expires after 24 hours; an audit log viewer with search and export.

**Acceptance criteria**
- M16-AC1: All reports are scoped to the tenant and to the requester's records.
- M16-AC2: Exports include only fields the requester can read, and every export is audited.
- M16-AC3: Exports neutralise spreadsheet formula injection.
- M16-AC4: Report totals match the module data underneath.
- M16-AC5: The heaviest report on a 10,000-student school completes within §12 targets, or is moved to background processing.

### M17 — School Website and Admissions

**Features**
- Server-rendered public pages per school: home, about, academics, classes, faculty, admissions, events, news, gallery, contact and privacy notice.
- A CMS with sanitised rich text, page versioning and revert, menus, galleries and a media library.
- Online admission application form, with document upload and a status flow from submitted to under review, then approved or rejected, then converted.
- Contact form, protected by a honeypot, time-to-submit checks and rate limiting.
- SEO: titles and meta, Open Graph, `sitemap.xml`, `robots.txt` and JSON-LD `School` schema. A light/dark toggle.
- Hosting: the school's slug URL, or a custom domain with DNS verification and automatic TLS through the edge.
- Platform marketing pages: home, features and pricing. Pricing shows the public plans with a "Request on WhatsApp" button that creates a pre-signup request code.

**Acceptance criteria**
- M17-AC1: Public pages resolve the tenant by slug or verified domain only.
- M17-AC2: Rich HTML is sanitised until stable, and scripts and event handlers are removed.
- M17-AC3: Applications can be stored, reviewed, converted or rejected, and unconverted ones are purged under the retention policy.
- M17-AC4: Bot submissions are rejected and forms are rate-limited.
- M17-AC5: Pages render on the server with correct metadata, and Largest Contentful Paint is under 2.5 s on a mid-range mobile device over 4G.
- M17-AC6: Page edits are versioned and can be reverted.

### M18 — Import, Export and Offboarding

**Features**
- Excel or CSV templates for students, guardians, staff, classes and sections, fee structures, opening dues, library catalogue and transport stops.
- Dry-run validation with row-level errors and a downloadable error file, then commit.
- Batch history.
- Full school export: JSON for all tenant tables, plus a files archive, a SHA-256 manifest and a schema version. It can be restored into a clean standalone installation.
- Student data package for transfer-out.
- Data subject export for a guardian or staff member (§10).
- Offboarding:
  1. export;
  2. confirmation by the School Admin with step-up;
  3. a retention hold;
  4. anonymisation of personal fields after the retention period, with financial aggregates kept.

**Acceptance criteria**
- M18-AC1: A commit is all-or-nothing per batch.
- M18-AC2: Imports respect quotas and uniqueness rules.
- M18-AC3: The full export covers every tenant table and file, and the manifest hashes verify.
- M18-AC4: A full export restores into a clean standalone installation with matching record counts and fee totals.
- M18-AC5: Anonymisation keeps financial integrity (totals unchanged) and is audited.

### M19 — Configuration, Numbering and Integrations

**Features**
- School settings: timezone, currency, locale, date and number formats, working days, grading defaults, attendance mode, late-fine defaults, rounding, GST registration, payment instructions, student fee visibility (D11), and quiet hours.
- Document sequences for admission, receipt, invoice, TC, certificate, journal and payslip numbers. Each sequence has a prefix, padding, yearly or never reset, and a per-school counter.
- Document templates: receipt, invoice, report card, ID card, certificates and payslip.
- Integrations: email, SMS, WhatsApp Business and storage. Credentials are stored in `school_integrations`, envelope-encrypted and write-only, with a test-send button.

**Acceptance criteria**
- M19-AC1: Sequence numbers are unique and gap-free under concurrency.
- M19-AC2: Format changes affect only future documents.
- M19-AC3: Integration secrets are never returned by any API. Rotating the master key re-wraps the data keys without downtime.

---

## 6. Data Architecture

### 6.1 Principles

- PostgreSQL 16 accessed through Prisma 6, with SQL migrations as the source of truth.
- UUID primary keys (v7 preferred), `TIMESTAMPTZ` for instants, and `DATE` for school-local dates.
- Money is stored as `NUMERIC(14,2)`, or with the currency's minor-unit scale.
- Every tenant table has `school_id NOT NULL`. Child tables use composite foreign keys `(id, school_id)`.
- `FORCE ROW LEVEL SECURITY` applies to all tenant tables, using `current_setting('app.current_school_id')` set with `SET LOCAL` inside each transaction. The application database role is not the table owner and has no `BYPASSRLS`.
- Business records are soft-deleted (archived). Financial and audit tables are append-only.
- Records edited by more than one person carry an optimistic `version` column.
- Indexes cover every list filter used in §5, and each one is verified with `EXPLAIN` in the performance suite.

### 6.2 Table Inventory

| Domain | Tables |
|---|---|
| Platform | users, platform_admins, platform_admin_permissions, schools, school_memberships, school_settings, school_modules, school_domains, school_integrations, subscription_plans, school_subscriptions, subscription_licenses, license_activations, platform_payments, platform_invoices, support_access_grants, platform_audit_logs, incidents |
| Auth and RBAC | roles, permissions, role_permissions, user_roles, sessions, login_attempts, user_mfa_methods, mfa_recovery_codes, password_reset_tokens, user_invitations, idempotency_keys |
| Academic | academic_years, academic_terms, calendar_events, classes, sections, subjects, elective_groups, elective_options, student_subject_enrollments, teacher_subject_assignments, class_teacher_assignments, grading_schemes, periods |
| People | students, guardians, student_guardians, enrollments, student_documents, staff, staff_documents, consent_records |
| Attendance | student_attendance, staff_attendance, leave_types, leave_balances, leave_requests |
| Timetable | timetable_entries, substitutions, rooms |
| Exams | exams, exam_schedules, exam_marks, result_publications, report_cards, question_bank, online_exams, exam_attempts, attempt_answers, attempt_events |
| Homework | homework, homework_attachments, homework_submissions |
| Fees | fee_types, fee_structures, fee_structure_lines, installments, student_fee_assignments, invoices, invoice_lines, payments, payment_allocations, cheques, bank_deposits, student_credits, concessions, fine_rules, fines, refund_requests, refunds, receipts, financial_events, payment_instructions |
| Accounting | chart_of_accounts, fiscal_years, accounting_periods, posting_rules, journal_entries, journal_lines, bank_statement_imports, bank_statement_lines |
| Payroll | salary_components, staff_salary_structures, payroll_runs, payslips, payslip_lines, statutory_rules |
| Library | book_categories, books, book_copies, library_members, book_issues, library_fines |
| Transport | vehicles, vehicle_documents, vehicle_maintenance, transport_routes, transport_route_drivers, route_stops, transport_assignments, transport_attendance |
| Hostel | hostels, hostel_blocks, hostel_rooms, hostel_beds, hostel_allocations, hostel_attendance, hostel_visitors, outpasses |
| Communication | notifications, notification_recipients, notification_templates, notification_preferences, notification_deliveries, dlt_templates, push_devices, messages, message_recipients, message_attachments, circulars |
| Website | website_settings, website_pages, website_page_versions, website_menus, website_galleries, website_media, website_announcements, website_events, admission_applications, contact_inquiries |
| System | files, audit_logs, jobs, import_batches, export_jobs, document_sequences, data_retention_policies, system_settings |

### 6.3 Integrity Rules

- Every payment and allocation is written in a single transaction, with `SELECT … FOR UPDATE` on the affected invoices.
- Sequence numbers are taken with a row lock on `document_sequences`.
- Every journal balances. A deferred constraint trigger rejects any journal where total debits differ from total credits.
- A refund's `payment_id` must be a payment of the same school, and a check limits the cumulative refund amount.
- These uniqueness rules are enforced by the database:
  - one active enrolment per student per year;
  - one attendance row per student, date and period;
  - one active issue per book copy;
  - one active allocation per bed;
  - one active activation per licence.

### 6.4 Migrations and Upgrades

- Migrations are numbered, forward-only and tested on a copy of production-sized data. A destructive change runs only after a backup checkpoint, which the deploy pipeline enforces.
- Standalone upgrades use `akai upgrade` in five steps:
  1. preflight checks (version, disk space, backup);
  2. a backup;
  3. migrations;
  4. a smoke test;
  5. a rollback to the backup if the smoke test fails.
- Supported upgrade paths are N-1 to N directly, and up to N-3 through chained steps.

---

## 7. API

### 7.1 Conventions

- REST and JSON under `/api/v1`. OpenAPI 3.1 is generated from Zod contracts and served at `/docs` and `/openapi.json`, behind authentication in production.
- The error envelope is `{ "code", "message", "details", "requestId" }`, with stable machine codes (for example `QUOTA_EXCEEDED`, `MODULE_DISABLED`, `SUBSCRIPTION_READ_ONLY`, `STEP_UP_REQUIRED`).
- Pagination uses `page` and `pageSize` (default 25, maximum 200). Sorting and filtering use whitelisted fields.
- Every POST that creates money, documents or messages requires an `Idempotency-Key`. Keys are kept for 24 hours.
- All state-changing requests need `X-CSRF-Token` and a matching `Origin`.
- Breaking changes go into `/api/v2`. Deprecated endpoints return a `Deprecation` header for at least 6 months before removal.

### 7.2 Route Groups

| Group | Main routes |
|---|---|
| Auth | `/auth/login`, `/auth/logout`, `/auth/mfa/*`, `/auth/step-up`, `/auth/forgot-password`, `/auth/reset-password`, `/auth/accept-invite`, `/auth/switch-school`, `/auth/sessions` |
| Me and portals | `/me`, `/me/portal`, `/me/children/:id/*`, `/me/consents`, `/me/notification-preferences` |
| Billing (school) | `GET /billing/subscription`, `GET /billing/plans`, `POST /billing/whatsapp-request`, `GET /billing/requests`, `GET /billing/invoices/:id.pdf`, `POST /billing/license/activate`, `POST /billing/license/deactivate` |
| Platform | `/platform/schools`, `/platform/schools/:id`, `/platform/schools/:id/status`, `/platform/schools/:id/support-grants`, `/platform/support-grants/:id/revoke`, `/platform/plans`, `/platform/licenses`, `/platform/licenses/:id/mark-paid`, `/platform/licenses/:id/issue`, `/platform/licenses/:id/revoke`, `/platform/licenses/transfer`, `/platform/licenses/:id/invoice.pdf`, `/platform/admins`, `/platform/audit-logs`, `/platform/settings/whatsapp`, `/platform/health`, `/platform/incidents` |
| Settings | `/settings`, `/settings/modules`, `/settings/sequences`, `/settings/templates`, `/settings/integrations`, `/settings/domains`, `/settings/payment-instructions`, `/settings/security/grants`, `/settings/privacy/*`, `/settings/export` |
| Users and RBAC | `/users`, `/users/invite`, `/users/invites/:id`, `/roles`, `/permissions` |
| People | `/students`, `/students/:id/documents`, `/students/:id/certificates`, `/guardians`, `/guardians/merge`, `/staff`, `/promotions`, `/transfers` |
| Academics | `/academic/years`, `/academic/terms`, `/academic/calendar`, `/academic/classes`, `/academic/sections`, `/academic/subjects`, `/academic/electives`, `/academic/grading` |
| Operations | `/attendance`, `/attendance/bulk`, `/attendance/staff`, `/leave`, `/timetable`, `/exams`, `/online-exams`, `/homework` |
| Finance | `/fees/types`, `/fees/structures`, `/fees/assignments`, `/fees/invoices`, `/fees/invoices/bulk`, `/fees/payments`, `/fees/payments/:id/receipt.pdf`, `/fees/cheques`, `/fees/deposits`, `/fees/refunds`, `/fees/reminders`, `/fees/gst-summary`, `/accounting/*`, `/payroll/*` |
| Facilities | `/library/*`, `/transport/*`, `/hostel/*` |
| Communication | `/notifications`, `/messages`, `/circulars`, `/dlt-templates` |
| Reports and data | `/reports/*`, `/import/*`, `/exports/*`, `/files/*`, `/audit-logs` |
| Website | `/website/*` (CMS), `/website/admissions/:id/convert`; public SSR pages at `/s/:slug/*` and on custom domains |
| Health | `/healthz`, `/readyz`, `/metrics` (internal network or admin token only) |

---

## 8. User Experience

### 8.1 Design Standards

- Bootstrap 5 with Akai tokens, a grouped dark sidebar, a mobile drawer and a light/dark theme stored under `akai-theme`.
- Actions are permission-guarded with `can(...)`. Controls the user cannot use are hidden, never just disabled without explanation.
- Every data view has loading, empty and error states. Destructive actions need confirmation that names the record.
- Forms validate with the same Zod schemas as the API. Errors appear beside the field and in a summary.
- Mobile-first layouts for the teacher attendance, driver, parent and student views, usable down to 360 px.
- WCAG 2.1 AA: full keyboard access, visible focus, labels, 4.5:1 contrast, and announcements for toasts and validation.
- Banners: subscription read-only or blocked (with a "Renew on WhatsApp" link), licence expiring in 15 days or less, active support grant (shown to School Admins), and a demo-mode indicator.

### 8.2 Dashboards

| Dashboard | Cards and widgets |
|---|---|
| Super Administrator | Schools by status, open requests, paid awaiting issue (with ageing), licences expiring in 30 days, active support grants, open incidents, API p95, error rate, queue depth and age, `/readyz` status |
| School Administrator | Students, staff, today's attendance %, staff present, collections today and this month, dues by ageing, pending approvals (leave, refunds, discounts, waivers), upcoming exams, expiring documents, plan usage |
| Teacher | Today's classes, attendance pending, homework due for review, marks entry pending, messages |
| Accountant | Collections by mode today, pending cheques, refunds awaiting approval, defaulters, unreconciled bank lines, payroll status |
| Parent | Per child: attendance %, today's status, homework, latest results, dues with payment instructions, transport, notices |
| Student | Timetable today, homework, upcoming tests, results, library loans |
| Librarian / Driver / Warden | Overdue issues / today's roster / occupancy and outpasses |

---

## 9. Security

### 9.1 Authentication

- Argon2id password hashing, server-side sessions in HTTP-only, `Secure`, `SameSite=Lax` cookies, and CSRF tokens with an Origin check.
- Password policy: at least 10 characters, checked against a list of common passwords, with no forced periodic rotation.
- MFA (TOTP plus 10 one-time recovery codes) is **required and enforced at login** for Super Administrators, Platform Administrators, School Administrators, Accountants and Installation Owners. Users who have not enrolled are sent to enrolment before any other route.
- Lockout after 10 failed logins or 5 failed MFA codes in 15 minutes, followed by an exponential delay.
- Sessions time out after 30 minutes idle and 12 hours absolute (configurable). Users can see and revoke their active sessions.
- Step-up MFA applies to the sensitive actions listed in §4.4.
- Password reset and invite tokens are single-use. Reset tokens expire after 30 minutes and invite tokens after 7 days.

### 9.2 Authorisation and Isolation

- Every request is checked in this order: session, then membership in the active school, then permission, then record scope, then module enabled, then subscription state.
- Tenant isolation is enforced at four layers: the scoped data layer (`forTenant`), composite foreign keys, RLS, and the CI cross-tenant suite (plus property-based fuzzing).

### 9.3 Transport and Headers

- HTTPS only.
- HSTS (1 year, includeSubDomains).
- CSP: `default-src 'self'`, with explicit sources for fonts and images and no `unsafe-inline` scripts.
- `X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin`, a `Permissions-Policy` that denies camera, microphone and geolocation, `Cross-Origin-Opener-Policy: same-origin` and `frame-ancestors 'none'`.
- An automated test asserts all of these headers.

### 9.4 Data Protection

- Database, backups and object storage are encrypted at rest.
- Integration secrets use envelope encryption (a data key per school, wrapped by a master key in KMS or a sealed secret).
- The licence private key is held in a KMS or sealed secret, and signing it requires step-up MFA.
- Aadhaar or APAAR IDs, bank account numbers and PAN are encrypted at the field level and masked in the UI except for the last 4 characters.
- An SSRF guard applies to webhook URLs entered by users: HTTPS only, and no private, loopback or link-local ranges.

### 9.5 Input and Output Hardening

- Zod validation on every route.
- MIME detection on the server.
- Rich text sanitised until stable.
- Spreadsheet formula escaping on every export.
- Parameterised SQL only.
- Rate limits:
  - 600 requests per minute per IP across `/api/v1`;
  - 20 requests per minute per IP on `/auth/*`;
  - 10 per hour per IP on public forms.
  All are configurable, and `trust proxy` is limited to known proxies.

### 9.6 Audit and Logging

- Append-only `audit_logs` (per school) and `platform_audit_logs`, retained for 7 years.
- Audited actions include:
  - logins and failed logins;
  - MFA changes;
  - role and permission changes;
  - user invites and deactivation;
  - student transfers, certificates and document views;
  - attendance and marks corrections;
  - result publish and unpublish;
  - every financial action;
  - exports and imports;
  - integration changes;
  - billing state changes;
  - support grants and every request made under them.
- Application logs use structured `pino` with request IDs. Phone numbers, email addresses, names, IDs and licence keys are masked by default. Logs are kept for 90 days.

### 9.7 Supply Chain and Platform

- Pinned base images, a lockfile integrity check, weekly dependency and container scans, an SBOM per release, and signed release artefacts.
- The `check-no-gateway` CI step blocks payment gateway SDKs, hosts and environment variables.
- An optional IP allow-list for platform logins (`PLATFORM_ADMIN_IP_ALLOWLIST`).
- Demo quick sign-in is disabled in production builds unless `ENABLE_DEMO_QUICK_SIGNIN=true` is set on a demo tenant.

---

## 10. Privacy and Compliance (DPDP Act 2023 and Rules)

### 10.1 Roles

In SaaS, the school is the Data Fiduciary for student, guardian and staff data, and the platform acts as its Data Processor under a Data Processing Agreement included in the plan terms. The platform is the Data Fiduciary for school administrator contact data and billing data. In standalone, the school is the Data Fiduciary and the platform only processes licence data.

### 10.2 Consent

- `consent_records` store the data principal, purpose, notice version, method (admission form, portal or uploaded paper form), a verifiable parental consent flag with the verification method, timestamps, actor and withdrawal.
- Consent is captured at admission and confirmed when the guardian first logs in to the portal. Parents can withdraw consent from the portal. Withdrawal limits processing to what is legally required (academic record, fees, statutory) and stops optional uses such as gallery photos and non-mandatory messages.

### 10.3 Notices and Contacts

- Each school's website includes a privacy notice page, generated from a template, that names the school's data protection contact.
- The platform publishes its own notice and the contact details of its grievance officer.

### 10.4 Children's Data

- No behavioural tracking, profiling or advertising.
- Product analytics are aggregate and tenant-level only.
- Roles such as drivers and librarians see minimised fields.

### 10.5 Retention

| Data | Default retention (configurable within legal limits) |
|---|---|
| Academic records, certificates | Permanent, or 10 years after the student leaves (school choice) |
| Financial and audit records | 7 years after the fiscal year ends (D8) |
| Unconverted admission applications | 12 months |
| Contact inquiries | 6 months |
| Online exam attempt events | 1 year |
| Application logs | 90 days |
| Offboarded school data | 90-day hold after export, then deleted or anonymised |

A monthly retention job anonymises or deletes data according to `data_retention_policies`. Every run is audited and reports what it did.

### 10.6 Data Principal Rights

Settings → Privacy supports access and export for one student, guardian or staff member, correction requests, and erasure where retention allows. Erasure takes the form of pseudonymisation for financial and audit records. The target completion time is 15 days, and the request queue tracks deadlines.

### 10.7 Breach Response

- `incidents` records the severity, affected schools and principals, detection, containment and resolution times, the actions taken, and a notification checklist.
- Breaches are reported to the Data Protection Board and to affected schools and principals as the Act requires, within 72 hours for the Board report.
- Platform-side breaches are notified to each affected school within 24 hours of confirmation.

### 10.8 Data Location

- Primary databases and backups are hosted in India regions by default.
- Each school's processing register lists the subprocessors in use (email, SMS, WhatsApp and edge). Schools can switch off optional providers.

### 10.9 Pre-launch Legal Review

Counsel signs off on the consent text, notices, DPA, retention defaults and breach procedure before the pilot goes live (launch gate G10).

---

## 11. Tax, Payroll and Statutory

### 11.1 Platform GST Invoices

- Every issued licence (and every recorded payment against it) produces a tax invoice. It includes a sequential number per fiscal year, the platform's legal name, address and GSTIN, the school's name, address and optional GSTIN, the place of supply, the SAC code for software services (configurable), the taxable value, either CGST and SGST (intra-state) or IGST (inter-state), the total in INR and in words, and the payment reference.
- Zero-price keys produce a zero-value invoice.
- A monthly CSV export of platform invoices supports the platform's GST returns.

### 11.2 School Fee GST

- GST on school fees is off by default, because core education services are generally exempt.
- When a school enables it, each fee type carries a taxable flag, SAC/HSN code and rate. Tax is calculated per line using the D10 rounding policy.
- A GST summary is available by month and rate.

### 11.3 Payroll Statutory

- Salary components carry a `statutory_type`, one of: PF employee, PF employer, EPS, ESI employee, ESI employer, Professional Tax or TDS.
- `statutory_rules` hold wage ceilings, rates, state PT slabs and effective dates. These are editable and seeded with current values that a finance expert must verify before launch.
- Outputs:
  - a monthly statutory summary;
  - a PF ECR-format CSV;
  - an ESI contribution CSV;
  - a PT summary by state;
  - a TDS (24Q) helper CSV;
  - an annual Form 16 Part B style summary PDF for each employee.
- Akai does not file returns.

---

## 12. Non-Functional Requirements

### 12.1 Capacity (assumptions, validated by load test)

| Parameter | Value |
|---|---|
| SaaS schools, year 1 | 200 |
| Students per school | Typically 500 to 3,000, with a ceiling of 10,000 |
| Concurrent users per school at peak | 20% of active users |
| Attendance burst | All sections submitting within 30 minutes |
| Fee counters per school | Up to 5 in parallel |
| Storage per school | According to the plan |

### 12.2 Performance

| Operation | Target |
|---|---|
| API reads | p95 under 500 ms |
| API writes | p95 under 800 ms |
| Bulk attendance (60 rows) | p95 under 800 ms |
| Dashboard initial load | under 2 s |
| Receipt PDF | under 2 s |
| Heaviest synchronous report at 10,000 students | under 3 s; otherwise run in the background |
| Public website LCP (mobile, 4G) | under 2.5 s |

### 12.3 Availability and Recovery

- SaaS: 99.5% monthly availability, excluding announced maintenance (at most 4 hours a month, Sundays 01:00 to 05:00 IST). Availability is published on a status page.
- RPO 15 minutes (continuous WAL archiving) and RTO 4 hours.
- Daily full backups, encrypted, with 30 daily, 12 monthly and 7 yearly copies kept. Backups are stored in a separate account and region.
- A restore drill runs every quarter and before each major release, and its evidence is logged.
- A single school can be restored from a backup into a scratch environment for investigation, without disturbing other schools.
- Standalone: nightly local backups by default, an optional off-site S3 target, `akai backup verify`, and a documented restore guide.

### 12.4 Scalability

Stateless API servers, connection pooling compatible with `SET LOCAL`, a horizontally scaled BullMQ worker (`ENABLE_EMBEDDED_WORKER=false` in production), object storage for files, and caching only where measurements justify it.

### 12.5 Compatibility, Accessibility, Localisation

- Browsers: the latest two stable versions of Chrome, Edge, Firefox and Safari, plus mobile Chrome and Safari on the current and previous OS versions.
- WCAG 2.1 AA.
- All strings are externalised through `i18next`, and an English bundle ships.
- Timezone, currency, date and number formats are configured per school. Regional IDs and grading are configurable, never hard-coded.

### 12.6 Maintainability

- TypeScript strict mode, lint and format checks in CI.
- Coverage of at least 80% of lines on API services and at least 90% on the finance, RBAC and licensing services, and at least 70% on web.
- Modular monolith boundaries: no module imports another module's data access layer directly.

---

## 13. Observability and Operations

### 13.1 Telemetry

- `/metrics` reports request rate, p50/p95/p99 latency per route group, error rate, database pool usage, queue depth and oldest job age, job failures, email/SMS/WhatsApp send outcomes, licence activations and signing failures, and backup age.
- Dashboards cover the platform overview, API, database, queue, messaging and billing desk ageing.

### 13.2 Alerts

| Alert | Threshold | Severity |
|---|---|---|
| API p95 over target | 10 minutes | High |
| 5xx error rate | above 2% for 5 minutes | Critical |
| `/readyz` failing | 2 minutes | Critical |
| Oldest queued job age | above 5 minutes | High |
| Backup age | above 26 hours | Critical |
| Cross-tenant RLS violation logged | any | Critical |
| Licence signing failure | any | High |
| Paid request awaiting issue | above 4 business hours | Medium |
| Malware scanner unavailable | 10 minutes | High |
| Disk usage (standalone, if telemetry is enabled) | above 85% | Medium |

### 13.3 Incident Management

- Severity levels SEV1 to SEV4.
- On-call rota with a 15-minute acknowledgement target for SEV1 and SEV2.
- Status page updates every 30 minutes during a SEV1.
- A blameless post-incident review within 5 working days, with actions tracked to closure.
- Privacy incidents follow §10.7.

### 13.4 Deployment

- SaaS: CI builds, then tests, then deploys to staging (where migrations run on a staging copy and the E2E smoke suite runs), then a rolling production deploy. Rollback is to the previous image; migrations are written to be backward compatible for one release.
- The edge proxy is deployed with its version pinned.
- Standalone: signed release bundles, `akai upgrade` (§6.4), and release notes with upgrade steps.

### 13.5 Billing Desk Operations

- Hours: Monday to Saturday, 10:00 to 18:00 IST.
- Targets: first WhatsApp response within 1 business hour, and a key issued within 4 business hours of payment confirmation.
- Proof of payment is checked against the platform bank statement before mark-paid. Large amounts (default ₹1,00,000 or more) need a second person's confirmation.
- A monthly reconciliation compares `platform_payments` with the bank statement and the invoices.

### 13.6 Support

- Tiers: in-app help, email and WhatsApp support during business hours.
- Response targets: SEV1 within 1 hour around the clock (SaaS only), SEV2 within 4 business hours, and others within 1 business day.
- Support staff use support grants only, never shared credentials.

---

## 14. Technology Stack

| Layer | Choice |
|---|---|
| Frontend | React 18, Vite 7, TypeScript 5, React Router 7, TanStack Query 5, React Hook Form 7, Zod 3, Bootstrap 5, bootstrap-icons, Recharts, i18next |
| Edge | Cloudflare Workers (`@cloudflare/vite-plugin`) serving the SPA and proxying the API and SSR |
| Backend | Node.js 22, Express 4, TypeScript 5, Prisma 6, Zod contracts (`@school-erp/contracts`), OpenAPI 3.1 |
| Database | PostgreSQL 16 with RLS |
| Jobs | BullMQ with Redis 7 |
| Documents | pdfkit (PDF), exceljs (Excel/CSV) |
| Auth | argon2 (Argon2id), TOTP, server sessions, express-rate-limit |
| Licensing | Node `crypto` ECDSA P-256 |
| Messaging | Resend or an email webhook, Twilio or an SMS webhook, an optional WhatsApp Business API adapter, web push |
| Storage | Local disk, or S3-compatible via `@aws-sdk/client-s3` |
| Logging and metrics | pino, pino-http, Prometheus-format metrics |
| Testing | Vitest, Supertest, Playwright, k6 (load), axe (accessibility) |
| Packaging | Docker and Docker Compose (development and production), native install guide |
| Payment SDKs | None (blocked by CI) |

---

## 15. Testing and Quality Assurance

| Layer | Scope | Gate |
|---|---|---|
| Unit | Business rules, money calculations (rounding, fines, allocations, GST, statutory), permission resolution, licence payload and signature checks, sequence formatting | Coverage thresholds (§12.6) |
| Integration | API with a live PostgreSQL and Redis: auth, MFA, school switching, payments under concurrency, idempotency, exams, imports, notifications with retries | All pass |
| Tenant isolation | A cross-tenant test for every tenant route, RLS tests with pooling, and property-based fuzzing that uses random foreign `school_id`s | Zero failures; this blocks a merge |
| Acceptance | Every `Mxx-ACn` has a named test | 100% traced |
| Billing and licensing | Request → paid → issue → activate → renew → expire → read-only → blocked; tampering, replay, transfer, clock skew; invoice tax totals | All pass |
| Negative | Gateway-style routes (`/checkout`, `/webhook`, `/online-order`, `/verify-online`) return 404; `check-no-gateway` passes | All pass |
| End-to-end (Playwright) | Login and MFA, onboarding, admission, attendance, marks to report card, fee collection to receipt to refund approval, subscription request to activation, support grant approve and revoke, parent portal, driver roster | Green on Chrome, Firefox and WebKit |
| Performance (k6) | §12.1 profile: attendance burst, 5 fee counters, report generation, 10,000-student school | Meets §12.2 |
| Security | Header test, dependency and container scans, SAST, external penetration test | No open critical or high findings |
| Accessibility | axe in CI, plus a manual keyboard and screen-reader pass on the key flows, plus an external audit | No AA blockers |
| Resilience | Redis down, storage down, scanner down, provider timeouts | No data loss; recovery is documented |
| Upgrade and recovery | Upgrade from N-1 using production-like data; backup restore; full export restored into a clean standalone install | Counts and fee totals match |
| UAT | At least one pilot school for 4 weeks covering a fee cycle and an exam cycle | Signed off against §1.7 |

---

## 16. Release Plan

### 16.1 Release Stages

| Stage | Duration (estimate) | Content | Exit criteria |
|---|---|---|---|
| R1: Production hardening | 8 to 10 weeks | Everything in this PRD not yet in the codebase: MFA enforcement and step-up, support grant revocation, platform admins, encrypted integrations, mark-paid and invoices on the licence desk, payment instructions, GST, payroll statutory, DPDPA features, DLT registry and caps, bank reconciliation, exam integrity, website versioning, SEO and custom domains, guardian merge, Recharts, i18next, observability, E2E suite, coverage gates | All acceptance tests green; internal QA sign-off |
| R2: Launch readiness | 3 to 4 weeks, partly in parallel with the end of R1 | Load test, DR drill, external penetration test, accessibility audit, legal review, documentation | Gates G1 to G11 closed |
| R3: Pilot | 4 weeks | One or two pilot schools on SaaS, plus one standalone install | G12 signed |
| R4: General availability | — | Public pricing live, billing desk staffed | GA go/no-go meeting |

Estimates assume a team of 3 to 4 engineers with part-time QA and design. Engineering must re-estimate R1 against the current codebase before committing.

### 16.2 MVP Boundary (for any new installation path)

If the scope must shrink, the minimum shippable product is: M01 (core, subscription and licensing), M02, M03 (without payroll), M04, M05, M06, M07, M09, M10, M15 (in-app plus email), M16 (basic reports), M18 (import and full export) and M19. The modules M08, M11, M12, M13, M14, M17 and payroll can be turned off per plan without code changes.

### 16.3 Launch Gates

| # | Gate | Evidence |
|---|---|---|
| G1 | Zero cross-tenant failures in the full suite and fuzzing | CI report |
| G2 | MFA enforced for privileged roles; step-up on sensitive actions | E2E and integration tests |
| G3 | Subscription and licence lifecycle verified end to end in SaaS and standalone | Test report plus a staging walkthrough |
| G4 | No payment gateway code paths | `check-no-gateway` and negative route tests |
| G5 | GST invoices and statutory payroll verified by a finance expert | Signed checklist |
| G6 | Load test meets §12.2 | k6 report |
| G7 | DR restore drill within RTO; full export restores into standalone | Drill log |
| G8 | External penetration test with criticals and highs closed | Report and retest |
| G9 | Accessibility audit with AA blockers closed | Report |
| G10 | Legal and DPDPA sign-off | Signed memo |
| G11 | Operations ready: on-call, status page, alerts, runbooks, billing desk SOP | Checklist |
| G12 | Pilot UAT signed against §1.7 | UAT sign-off |

---

## 17. Definition of Done

A feature is done only when it has all of the following:

1. a migration and schema tested on production-sized data;
2. API routes with Zod validation and OpenAPI documentation;
3. authorisation and record scoping;
4. tenant isolation tests;
5. UI with loading, empty and error states, permission-guarded actions and mobile layout;
6. unit, integration and acceptance tests for every related `Mxx-ACn`;
7. audit entries for sensitive actions;
8. externalised strings;
9. an accessibility check;
10. a performance check of its heaviest query;
11. user documentation and release notes;
12. no payment gateway dependency.

---

## 18. Risks and Mitigations

| Risk | Likelihood | Impact | Mitigation |
|---|---|---|---|
| Manual billing desk delays activation | Medium | Slow conversions | 4-hour SLA, ageing alerts, zero-price trial keys, second desk operator |
| Operator error in mark-paid or issue | Medium | Wrong plan or validity | Two-step confirmation, second approver for large amounts, revoke and re-issue with a new nonce |
| Licence private key compromise | Low | Fraudulent licences | KMS custody, step-up to sign, `kid` rotation with key ring overlap, revocation list shipped in updates |
| Schools expect online fee payment | High | Sales objection | Positioning: Akai records payments while the school keeps its own UPI and bank; portal payment instructions; fast receipting |
| Tenant isolation defect | Low | Severe | Four-layer isolation, fuzzing, and an alert on any RLS violation |
| DPDPA rules evolve | Medium | Rework | Configurable consent and retention, legal review each quarter |
| SMS and WhatsApp registration delays | Medium | Notifications late | In-app and email first, DLT onboarding checklist from day 1 of onboarding |
| Standalone customers lack IT skills | High | Support load | One-command install, `akai doctor`, `akai backup verify`, tested upgrades |
| Thin automated test base | Medium | Regressions | Coverage gates, E2E suite and AC traceability as merge requirements |
| Small team scope pressure | High | Schedule slip | Plan-based module toggles; launch gates fixed while feature scope can flex |

---

## 19. Decisions Log

| # | Decision | Resolution | Owner |
|---|---|---|---|
| D1 | Charts | Recharts | Frontend lead |
| D2 | Job queue | BullMQ with Redis 7 | Backend lead |
| D3 | PDF and exports | pdfkit and exceljs | Backend lead |
| D4 | Public website | Server-side rendering by the backend through the edge | Architecture |
| D5 | SMS | Adapter-based; DLT registry per school | Product |
| D6 | RPO and RTO | 15 minutes and 4 hours (SaaS) | Operations |
| D7 | Capacity | §12.1 | Product and Architecture |
| D8 | Audit and finance retention | 7 years | Legal |
| D9 | Maker-checker | All refunds need approval by default; discount, waiver and journal thresholds configurable | Product |
| D10 | Rounding | Per line, half-up, configurable per school | Finance SME |
| D11 | Student fee visibility | Off by default; a school setting can show dues and receipts to students | Product |
| D12 | Standalone licensing | ECDSA P-256 signed offline licence keys | Business |
| D13 | Payment gateway | None, permanently. Subscriptions use WhatsApp-assisted ordering and out-of-band payment; student fees are offline only | Business and Product |
| D14 | Platform invoice tax | GST tax invoices generated by Akai for platform subscriptions | Finance |
| D15 | Public pages | SSR, not SPA-only | Architecture |
| D16 | Platform access | No standing school access; support grants only | Security |
| D17 | Integration secrets | Envelope encrypted and write-only | Security |
| D18 | Data protection | DPDP Act readiness before pilot | Legal |
| D19 | Architecture | Modular monolith for the production release | Engineering |
| D20 | Standalone support | Docker Compose first, native install guide second | Operations |

---

## 20. Environment and Configuration

### 20.1 Required Environment Variables

| Variable | Applies to | Purpose |
|---|---|---|
| `APP_MODE` | All | `saas` or `standalone` |
| `NODE_ENV` | All | `development`, `test`, `staging`, `production` |
| `DATABASE_URL` | API | PostgreSQL connection |
| `REDIS_URL` | API / worker | BullMQ and rate-limit storage |
| `SESSION_SECRET` | API | Session signing |
| `CSRF_SECRET` | API | CSRF token signing |
| `PUBLIC_APP_URL` | All | Canonical application URL |
| `PUBLIC_WEBSITE_BASE_URL` | SaaS | Base URL for school public pages |
| `CORS_ORIGINS` | API | Allowed origins |
| `TRUSTED_PROXY_CIDRS` | API | Known reverse proxies only |
| `STORAGE_DRIVER` | API / worker | `local` or `s3` |
| `LOCAL_STORAGE_PATH` | API / worker | Local file path |
| `S3_ENDPOINT` | API / worker | S3-compatible endpoint |
| `S3_REGION` | API / worker | Storage region |
| `S3_BUCKET` | API / worker | Bucket name |
| `S3_ACCESS_KEY_ID` | API / worker | Storage access key |
| `S3_SECRET_ACCESS_KEY` | API / worker | Storage secret |
| `INTEGRATION_KEK` | API | Key-encryption key for integration secrets, or KMS key alias |
| `LICENSE_PRIVATE_KEY` | SaaS platform only | ECDSA private key for licence signing |
| `LICENSE_PUBLIC_KEYS_JSON` | All | Public key ring for verification |
| `WHATSAPP_BILLING_NUMBER` | SaaS | Platform billing desk number used in `wa.me` links |
| `EMAIL_PROVIDER` | API / worker | `resend` or `webhook` |
| `RESEND_API_KEY` | API / worker | Email provider key |
| `EMAIL_FROM` | API / worker | Sender email |
| `EMAIL_WEBHOOK_URL` | API / worker | Generic email webhook |
| `SMS_PROVIDER` | API / worker | `twilio` or `webhook` |
| `TWILIO_ACCOUNT_SID` | API / worker | SMS provider SID |
| `TWILIO_AUTH_TOKEN` | API / worker | SMS provider token |
| `TWILIO_FROM_NUMBER` | API / worker | Sender number |
| `SMS_WEBHOOK_URL` | API / worker | Generic SMS webhook |
| `WEBHOOK_AUTH_TOKEN` | API / worker | Shared auth token for generic webhooks |
| `ENABLE_EMBEDDED_WORKER` | API | `false` in production unless single-process deployment is required |
| `ENABLE_DEMO_QUICK_SIGNIN` | Demo only | Enables demo quick sign-in |
| `PLATFORM_ADMIN_IP_ALLOWLIST` | SaaS | Optional comma-separated CIDR list |
| `MALWARE_SCANNER_URL` | API / worker | Scanner endpoint |
| `METRICS_TOKEN` | API | Token for `/metrics` if not network-restricted |

### 20.2 Forbidden Environment Variables

The following must not appear in production, staging, examples, CI secrets or code:

- `RAZORPAY_KEY_ID`
- `RAZORPAY_KEY_SECRET`
- `RAZORPAY_WEBHOOK_SECRET`
- `STRIPE_SECRET_KEY`
- `STRIPE_WEBHOOK_SECRET`
- `PAYU_*`
- `CASHFREE_*`
- `PAYTM_*`
- Any variable ending in `_PAYMENT_GATEWAY_KEY`

The CI script `check-no-gateway` scans environment templates, lockfiles, source code and OpenAPI output for forbidden SDKs, hostnames and route names.

---

## 21. Documentation Requirements

### 21.1 Administrator Documentation

The production release must include:

1. SaaS school onboarding guide.
2. Standalone installation guide.
3. Standalone upgrade guide.
4. Backup and restore guide.
5. Billing desk SOP.
6. Support access grant SOP.
7. Import template guide.
8. Fee setup and offline collection guide.
9. Academic year close and promotion guide.
10. Report card setup guide.
11. GST and payroll configuration guide.
12. Messaging and DLT setup guide.
13. Privacy and consent administration guide.
14. Incident response runbook.
15. API reference from OpenAPI.
16. Release notes for each version.

### 21.2 End-User Help

Role-based help pages are required for:

- School Administrator first setup.
- Teacher daily attendance.
- Teacher marks entry.
- Accountant fee receipt and refund.
- Parent portal.
- Student homework and online exam.
- Driver route attendance.
- Librarian issue and return.
- Warden hostel allocation.

Each help page must include a short video placeholder, screenshots, and the related permissions.

---

## 22. Data Dictionary Minimum

Before pilot, the team must maintain a data dictionary with these columns for every personal-data field:

| Field | Meaning |
|---|---|
| Table and column | Exact database field |
| Data category | Student, guardian, staff, financial, academic, health, identifier, contact |
| Purpose | Why Akai stores it |
| Legal basis / consent | Contract, legal obligation, consent or legitimate school function |
| Visibility | Roles that can view it |
| Masking | Whether masked in UI and logs |
| Encryption | None, database-at-rest, field-level, or envelope |
| Retention | Default retention rule |
| Export | Included in data subject export or not |
| Audit | Whether view/download is audited |

Fields that require special handling include student medical notes, Aadhaar or APAAR ID, guardian phone, guardian email, staff bank account, PAN, salary, licence keys and integration credentials.

---

## 23. Appendix A — Glossary

| Term | Meaning |
|---|---|
| Active school | The school context currently selected in a user's session |
| Admission application | A public website form submission that may be converted into a student |
| Billing desk | Platform operations team that handles WhatsApp subscription requests |
| Consent record | Stored proof of notice, consent, withdrawal or parental verification |
| Data Fiduciary | The entity deciding the purpose and means of personal-data processing |
| Data Processor | The entity processing personal data on behalf of the fiduciary |
| Deactivation proof | A signed code proving a standalone licence was released |
| DLT | Distributed Ledger Technology registration required for commercial SMS templates in India |
| ECDSA P-256 | The digital-signature algorithm used for licence keys |
| Financial event | Append-only event behind fee and accounting entries |
| Installation Owner | First administrator in a standalone installation |
| Licence key | Signed payload that activates a plan and limits |
| Module | A feature area that can be enabled or disabled per school |
| Platform Mode | Super Admin or Platform Admin context with no active school |
| RLS | PostgreSQL Row-Level Security |
| School context | The tenant boundary used for all data operations |
| Step-up MFA | A fresh MFA check required before sensitive actions |
| Support access grant | Time-limited audited platform access to a school's records |
| Tenant | A school in SaaS mode |
| WhatsApp request | A prefilled `wa.me` message carrying a subscription request code |

---

## 24. Appendix B — Notification Event Catalogue

| Event code | Default channel | Audience | Mandatory? |
|---|---|---|---|
| `attendance.absent` | In-app, SMS/email optional | Guardian | No |
| `attendance.late` | In-app | Guardian | No |
| `leave.requested` | In-app | Approver | No |
| `leave.approved` | In-app | Guardian or staff | No |
| `homework.created` | In-app | Student, guardian | No |
| `homework.due_soon` | In-app | Student, guardian | No |
| `exam.schedule_published` | In-app | Student, guardian | No |
| `exam.result_published` | In-app, email optional | Student, guardian | No |
| `fees.invoice_created` | In-app | Guardian | No |
| `fees.due_soon` | In-app, SMS/email optional | Guardian | No |
| `fees.overdue` | In-app, SMS/email optional | Guardian | No |
| `fees.receipt_issued` | In-app, email optional | Guardian | No |
| `fees.refund_approved` | In-app | Guardian, accountant | No |
| `library.overdue` | In-app | Student, guardian | No |
| `transport.boarded` | In-app optional | Guardian | No |
| `transport.dropped` | In-app optional | Guardian | No |
| `hostel.outpass_approved` | In-app | Guardian, warden | No |
| `school.circular` | In-app, email optional | Selected audience | Depends on circular type |
| `school.emergency` | In-app, SMS/email optional | Selected audience | Yes |
| `subscription.expiring` | In-app, email | School Admin | Yes |
| `subscription.read_only` | In-app, email | School Admin | Yes |
| `support_grant.created` | In-app, email | School Admin | Yes |
| `support_grant.revoked` | In-app, email | School Admin, platform actor | Yes |
| `security.mfa_changed` | In-app, email | Affected user | Yes |
| `security.export_started` | In-app, email | School Admin | Yes |
| `security.export_downloaded` | In-app, email | School Admin | Yes |

Each event must have a template per enabled channel. For SMS in India, each SMS template must carry a DLT template ID before it can send.

---

## 25. Appendix C — Production Readiness Checklist

| Area | Checklist item | Required before |
|---|---|---|
| Billing | WhatsApp request flow works from school Billing tab and public pricing | Pilot |
| Billing | Mark-paid, issue, invoice PDF and automatic activation work | Pilot |
| Billing | No gateway SDK, route, table or environment variable remains | Pilot |
| Security | MFA enforced for privileged roles | Pilot |
| Security | Step-up MFA works for sensitive actions | Pilot |
| Security | Header test passes | Pilot |
| Security | Cross-tenant suite and fuzzing pass | Pilot |
| Security | Support grants can be approved, used and revoked | Pilot |
| Privacy | Consent capture and withdrawal work | Pilot |
| Privacy | Privacy notices generated for each school | Pilot |
| Privacy | Retention job dry-run reviewed | Pilot |
| Finance | Fee receipts are gap-free under 5 counters | Pilot |
| Finance | GST invoice totals reviewed by finance expert | Pilot |
| Finance | Refund maker-checker tested | Pilot |
| Payroll | Statutory summary reconciles to payslips | Pilot if payroll enabled |
| Website | SSR metadata, sitemap and robots work | Pilot if website enabled |
| Messaging | DLT registry blocks unregistered SMS | Pilot if SMS enabled |
| Ops | Backups run and restore drill passes | Pilot |
| Ops | Status page and alerts are live | Pilot |
| Ops | Billing desk SOP approved | Pilot |
| QA | Playwright E2E green on Chrome, Firefox and WebKit | Pilot |
| QA | Load test meets targets | Pilot |
| QA | External pen test has no open critical/high issues | GA |
| Legal | DPDP sign-off complete | Pilot |
| UAT | Pilot school signs UAT | GA |

---

## 26. Appendix D — No-Payment-Gateway Enforcement

### 26.1 Product Rule

Akai must never initiate, process, capture, verify or settle a digital payment. The product records money movement that has happened outside the product.

### 26.2 Engineering Rule

A pull request must fail CI if it introduces:

- payment SDK packages;
- environment variables for gateways;
- route names such as `/checkout`, `/payment-order`, `/verify-payment`, `/payment-webhook`, `/online-order` or `/verify-online`;
- gateway hostnames;
- database columns that store gateway subscription IDs, payment IDs, order IDs or webhook payloads;
- UI labels such as "Pay online", "Pay now", "Checkout" or "Payment gateway".

Allowed language:

- "Record payment"
- "Payment instructions"
- "UPI reference"
- "Bank transfer reference"
- "Request on WhatsApp"
- "Issue licence"
- "Mark paid"

### 26.3 Accepted Money-Related Objects

| Object | Meaning |
|---|---|
| `platform_payments` | Platform-side manual record that the subscription payment was received outside Akai |
| `platform_invoices` | Platform GST invoice for subscription |
| `payments` | School-side manual record that a student fee payment was received outside Akai |
| `payment_instructions` | Informational school bank/UPI instructions shown to parents |
| `receipts` | Proof that the school recorded a payment |
| `refunds` | Manual offline payout record tied to an earlier recorded payment |

---

## 27. Appendix E — Evidence Pack Template

Each production release must publish an internal evidence pack with:

1. Version and git commit.
2. Migration list and migration test result.
3. Automated test summary by module.
4. Acceptance criteria traceability matrix.
5. Coverage report.
6. Cross-tenant suite result.
7. E2E result.
8. Load-test report.
9. Security scan summary.
10. External penetration-test summary and closure status.
11. Accessibility audit summary.
12. Backup restore drill result.
13. Full export / standalone restore result.
14. Legal sign-off reference.
15. Pilot UAT sign-off, if applicable.
16. Known limitations and release notes.

---

## 28. Final Acceptance Statement

Akai School Management System is production-ready only when:

- all modules enabled for the launch plan meet their acceptance criteria;
- every privileged user path enforces MFA and step-up where required;
- every tenant isolation test passes;
- the WhatsApp subscription and signed licence flow works in SaaS and standalone;
- no payment-gateway path exists anywhere in code, schema, UI, documentation or environment;
- offline fee collection, receipts, refunds and accounting reconcile;
- DPDPA consent, retention, export and breach workflows are available;
- backup restore, full export and standalone restore are proven;
- external security and accessibility reviews have no open blockers;
- at least one pilot school has signed UAT after a real attendance, fee and examination cycle.