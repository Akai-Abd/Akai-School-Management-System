# Akai School Management System

Akai is a greenfield school ERP based on the supplied Production PRD v3.0. The PRD is the product requirements source; the direct request is to build the system. This repository starts the approved modular monolith and implements an initial school workflow. It is **not yet a production release**: the PRD describes 19 modules and 12 launch gates that require much more implementation and independent evidence.

## Implemented foundation

- React 18 + Vite 7 + TypeScript web app with responsive school dashboard.
- Express 4 API with request IDs, security headers, configured CORS, rate limits, Redis-backed sessions, CSRF and Origin checks, and health/readiness routes.
- Prisma 6 / PostgreSQL schema for schools, memberships, classes, sections, students, daily attendance, invoices, offline payments, allocations, credits and audit/financial events.
- Tenant-scoped transaction helper and PostgreSQL RLS policy generation for the initial tenant tables. The runtime role is deliberately a non-superuser without `BYPASSRLS`.
- Initial standalone-school/admin bootstrap, password hashing with Argon2id, student directory and admission, class roster, attendance batch capture, offline invoice/payment endpoints, and school dashboard totals.
- No payment gateway dependency or online payment flow.

## Local development

Requirements: Node.js 22+, npm, Docker Compose.

1. Copy `.env.example` to `.env` and replace `SESSION_SECRET` with a random value of at least 32 characters.
2. Start local services with `docker compose up -d`.
3. Install packages with `npm install`.
4. Generate the Prisma client and create the initial schema migration: `npm run db:generate`, then `npm run db:baseline`, then `npm run db:migrate`.
5. Start the API and web app with `npm run dev`, then open the app in your browser to complete first-time school and administrator setup (or run `npm run setup:school` with `SETUP_SCHOOL_NAME`, `SETUP_SCHOOL_SLUG`, `SETUP_ADMIN_NAME`, `SETUP_ADMIN_EMAIL`, and a 14+ character `SETUP_ADMIN_PASSWORD`, then clear the password).

## Render preview

`render.yaml` defines a free Render Blueprint preview that builds the React app and serves it from the API service. In Render, create a Blueprint from this repository and provide `SMTP_HOST`, `SMTP_FROM`, and the SMTP credentials requested by the setup form. Render supplies the database, Redis-compatible Key Value, and a long random session secret.

This free configuration is for a temporary preview only. Render may restart free services, erase Key Value data, and expire free PostgreSQL databases; it has no backup guarantee. Do not put real student or school records in it. The application itself also remains a development foundation, not a production release; see [the production-readiness tracker](docs/production-readiness.md).

After the first deploy, open the service URL in your browser. While the database has no schools or users yet, the sign-in screen automatically switches to **Set up your school** so you can create the first school workspace and administrator account directly in the browser (no Render Shell required). Complete this immediately after deploying; once created, initial setup is permanently locked. If you prefer CLI provisioning on a paid shell, `npm run setup:school` remains available with `SETUP_SCHOOL_NAME`, `SETUP_SCHOOL_SLUG`, `SETUP_ADMIN_NAME`, `SETUP_ADMIN_EMAIL`, and a 14+ character `SETUP_ADMIN_PASSWORD`. Do not add bootstrap credentials to the Blueprint or commit them.

The Compose database credentials are local development credentials only. Do not deploy the Compose file or sample secrets as production configuration. Production needs managed PostgreSQL 16 and Redis 7, a non-superuser application database role, TLS, managed secret storage, persistent private file storage, monitoring, backups and a separate worker process.

`npm run check:no-gateway` scans application sources, schema and manifests for gateway packages and routes. There is no payment initiation, payment verification or payment webhook implementation. Fee payments are staff-entered records for money collected outside Akai.

## Current API surface

- `GET /api/v1/healthz`, `GET /api/v1/readyz`
- `GET /api/v1/auth/csrf`, `GET|POST /api/v1/auth/setup`, `POST /api/v1/auth/login`, `POST /api/v1/auth/logout`, `GET /api/v1/auth/me`
- `POST /api/v1/auth/password-reset/request`, `POST /api/v1/auth/password-reset/complete`
- `GET /api/v1/school/dashboard`
- `GET|POST /api/v1/students`
- `GET /api/v1/academics/classes`, `GET /api/v1/academics/sections/:sectionId/roster`
- `POST /api/v1/attendance/bulk`
- `GET|POST /api/v1/fees/invoices`, `POST /api/v1/fees/payments`

The payment endpoint requires an `Idempotency-Key`, allocates against open invoices in due-date order, and records a surplus as student credit. It does not create a receipt PDF yet. Routes use a deliberately small initial permission model; this is not a replacement for the full PRD permission matrix or MFA enforcement.

## Password recovery

The sign-in page includes a password reset request and completion flow. Reset requests return the same response whether or not an active account uses the supplied address. Links contain a random, single-use token that expires after 30 minutes; only a SHA-256 hash is stored. Completing a reset invalidates other reset links and existing login sessions. Requests are rate limited.

Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_FROM`, and optionally `SMTP_USER` / `SMTP_PASS` in staging and production. The transport requires TLS. In development only, if SMTP is not configured, the one-time link is printed to the API process console; never enable that fallback outside development. Apply migrations and regenerate Prisma Client after pulling schema changes.

## Production status

See [the production-readiness tracker](docs/production-readiness.md) for delivered scope, launch blockers and the evidence still required. No security, accessibility, performance, recovery or pilot acceptance gate is claimed closed by this initial build.
