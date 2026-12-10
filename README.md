<div align="center">

# 🎓 Akai School Management System

**Modular Monolith School ERP & SaaS Licensing Platform**

[![Node.js](https://img.shields.io/badge/Node.js-22%2B-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.9-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![React](https://img.shields.io/badge/React-18-61DAFB?style=for-the-badge&logo=react&logoColor=black)](https://react.dev/)
[![Vite](https://img.shields.io/badge/Vite-7-646CFF?style=for-the-badge&logo=vite&logoColor=white)](https://vitejs.dev/)
[![Express](https://img.shields.io/badge/Express-4-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![Prisma](https://img.shields.io/badge/Prisma-6-2D3748?style=for-the-badge&logo=prisma&logoColor=white)](https://www.prisma.io/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16%20RLS-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Redis](https://img.shields.io/badge/Redis-7-DC382D?style=for-the-badge&logo=redis&logoColor=white)](https://redis.io/)
[![License](https://img.shields.io/badge/License-All%20Rights%20Reserved-B91C1C?style=for-the-badge)](#license)

<p>
  <a href="#-overview">Overview</a> •
  <a href="#-project-stats">Stats</a> •
  <a href="#-architecture">Architecture</a> •
  <a href="#-current-capabilities">Capabilities</a> •
  <a href="#-quick-start">Quick Start</a> •
  <a href="#-api-surface">API Surface</a> •
  <a href="#-deployment">Deployment</a> •
  <a href="#-license">License</a>
</p>

</div>

---

> [!WARNING]
> **Development & Preview Foundation — Not Yet a Production Release**
> Akai is built from Production PRD v3.0 (19 modules, 12 launch gates `G1–G12`). While the core School ERP, SaaS licensing engine, PostgreSQL Row-Level Security (RLS), and Super Admin console are active, launch gates `G1–G12` remain open. See [`docs/production-readiness.md`](docs/production-readiness.md) for the exact scope and remaining blockers. Do not store real student, financial, or school records in preview deployments.

---

## ✨ Overview

**Akai School Management System** is a multi-tenant modular monolith designed to run both as a **standalone single-school/multi-school ERP** and as a **commercial SaaS platform** with UPI/manual order verification, ECDSA-signed offline/online license management, and WhatsApp automation.

### Operating Modes (`APP_MODE`)

| Mode | Purpose | Primary Interfaces |
| :--- | :--- | :--- |
| **`standalone`** | Self-hosted school workspace with first-run browser/CLI school & admin setup | School ERP (`apps/web`) + REST API (`apps/api`) |
| **`saas`** | Multi-customer SaaS storefront, customer billing portal, licensing engine & platform admin | Public Site & Customer Portal (`apps/web`) + Super Admin Console (`apps/saas-admin`) + API |

### Monorepo Workspaces

| Package / App | Dev Port | Stack | Role |
| :--- | :---: | :--- | :--- |
| [`apps/web`](apps/web) | `5173` | React 18, Vite 7, Bootstrap 5, TS | School ERP dashboard, Public landing/pricing, & Customer Portal |
| [`apps/saas-admin`](apps/saas-admin) | `5174` | React 18, Vite 7, Bootstrap 5, TS | Super Admin Console (orders, UTR verify, licenses, WhatsApp, plans) |
| [`apps/api`](apps/api) | `4000` | Express 4, Prisma 6, Zod, Pino, Argon2id | Core API, RBAC, tenant RLS transactions, scheduler & static web host |
| [`packages/contracts`](packages/contracts) | — | TypeScript | Shared domain contracts across API, Web, and SaaS Admin |
| [`infra/cloudflare-cron`](infra/cloudflare-cron) | — | Cloudflare Workers | Scheduled trigger calling `/api/v1/internal/cron/run` via `CRON_SECRET` |

---

## 📊 Project Stats

_Verified against the repository on 2026-12-10 (`d1788cd`)._

| Metric | Current Value |
| :--- | :--- |
| **Workspaces & Infra** | `4` npm workspaces (`api`, `web`, `saas-admin`, `contracts`) + `1` Cloudflare Cron Worker |
| **TypeScript Source** | `66` `.ts`/`.tsx` files (`14` web pages, `2` super-admin page modules) |
| **API Surface** | `87` endpoints under `/api/v1` across `12` route modules + internal cron |
| **Database Schema** | `33` Prisma models · `20` enums · `6` SQL migrations (`0001`–`0006`) |
| **Production Bundles** | `@akai/web` `347.12 kB` JS · `@akai/saas-admin` `209.62 kB` JS (`npm run build`) |
| **Checks & Tests** | `check:no-gateway` pass · `typecheck` pass · `npm test` `15/15` unit tests pass (`1` live DB/Redis integration suite skipped without `RUN_INTEGRATION_TESTS=1`) |

> See [`docs/production-readiness.md`](docs/production-readiness.md) for the exact scope and open launch gates (`G1–G12`).

---

## 🏗 Architecture

```mermaid
flowchart LR
    Web["@akai/web<br/>School ERP & Customer Portal<br/>(:5173)"] -->|Cookie + CSRF + Origin| API
    Admin["@akai/saas-admin<br/>Super Admin Console<br/>(:5174)"] -->|Cookie + CSRF + Origin| API
    Cron["Cloudflare Cron Worker<br/>(infra/cloudflare-cron)"] -->|Bearer CRON_SECRET| API

    API["@akai/api<br/>Express 4 + Zod + Pino<br/>(:4000)"] --> PG[("PostgreSQL 16<br/>RLS + Non-Superuser Role")]
    API --> Redis[("Redis 7<br/>Sessions & Rate State")]
    API --> Mail["SMTP (TLS)<br/>Password Reset"]
    API --> WA["WhatsApp Provider<br/>Sandbox / Meta Webhook"]
```

---

## 🚀 Current Capabilities

<table>
  <tr>
    <td width="50%" valign="top">

### 🏫 School ERP (`apps/web`)
- **Overview Dashboard**: Live active student counts, daily attendance %, today's offline fee total, class count, pending invoices count, and upcoming events.
- **Students & Admissions**: Tenant-scoped directory, admission creation, and CSV import/export.
- **Academics & Attendance**: Classes, section rosters, and daily bulk attendance capture.
- **Offline Fees & Ledger**:
  - Invoice listing and creation.
  - Idempotent staff-entered payments (`Idempotency-Key`), due-date invoice allocation, and student surplus credit.
  - **Zero Payment Gateway**: Enforced via `npm run check:no-gateway` (no online gateway dependencies or webhooks).
- **Generic Module Workspaces**: Backed by `SchoolModuleRecord` CRUD APIs for `Staff`, `Timetable`, `Examinations`, `Homework`, `Accounting`, `Library`, `Transport`, `Hostel`, `Messages`, `Website`, and `Settings`.
- **School Settings, Reports & Help**: Configurable school profile/timezone, installation ID lookup, reporting views, and in-app help.

    </td>
    <td width="50%" valign="top">

### 💼 SaaS & Licensing Platform (`apps/saas-admin` & Portal)
- **Public Storefront**: Landing, pricing, plan comparison, coupon validation, and school registration (`apps/web`).
- **Customer Portal**: Profile management, UPI/manual order placement with QR code generation (`qrcode`), UTR submission, auto-refresh while pending, invoice viewing, Installation ID generation/binding, renewals, license transfer requests, and direct School ERP dashboard launch/exit.
- **Super Admin Console (`apps/saas-admin`)**:
  - **Orders & UTR Verification**: Confirm payments, issue invoices, process refunds, and delete single/bulk orders.
  - **ECDSA P-256 Licensing**: Sign, activate, validate, deactivate, renew, revoke, and approve license transfers (`k1` key rotation support).
  - **WhatsApp Automation**: Configurable `sandbox` or `meta` provider, encrypted credentials, templates, inbound webhook verification (`X-Hub-Signature-256`), and simulation tools.
  - **Catalog, Customers & Audit**: Plans, coupons, UPI/bank configuration, customer status & full customer data purge, reports, and platform audit log management (including single/bulk log cleanup).

    </td>
  </tr>
</table>

### 🔐 Security, Tenancy & Data Integrity

| Control | Implementation |
| :--- | :--- |
| **Database Isolation** | PostgreSQL Row-Level Security (RLS) enabled and forced via `0001_initial`–`0006_allow_platform_audit_delete` migrations using `forTenant()` and a non-superuser `akai_app` role (no `BYPASSRLS`). |
| **Authentication** | Argon2id password hashing + Redis-backed `HttpOnly` sessions (`akai.sid`) with rolling 30-minute idle and 12-hour absolute expiration. |
| **CSRF & Origin Guard** | `X-CSRF-Token` validation (`timingSafeEqual`) + strict `Origin` allowlist on all browser state-changing requests. |
| **Password Recovery** | Single-use SHA-256 hashed reset tokens with 30-minute TTL, rate limiting, session revocation, and TLS SMTP delivery (dev console fallback outside staging/prod). |
| **HTTP Hardening** | Helmet CSP, HSTS (production), `Referrer-Policy`, `Permissions-Policy`, `X-Request-Id` tracing, Pino credential redaction, and `express-rate-limit`. |
| **Audit & Ledger Safety** | Append-only database triggers on `AuditLog` and `FinancialEvent`; encrypted WhatsApp tokens via `WHATSAPP_ENCRYPTION_KEY`. |

---

## 📂 Repository Structure

```text
.
├── apps/
│   ├── api/                 # Express 4 API, auth/RBAC, SaaS engine, Prisma tenant helpers, unit & integration tests
│   ├── web/                 # React 18 School ERP, public site, and customer portal
│   └── saas-admin/          # React 18 Super Admin SaaS console
├── packages/
│   └── contracts/           # Shared TypeScript contracts (@akai/contracts)
├── prisma/
│   ├── schema.prisma        # 33 models, 20 enums (School ERP + SaaS Licensing + WhatsApp + Jobs)
│   └── migrations/          # 0001_initial through 0006_allow_platform_audit_delete
├── infra/
│   └── cloudflare-cron/     # Cloudflare Worker scheduled trigger for /api/v1/internal/cron/run
├── docker/postgres/init/    # Local PostgreSQL bootstrap scripts
├── docs/
│   └── production-readiness.md
├── scripts/
│   ├── check-no-gateway.mjs
│   └── create-initial-migration.sh
├── compose.yaml             # Local PostgreSQL 16.6 + Redis 7.4
└── render.yaml              # Render Blueprint (API+Web, SaaS Admin static site, Key Value)
```

---

## ⚡ Quick Start (Local Development)

**Prerequisites:** Node.js `22+`, `npm`, and Docker Compose.

1. **Configure environment variables**
   ```bash
   cp .env.example .env
   ```
   Replace `SESSION_SECRET` in `.env` with a random string of at least 32 characters.

2. **Start PostgreSQL 16 & Redis 7**
   ```bash
   docker compose up -d
   ```

3. **Install dependencies & initialize the database**
   ```bash
   npm install
   npm run db:generate
   npm run db:baseline
   npm run db:migrate
   ```

4. **Launch all workspaces (`api`, `web`, `saas-admin`)**
   ```bash
   npm run dev
   ```
   - **School ERP / Public Web:** `http://localhost:5173`
   - **Super Admin Console:** `http://localhost:5174`
   - **API Server:** `http://localhost:4000`

   > [!TIP]
   > On a fresh database, opening `http://localhost:5173` automatically presents **Set up your school** in the browser, locking setup permanently once the first school and admin are created. You can also provision via CLI using `npm run setup:school` with `SETUP_SCHOOL_NAME`, `SETUP_SCHOOL_SLUG`, `SETUP_ADMIN_NAME`, `SETUP_ADMIN_EMAIL`, and a 14+ character `SETUP_ADMIN_PASSWORD`.

### Workspace Scripts

| Script | Description |
| :--- | :--- |
| `npm run dev` | Builds contracts and runs `api`, `web`, and `saas-admin` concurrently |
| `npm run build` | Builds all workspace packages |
| `npm run typecheck` | Runs TypeScript checks across contracts and all apps |
| `npm test` | Builds contracts and runs `@akai/api` unit & integration tests |
| `npm run check:no-gateway` | Verifies zero payment gateway packages or routes exist in source/manifests |
| `npm run db:generate` | Generates Prisma Client |
| `npm run db:baseline` | Creates/baselines initial migration (`scripts/create-initial-migration.sh`) |
| `npm run db:migrate` | Applies pending Prisma migrations (`prisma migrate deploy`) |
| `npm run db:studio` | Opens Prisma Studio |
| `npm run setup:school` | CLI bootstrap for initial school & administrator |
| `npm run user:set` | Creates or updates a `school_admin`, `customer`, or `super_admin` account via CLI |

---

## 🔌 API Surface

All endpoints are mounted under `/api/v1`.

<details>
<summary><strong>Click to expand implemented API endpoints</strong></summary>

#### Health & Internal Cron
- `GET /api/v1/healthz` · `GET /api/v1/readyz`
- `POST /api/v1/internal/cron/run` *(Bearer `CRON_SECRET`)*

#### Auth & Session (`/api/v1/auth`)
- `GET /api/v1/auth/csrf`
- `GET|POST /api/v1/auth/setup` · `GET|POST /api/v1/auth/super-admin-setup`
- `POST /api/v1/auth/login` · `POST /api/v1/auth/super-admin-login` · `POST /api/v1/auth/logout`
- `GET /api/v1/auth/me` · `POST /api/v1/auth/switch-school`
- `POST /api/v1/auth/password-reset/request` · `POST /api/v1/auth/password-reset/complete`

#### School ERP (`/api/v1/...`)
- `GET /api/v1/school/dashboard` · `GET|PATCH /api/v1/school/settings`
- `GET|POST /api/v1/students`
- `GET|POST /api/v1/academics/classes` · `GET /api/v1/academics/sections/:sectionId/roster`
- `POST /api/v1/attendance/bulk`
- `GET|POST /api/v1/fees/invoices` · `POST /api/v1/fees/payments` *(requires `Idempotency-Key`)*
- `GET|POST /api/v1/workspaces/:module` · `PATCH|DELETE /api/v1/workspaces/:module/:id`

#### SaaS Public, Customer & Licensing
- `GET /api/v1/public/plans` · `GET /api/v1/public/license-public-keys`
- `POST /api/v1/public/coupons/validate` · `POST /api/v1/public/register` · `POST /api/v1/public/orders`
- `GET|POST /api/v1/public/webhooks/whatsapp`
- `POST /api/v1/licenses/activate` · `POST /api/v1/licenses/validate` · `POST /api/v1/licenses/deactivate`
- `GET /api/v1/customer/overview` · `PATCH /api/v1/customer/profile` · `GET /api/v1/customer/invoices/:invoiceId`
- `POST /api/v1/customer/orders/:orderId/submit-utr` · `POST /api/v1/customer/subscriptions/:subscriptionId/installation-id`
- `POST /api/v1/customer/subscriptions/:subscriptionId/renew` · `POST /api/v1/customer/licenses/transfer-request`
- `POST /api/v1/customer/school/launch` · `POST /api/v1/customer/school/exit`

#### Super Admin (`/api/v1/super-admin`)
- `GET /api/v1/super-admin/overview` · `GET /api/v1/super-admin/reports` · `POST /api/v1/super-admin/scheduler/run`
- `DELETE /api/v1/super-admin/reports/audit-logs/:id` · `POST /api/v1/super-admin/reports/audit-logs/bulk-delete` · `DELETE /api/v1/super-admin/reports/audit-logs`
- `GET|POST /api/v1/super-admin/plans` · `PATCH|DELETE /api/v1/super-admin/plans/:id`
- `GET|POST /api/v1/super-admin/coupons` · `PATCH /api/v1/super-admin/coupons/:id`
- `GET|PUT /api/v1/super-admin/billing-config`
- `GET /api/v1/super-admin/customers` · `GET|DELETE /api/v1/super-admin/customers/:id` · `PATCH /api/v1/super-admin/customers/:id/status`
- `GET|DELETE /api/v1/super-admin/orders` · `DELETE /api/v1/super-admin/orders/:id` · `POST /api/v1/super-admin/orders/:id/confirm-payment` · `POST /api/v1/super-admin/orders/:id/refund`
- `GET /api/v1/super-admin/licenses` · `POST /api/v1/super-admin/licenses/issue` · `POST /api/v1/super-admin/licenses/transfer`
- `POST /api/v1/super-admin/licenses/transfers/:transferId/approve` · `POST /api/v1/super-admin/licenses/:id/revoke` · `POST /api/v1/super-admin/licenses/:id/renew`
- `GET|PUT /api/v1/super-admin/whatsapp/config` · `GET|POST /api/v1/super-admin/whatsapp/templates`
- `GET /api/v1/super-admin/whatsapp/messages` · `POST /api/v1/super-admin/whatsapp/send` · `POST /api/v1/super-admin/whatsapp/simulate-inbound`

</details>

<details>
<summary><strong>Click to expand environment configuration reference (<code>.env.example</code>)</strong></summary>

| Variable | Purpose |
| :--- | :--- |
| `APP_MODE` | `standalone` or `saas` |
| `NODE_ENV`, `PORT` | Runtime environment (`development`/`test`/`staging`/`production`) and API port (`4000`) |
| `DATABASE_URL`, `REDIS_URL` | PostgreSQL 16 (non-superuser role) and Redis 7 connection strings |
| `SESSION_SECRET` | 32+ character secret for `express-session` |
| `PUBLIC_APP_URL`, `PUBLIC_ADMIN_URL`, `CORS_ORIGINS` | Allowed browser origins (HTTPS required outside development) |
| `COOKIE_SAMESITE`, `COOKIE_DOMAIN`, `TRUSTED_PROXY_CIDRS` | Cross-origin cookie and reverse-proxy configuration |
| `WHATSAPP_PROVIDER`, `WHATSAPP_ENCRYPTION_KEY` | `sandbox` or `meta` + 32+ char encryption key for Meta tokens |
| `CRON_SECRET` | 32+ char bearer secret for `/api/v1/internal/cron/run` |
| `LICENSE_ACTIVE_KID`, `LICENSE_SIGNING_PRIVATE_KEY_PEM`, `LICENSE_PUBLIC_KEYS_JSON` | ECDSA P-256 license signing & key rotation |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `SMTP_FROM` | TLS SMTP configuration for password recovery emails |

</details>

---

## ☁️ Deployment

### Render Blueprint (`render.yaml`)
`render.yaml` provisions a preview deployment in `APP_MODE=saas` with:
1. **`akai-school-management-system`** — Node web service building `@akai/contracts`, Prisma Client, `@akai/api`, and serving `@akai/web` (`/api/v1/readyz` health check).
2. **`akai-saas-admin`** — Static site publishing `apps/saas-admin/dist` with SPA rewrites (`VITE_API_BASE` configured per deployment).
3. **`akai-school-sessions`** — Free Redis-compatible Key Value store.

> [!NOTE]
> The Compose credentials and free Render plan are for **development and temporary preview only**. Production deployments require managed PostgreSQL 16 (least-privilege non-superuser role), managed Redis 7, TLS everywhere, persistent private file storage, secret management, automated backups, monitoring, and a dedicated worker process.

### Cloudflare Cron Worker (`infra/cloudflare-cron`)
Deploy `infra/cloudflare-cron` with `API_BASE_URL` and `CRON_SECRET` configured so scheduled triggers execute `POST /api/v1/internal/cron/run` for subscription expiry and WhatsApp retry passes.

---

## 📜 License

**All Rights Reserved.**

```text
Copyright © 2026 Abdurrahman. All Rights Reserved.

Unauthorized copying, modification, distribution, sublicensing, or commercial
use of this software and its source files, via any medium, is strictly
prohibited without explicit prior written permission from Abdurrahman.
```

---

<div align="center">

**Build by Abdurrahman**

<sub>© 2026 Abdurrahman · All Rights Reserved</sub>

</div>
