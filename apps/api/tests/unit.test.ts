import assert from 'node:assert/strict';
import test from 'node:test';
import {
  adminConfirmPaymentSchema,
  calculateOrderTotals,
  currencyAmountSchema,
  customerRegisterSchema,
  installationIdSchema,
  utrSubmissionSchema,
  whatsappPhoneSchema,
} from '@akai/contracts';
import {
  computeTransferExpiry,
  encodeDeactivationProof,
  getPublicLicenseKeys,
  parseAndVerifyDeactivationProof,
  signLicensePayload,
  verifyLicenseKey,
} from '../src/saas/license-crypto.js';
import { buildUpiPaymentUri } from '../src/saas/upi-billing.js';
import { verifyMetaWebhookSignature } from '../src/saas/whatsapp-service.js';
import { createHmac } from 'node:crypto';
import { getSessionCookieOptions } from '../src/env.js';
import { parseTrustProxy } from '../src/lib/http.js';
import { extractUpcomingEvents, schoolLocalDate } from '../src/lib/date.js';
import { escapeCsvCell, parseCsv } from '../../web/src/lib/csv.js';
import { TAB_PATHS, pathToPublicPage, pathToTab, publicPageToPath, tabToPath } from '../../web/src/lib/routes.js';
import { DEMO_STUDENTS, DEMO_WORKSPACES } from '../../web/src/lib/demo-data.js';
import { formatCurrency, formatPaise, generateInstallationId } from '../../web/src/lib/format.js';
import { initialSetupSchema } from '../src/lib/initial-setup.js';
import { seedUserSchema } from '../src/lib/user-seed.js';

test('parseTrustProxy handles empty, numeric hop counts, and CIDR lists', () => {
  assert.equal(parseTrustProxy(''), false);
  assert.equal(parseTrustProxy('1'), 1);
  assert.equal(parseTrustProxy(' 2 '), 2);
  assert.deepEqual(parseTrustProxy('10.0.0.1, 127.0.0.1'), ['10.0.0.1', '127.0.0.1']);
});

test('currencyAmountSchema enforces 0.01 minimum and at most two decimals', () => {
  assert.equal(currencyAmountSchema.safeParse(0.01).success, true);
  assert.equal(currencyAmountSchema.safeParse(19.99).success, true);
  assert.equal(currencyAmountSchema.safeParse(100_000_000).success, true);

  assert.equal(currencyAmountSchema.safeParse(0).success, false);
  assert.equal(currencyAmountSchema.safeParse(0.004).success, false);
  assert.equal(currencyAmountSchema.safeParse(1.005).success, false);
  assert.equal(currencyAmountSchema.safeParse(-10).success, false);
});

test('schoolLocalDate formats dates in the configured school timezone', () => {
  const instant = new Date('2026-12-08T19:00:00.000Z');
  assert.equal(schoolLocalDate('UTC', instant), '2026-12-08');
  assert.equal(schoolLocalDate('Asia/Kolkata', instant), '2026-12-09');
});

test('escapeCsvCell neutralizes spreadsheet formula injection', () => {
  assert.equal(escapeCsvCell('=SUM(A1)'), '"\'=SUM(A1)"');
  assert.equal(escapeCsvCell('+123'), '"\'+123"');
  assert.equal(escapeCsvCell('-cmd'), '"\'-cmd"');
  assert.equal(escapeCsvCell('@evil'), '"\'@evil"');
  assert.equal(escapeCsvCell('\tval'), '"\'\tval"');
  assert.equal(escapeCsvCell('Ada "Lovelace"'), '"Ada ""Lovelace"""');
});

test('parseCsv parses quoted fields, commas, and multiline cells without trailing empty cells', () => {
  const rows = parseCsv('admissionNumber,firstName,lastName\r\n"ADM,1","Ada","Lovelace"\r\nADM2,"Grace\nHopper",');
  assert.deepEqual(rows, [
    ['admissionNumber', 'firstName', 'lastName'],
    ['ADM,1', 'Ada', 'Lovelace'],
    ['ADM2', 'Grace\nHopper', ''],
  ]);
});

test('initialSetupSchema normalizes slug/email and enforces 8-char password', () => {
  const valid = initialSetupSchema.safeParse({
    schoolName: ' Akai Public School ',
    schoolSlug: ' Akai-Main ',
    adminName: ' Ada Lovelace ',
    adminEmail: 'ADMIN@EXAMPLE.TEST',
    adminPassword: 'Password8!',
  });
  assert.equal(valid.success, true);
  if (valid.success) {
    assert.equal(valid.data.schoolSlug, 'akai-main');
    assert.equal(valid.data.adminEmail, 'admin@example.test');
  }

  assert.equal(
    initialSetupSchema.safeParse({
      schoolName: 'Akai',
      schoolSlug: 'bad slug!',
      adminName: 'Ada',
      adminEmail: 'admin@example.test',
      adminPassword: 'Password8!',
    }).success,
    false,
  );
  assert.equal(
    initialSetupSchema.safeParse({
      schoolName: 'Akai',
      schoolSlug: 'akai',
      adminName: 'Ada',
      adminEmail: 'admin@example.test',
      adminPassword: '1234567',
    }).success,
    false,
  );
});

test('seedUserSchema normalizes email, enforces 8-char password, and checks customer WhatsApp', () => {
  const admin = seedUserSchema.safeParse({ email: ' Baba@Example.com ', password: 'Password8!' });
  assert.equal(admin.success, true);
  if (admin.success) {
    assert.equal(admin.data.email, 'baba@example.com');
    assert.equal(admin.data.role, 'school_admin');
  }
  assert.equal(seedUserSchema.safeParse({ email: 'baba@example.com', password: 'short' }).success, false);
  assert.equal(seedUserSchema.safeParse({ email: 'baba@example.com', password: 'Password8!', role: 'customer' }).success, false);
  assert.equal(seedUserSchema.safeParse({ email: 'baba@example.com', password: 'Password8!', role: 'customer', whatsappNumber: '9876543210' }).success, true);
});

test('tab route helpers round-trip all tabs and normalize paths', () => {
  for (const [tab, path] of Object.entries(TAB_PATHS)) {
    assert.equal(tabToPath(tab), path);
    assert.equal(pathToTab(path), tab);
  }
  assert.equal(pathToTab('/Students/'), 'Students');
  assert.equal(pathToTab('/import-export/'), 'Import & export');
  assert.equal(pathToTab('/overview'), 'Overview');
  assert.equal(pathToTab('/unknown-path'), 'Overview');
  assert.equal(tabToPath('Unknown'), '/');
  assert.equal(pathToPublicPage('/'), 'landing');
  assert.equal(pathToPublicPage('/pricing'), 'landing');
  assert.equal(pathToPublicPage('/register'), 'register');
  assert.equal(pathToPublicPage('/guide/'), 'guide');
  assert.equal(pathToPublicPage('/FAQ'), 'faq');
  assert.equal(pathToPublicPage('/students'), 'login');
  assert.equal(publicPageToPath('landing'), '/');
  assert.equal(publicPageToPath('guide'), '/guide');
  assert.equal(publicPageToPath('faq'), '/faq');
  assert.equal(publicPageToPath('login'), '/login');
});

test('demo seed covers students and all 10 workspace modules', () => {
  assert.equal(DEMO_STUDENTS.length, 5);
  assert.deepEqual(Object.keys(DEMO_WORKSPACES).sort(), [
    'accounting',
    'examinations',
    'homework',
    'hostel',
    'library',
    'messages',
    'staff',
    'timetable',
    'transport',
    'website',
  ]);
  for (const rows of Object.values(DEMO_WORKSPACES)) {
    assert.ok(rows.length >= 2);
  }
});

test('extractUpcomingEvents filters past dates, sorts ascending, and caps results', () => {
  const events = extractUpcomingEvents(
    [
      { id: '1', module: 'examinations', title: 'Past Exam', fields: { date: '2026-12-01' } },
      { id: '2', module: 'examinations', title: 'Term 1 Exam', fields: { date: '2026-12-20' } },
      { id: '3', module: 'messages', title: 'PTM Notice', fields: { publishDate: '2026-12-12' } },
      { id: '4', module: 'homework', title: 'Math Sheet', fields: { dueDate: '2026-12-10' } },
    ],
    '2026-12-09',
  );
  assert.deepEqual(
    events.map((e) => ({ id: e.id, tab: e.tab, date: e.date })),
    [
      { id: '4', tab: 'Homework', date: '2026-12-10' },
      { id: '3', tab: 'Messages', date: '2026-12-12' },
      { id: '2', tab: 'Examinations', date: '2026-12-20' },
    ],
  );
});

test('formatCurrency formats INR, USD, and falls back for invalid codes', () => {
  assert.match(formatCurrency(12000, 'INR'), /12,000/);
  assert.match(formatCurrency(12.5, 'USD'), /\$12\.50/);
  assert.equal(formatCurrency(99, 'INVALID'), 'INVALID 99.00');
  assert.match(formatPaise(99900, 'INR'), /999/);
});

test('ECDSA P-256 license signing, tamper detection, deactivation proof, and transfer policies', () => {
  const keys = getPublicLicenseKeys();
  assert.equal(keys.algorithm, 'ECDSA-P256-SHA256');
  assert.ok(keys.keys.length >= 1);

  const now = new Date('2026-12-09T10:00:00.000Z');
  const expiresAt = new Date('2027-01-09T10:00:00.000Z');
  const signed = signLicensePayload({
    licenseId: '11111111-1111-4111-8111-111111111111',
    licenseNumber: 'LIC-202612-ABCDEF',
    productCode: 'AKAI',
    installationId: 'AKAI-INST-1234-ABCD-5678',
    planCode: 'AKAI-MONTHLY',
    planName: 'Starter Monthly',
    maxActivations: 1,
    features: ['WhatsApp delivery'],
    issuedAt: now.toISOString(),
    expiresAt: expiresAt.toISOString(),
  });

  assert.ok(signed.licenseKey.startsWith('AKAI-LIC-'));
  const verified = verifyLicenseKey(signed.licenseKey);
  assert.equal(verified.valid, true);
  if (verified.valid) {
    assert.equal(verified.payload.installationId, 'AKAI-INST-1234-ABCD-5678');
  }

  // Tamper payload JSON (extend expiry) while keeping original ECDSA signature
  const [prefixAndPayload, sigPart] = signed.licenseKey.split('.');
  const decodedJson = Buffer.from(prefixAndPayload!.slice('AKAI-LIC-'.length), 'base64url').toString('utf8');
  const extendedJson = decodedJson.replace('2027-01-09', '2099-01-09');
  assert.notEqual(extendedJson, decodedJson);
  const tampered = `AKAI-LIC-${Buffer.from(extendedJson, 'utf8').toString('base64url')}.${sigPart}`;
  assert.equal(verifyLicenseKey(tampered).valid, false);

  // Deactivation proof verification
  const deactCode = encodeDeactivationProof({
    type: 'deactivation',
    oldInstallationId: 'AKAI-INST-1234-ABCD-5678',
    oldLicenseKey: signed.licenseKey,
    deactivatedAt: '2026-12-15T10:00:00.000Z',
  });
  const parsedDeact = parseAndVerifyDeactivationProof(deactCode);
  assert.equal(parsedDeact.valid, true);

  // Transfer expiry policies
  const transferNow = new Date('2026-12-20T10:00:00.000Z');
  const keepRes = computeTransferExpiry(expiresAt, 'keep_expiry', new Date('2026-12-15T10:00:00.000Z'), transferNow);
  assert.equal(keepRes.ok, true);
  if (keepRes.ok) assert.equal(keepRes.newExpiresAt.toISOString(), expiresAt.toISOString());

  const resetRes = computeTransferExpiry(expiresAt, 'reset_from_transfer', new Date('2026-12-15T10:00:00.000Z'), transferNow);
  assert.equal(resetRes.ok, true);
  if (resetRes.ok) assert.ok(resetRes.newExpiresAt.getTime() > expiresAt.getTime());
});

test('SaaS contracts normalize WhatsApp phones, validate Installation IDs, compute GST/coupons, and build UPI URIs', () => {
  assert.equal(whatsappPhoneSchema.parse('9876543210'), '+919876543210');
  assert.equal(whatsappPhoneSchema.parse('+91 98765-43210'), '+919876543210');
  assert.equal(whatsappPhoneSchema.safeParse('123').success, false);

  assert.equal(installationIdSchema.parse('akai-inst-12ab-34cd-56ef'), 'AKAI-INST-12AB-34CD-56EF');
  assert.equal(installationIdSchema.safeParse('INVALID-1234').success, false);

  const totals = calculateOrderTotals(100_000, 1800, { discountType: 'percent', discountValue: 20 });
  assert.deepEqual(totals, { subtotalPaise: 100_000, discountPaise: 20_000, taxablePaise: 80_000, gstPaise: 14_400, totalPaise: 94_400 });

  const uri = buildUpiPaymentUri({ upiVpa: 'akai@okaxis', upiPayeeName: 'Akai Soft', amountPaise: 94_400, orderNumber: 'ORD-202612-001' });
  assert.match(uri, /^upi:\/\/pay\?/);
  assert.match(uri, /pa=akai%40okaxis/);
  assert.match(uri, /am=944\.00/);

  const reg = customerRegisterSchema.parse({
    name: 'Admin User',
    email: 'Admin@School.org',
    password: 'Password123',
    whatsappNumber: '9876543210',
    companyOrSchoolName: 'Greenway School',
    billingAddress: 'Pune, MH',
  });
  assert.equal(reg.email, 'admin@school.org');
  assert.equal(reg.billingAddress, 'Pune, MH');

  const utrBlankInstall = utrSubmissionSchema.parse({ utrOrReference: '123456', installationId: '   ' });
  assert.equal(utrBlankInstall.installationId, undefined);
  const utrWithInstall = utrSubmissionSchema.parse({ utrOrReference: '123456', installationId: 'akai-inst-12ab-34cd-56ef' });
  assert.equal(utrWithInstall.installationId, 'AKAI-INST-12AB-34CD-56EF');

  const confirmWithInstall = adminConfirmPaymentSchema.parse({
    utrOrReference: '123456',
    reason: 'Verified',
    installationId: 'akai-inst-1111-2222-3333',
  });
  assert.equal(confirmWithInstall.installationId, 'AKAI-INST-1111-2222-3333');
});

test('Meta WhatsApp webhook signature verification enforces exact HMAC-SHA256', () => {
  const payload = Buffer.from('{"entry":[]}', 'utf8');
  const secret = 'test-meta-app-secret';
  const validSig = `sha256=${createHmac('sha256', secret).update(payload).digest('hex')}`;
  assert.equal(verifyMetaWebhookSignature(payload, validSig, secret), true);
  assert.equal(verifyMetaWebhookSignature(payload, 'sha256=deadbeef', secret), false);
  assert.equal(verifyMetaWebhookSignature(payload, undefined, secret), false);
});

test('getSessionCookieOptions switches cleanly between localhost HTTP and Render cross-origin HTTPS', () => {
  assert.deepEqual(getSessionCookieOptions('development', 'lax', undefined), {
    httpOnly: true,
    secure: false,
    sameSite: 'lax',
  });
  assert.deepEqual(getSessionCookieOptions('production', 'none', '.example.com'), {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    domain: '.example.com',
  });
});

test('generateInstallationId produces a valid Installation ID', () => {
  const id = generateInstallationId();
  assert.equal(installationIdSchema.safeParse(id).success, true);
});
