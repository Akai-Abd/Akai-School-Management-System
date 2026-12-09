import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import argon2 from 'argon2';

const enabled = process.env.RUN_INTEGRATION_TESTS === '1';

test('API, PostgreSQL RLS, auth, attendance, and fee accounting integration', { skip: !enabled }, async (t) => {
  const [{ createApp }, { forTenant, prisma }, { env }] = await Promise.all([
    import('../src/app.js'),
    import('../src/db.js'),
    import('../src/env.js'),
  ]);

  const { app, redis } = createApp();
  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;
  const origin = env.PUBLIC_APP_URL;

  const runId = Date.now().toString(36);
  let schoolAId = '';
  let schoolBId = '';
  let adminUserId = '';
  let parentUserId = '';
  let classAId = '';
  let sectionAId = '';
  let studentAId = '';
  let studentBId = '';

  const adminEmail = `admin-${runId}@example.test`;
  const parentEmail = `parent-${runId}@example.test`;
  const password = 'CorrectHorseBatteryStaple14!';

  before(async () => {
    const passwordHash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
    const schoolA = await prisma.school.create({ data: { name: `School A ${runId}`, slug: `school-a-${runId}` } });
    const schoolB = await prisma.school.create({ data: { name: `School B ${runId}`, slug: `school-b-${runId}` } });
    schoolAId = schoolA.id;
    schoolBId = schoolB.id;

    const admin = await prisma.user.create({ data: { name: 'Test Admin', email: adminEmail, passwordHash } });
    const parent = await prisma.user.create({ data: { name: 'Test Parent', email: parentEmail, passwordHash } });
    adminUserId = admin.id;
    parentUserId = parent.id;

    await prisma.schoolMembership.createMany({
      data: [
        { schoolId: schoolAId, userId: adminUserId, role: 'school_admin' },
        { schoolId: schoolAId, userId: parentUserId, role: 'parent' },
      ],
    });

    const classB = await forTenant(schoolBId, (tx) =>
      tx.schoolClass.create({
        data: { schoolId: schoolBId, name: 'Class B1', sections: { create: [{ name: 'A' }] } },
        include: { sections: true },
      }),
    );
    const studentB = await forTenant(schoolBId, (tx) =>
      tx.student.create({
        data: {
          schoolId: schoolBId,
          admissionNumber: `B-${runId}`,
          firstName: 'Hidden',
          lastName: 'Student',
          classId: classB.id,
          sectionId: classB.sections[0]!.id,
        },
      }),
    );
    studentBId = studentB.id;
  });

  after(async () => {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await Promise.allSettled([redis.quit(), prisma.$disconnect()]);
  });

  async function loginAs(email: string) {
    const csrfRes = await fetch(`${baseUrl}/api/v1/auth/csrf`);
    assert.equal(csrfRes.status, 200);
    const initialCookie = csrfRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    const { csrfToken: preLoginCsrf } = (await csrfRes.json()) as { csrfToken: string };

    const loginRes = await fetch(`${baseUrl}/api/v1/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: initialCookie, 'X-CSRF-Token': preLoginCsrf },
      body: JSON.stringify({ email, password }),
    });
    assert.equal(loginRes.status, 200);
    const sessionCookie = loginRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    const body = (await loginRes.json()) as { csrfToken: string };
    return { cookie: sessionCookie, csrfToken: body.csrfToken };
  }

  await t.test('serves health endpoints and SPA HTML', async () => {
    const health = await fetch(`${baseUrl}/api/v1/healthz`);
    assert.equal(health.status, 200);
    const html = await fetch(`${baseUrl}/`);
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-type') || '', /text\/html/);
    const setupStatus = await fetch(`${baseUrl}/api/v1/auth/setup`);
    assert.equal(setupStatus.status, 200);
    assert.deepEqual(await setupStatus.json(), { setupRequired: false });

    const csrfRes = await fetch(`${baseUrl}/api/v1/auth/csrf`);
    const cookie = csrfRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    const { csrfToken } = (await csrfRes.json()) as { csrfToken: string };
    const setupDenied = await fetch(`${baseUrl}/api/v1/auth/setup`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: cookie, 'X-CSRF-Token': csrfToken },
      body: JSON.stringify({
        schoolName: 'Duplicate School',
        schoolSlug: `dup-${runId}`,
        adminName: 'Attacker',
        adminEmail: `attacker-${runId}@example.test`,
        adminPassword: password,
      }),
    });
    assert.equal(setupDenied.status, 409);
  });

  await t.test('blocks parent role from reading school invoices, students, and staff workspaces', async () => {
    const parentAuth = await loginAs(parentEmail);
    const inv = await fetch(`${baseUrl}/api/v1/fees/invoices`, { headers: { Cookie: parentAuth.cookie } });
    assert.equal(inv.status, 403);
    const stu = await fetch(`${baseUrl}/api/v1/students`, { headers: { Cookie: parentAuth.cookie } });
    assert.equal(stu.status, 403);
    const staff = await fetch(`${baseUrl}/api/v1/workspaces/staff`, { headers: { Cookie: parentAuth.cookie } });
    assert.equal(staff.status, 403);
  });

  await t.test('enforces RLS isolation, validation errors, bulk attendance, and idempotent fee payments', async () => {
    const adminAuth = await loginAs(adminEmail);

    const classRes = await fetch(`${baseUrl}/api/v1/academics/classes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: adminAuth.cookie, 'X-CSRF-Token': adminAuth.csrfToken },
      body: JSON.stringify({ name: `Grade 1 ${runId}`, sections: ['A'] }),
    });
    assert.equal(classRes.status, 201);
    const classBody = (await classRes.json()) as { data: { id: string; sections: Array<{ id: string }> } };
    classAId = classBody.data.id;
    sectionAId = classBody.data.sections[0]!.id;

    const stuRes = await fetch(`${baseUrl}/api/v1/students`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: adminAuth.cookie, 'X-CSRF-Token': adminAuth.csrfToken },
      body: JSON.stringify({ admissionNumber: `A-${runId}`, firstName: 'Ada', lastName: 'Lovelace', classId: classAId, sectionId: sectionAId }),
    });
    assert.equal(stuRes.status, 201);
    studentAId = ((await stuRes.json()) as { data: { id: string } }).data.id;

    // Duplicate admission number maps to 409 Conflict instead of 500
    const dupRes = await fetch(`${baseUrl}/api/v1/students`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: adminAuth.cookie, 'X-CSRF-Token': adminAuth.csrfToken },
      body: JSON.stringify({ admissionNumber: `A-${runId}`, firstName: 'Dup', lastName: 'User', classId: classAId, sectionId: sectionAId }),
    });
    assert.equal(dupRes.status, 409);

    // Cross-tenant RLS isolation: School A cannot see School B's student
    const visibleInA = await forTenant(schoolAId, (tx) => tx.student.findUnique({ where: { id: studentBId } }));
    assert.equal(visibleInA, null);

    // Invalid UUID and invalid date return 400, not 500
    const badSection = await fetch(`${baseUrl}/api/v1/academics/sections/not-a-uuid/roster`, { headers: { Cookie: adminAuth.cookie } });
    assert.equal(badSection.status, 400);
    const badDate = await fetch(`${baseUrl}/api/v1/academics/sections/${sectionAId}/roster?date=2026-02-31`, { headers: { Cookie: adminAuth.cookie } });
    assert.equal(badDate.status, 400);

    // Bulk attendance upsert
    const attRes = await fetch(`${baseUrl}/api/v1/attendance/bulk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: adminAuth.cookie, 'X-CSRF-Token': adminAuth.csrfToken },
      body: JSON.stringify({ date: '2026-12-09', sectionId: sectionAId, entries: [{ studentId: studentAId, status: 'late', note: 'Bus delay' }] }),
    });
    assert.equal(attRes.status, 200);

    // Invoice + payment idempotency & rounding validation
    const invRes = await fetch(`${baseUrl}/api/v1/fees/invoices`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: adminAuth.cookie, 'X-CSRF-Token': adminAuth.csrfToken, 'Idempotency-Key': `inv-${runId}` },
      body: JSON.stringify({ studentId: studentAId, description: 'Term 1 fee', amount: 100, dueDate: '2026-12-31' }),
    });
    assert.equal(invRes.status, 201);

    const badAmount = await fetch(`${baseUrl}/api/v1/fees/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: adminAuth.cookie, 'X-CSRF-Token': adminAuth.csrfToken, 'Idempotency-Key': `bad-${runId}` },
      body: JSON.stringify({ studentId: studentAId, amount: 0.004, method: 'cash' }),
    });
    assert.equal(badAmount.status, 400);

    const payKey = `pay-${runId}`;
    const payRes1 = await fetch(`${baseUrl}/api/v1/fees/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: adminAuth.cookie, 'X-CSRF-Token': adminAuth.csrfToken, 'Idempotency-Key': payKey },
      body: JSON.stringify({ studentId: studentAId, amount: 120.5, method: 'cash' }),
    });
    assert.equal(payRes1.status, 201);

    const payReplay = await fetch(`${baseUrl}/api/v1/fees/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: adminAuth.cookie, 'X-CSRF-Token': adminAuth.csrfToken, 'Idempotency-Key': payKey },
      body: JSON.stringify({ studentId: studentAId, amount: 120.5, method: 'cash' }),
    });
    assert.equal(payReplay.status, 200);
    assert.equal(((await payReplay.json()) as { replay: boolean }).replay, true);

    const payConflict = await fetch(`${baseUrl}/api/v1/fees/payments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: adminAuth.cookie, 'X-CSRF-Token': adminAuth.csrfToken, 'Idempotency-Key': payKey },
      body: JSON.stringify({ studentId: studentAId, amount: 99, method: 'cash' }),
    });
    assert.equal(payConflict.status, 409);

    const examCreate = await fetch(`${baseUrl}/api/v1/workspaces/examinations`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: adminAuth.cookie, 'X-CSRF-Token': adminAuth.csrfToken },
      body: JSON.stringify({ title: 'Term 1 Exam', fields: { term: 'Term 1', class: 'Grade 1', date: '2099-05-01', status: 'Scheduled' } }),
    });
    assert.equal(examCreate.status, 201);

    // Dashboard, settings, classes, roster, student search, invoice list, and workspace CRUD
    const dashRes = await fetch(`${baseUrl}/api/v1/school/dashboard`, { headers: { Cookie: adminAuth.cookie } });
    assert.equal(dashRes.status, 200);
    const dashBody = (await dashRes.json()) as { data: { students: number; upcomingEvents: Array<{ title: string }> } };
    assert.equal(dashBody.data.students, 1);
    assert.equal(dashBody.data.upcomingEvents[0]?.title, 'Term 1 Exam');

    const settingsGet = await fetch(`${baseUrl}/api/v1/school/settings`, { headers: { Cookie: adminAuth.cookie } });
    assert.equal(settingsGet.status, 200);
    const settingsPatch = await fetch(`${baseUrl}/api/v1/school/settings`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: adminAuth.cookie, 'X-CSRF-Token': adminAuth.csrfToken },
      body: JSON.stringify({
        timezone: 'UTC',
        currency: 'USD',
        board: 'CBSE',
        academicYear: '2026-27',
        workingDays: 'Mon-Fri',
        invoicePrefix: 'INV26-',
        receiptPrefix: 'RCT26-',
        contactEmail: '',
      }),
    });
    assert.equal(settingsPatch.status, 200);
    const patchedSettings = (await settingsPatch.json()) as { data: { board: string | null; contactEmail: string | null; invoicePrefix: string } };
    assert.equal(patchedSettings.data.board, 'CBSE');
    assert.equal(patchedSettings.data.contactEmail, null);
    assert.equal(patchedSettings.data.invoicePrefix, 'INV26-');

    const classesGet = await fetch(`${baseUrl}/api/v1/academics/classes`, { headers: { Cookie: adminAuth.cookie } });
    assert.equal(classesGet.status, 200);
    const rosterGet = await fetch(`${baseUrl}/api/v1/academics/sections/${sectionAId}/roster?date=2026-12-09`, { headers: { Cookie: adminAuth.cookie } });
    assert.equal(rosterGet.status, 200);
    const studentsGet = await fetch(`${baseUrl}/api/v1/students?q=Ada`, { headers: { Cookie: adminAuth.cookie } });
    assert.equal(studentsGet.status, 200);
    assert.equal(((await studentsGet.json()) as { total: number }).total, 1);
    const invoicesGet = await fetch(`${baseUrl}/api/v1/fees/invoices`, { headers: { Cookie: adminAuth.cookie } });
    assert.equal(invoicesGet.status, 200);

    const wsCreate = await fetch(`${baseUrl}/api/v1/workspaces/timetable`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: adminAuth.cookie, 'X-CSRF-Token': adminAuth.csrfToken },
      body: JSON.stringify({ title: 'Math', fields: { day: 'Monday', start: '09:00', end: '09:45' } }),
    });
    assert.equal(wsCreate.status, 201);
    const wsId = ((await wsCreate.json()) as { data: { id: string } }).data.id;
    const wsList = await fetch(`${baseUrl}/api/v1/workspaces/timetable`, { headers: { Cookie: adminAuth.cookie } });
    assert.equal(wsList.status, 200);
    const wsPatch = await fetch(`${baseUrl}/api/v1/workspaces/timetable/${wsId}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: adminAuth.cookie, 'X-CSRF-Token': adminAuth.csrfToken },
      body: JSON.stringify({ title: 'Mathematics', fields: { day: 'Monday', start: '09:00', end: '09:45' } }),
    });
    assert.equal(wsPatch.status, 200);
    const wsDel = await fetch(`${baseUrl}/api/v1/workspaces/timetable/${wsId}`, {
      method: 'DELETE',
      headers: { Origin: origin, Cookie: adminAuth.cookie, 'X-CSRF-Token': adminAuth.csrfToken },
    });
    assert.equal(wsDel.status, 204);

    // Revoking membership invalidates existing session immediately
    await prisma.schoolMembership.updateMany({ where: { userId: adminUserId, schoolId: schoolAId }, data: { active: false } });
    const afterRevoke = await fetch(`${baseUrl}/api/v1/students`, { headers: { Cookie: adminAuth.cookie } });
    assert.equal(afterRevoke.status, 403);
  });

  await t.test('SaaS subscription, Direct UPI UTR confirmation, WhatsApp Installation ID -> ECDSA P-256 license & Super Admin isolation', async () => {
    const superEmail = `super-${runId}@example.test`;
    const superHash = await argon2.hash(password, { type: argon2.argon2id, memoryCost: 19_456, timeCost: 2, parallelism: 1 });
    await prisma.user.create({
      data: { name: 'Super Operator', email: superEmail, passwordHash: superHash, platformRole: 'super_admin' },
    });

    // Customer registers on public SaaS website
    const csrfInit = await fetch(`${baseUrl}/api/v1/auth/csrf`);
    const regCookie = csrfInit.headers.get('set-cookie')?.split(';')[0] ?? '';
    const { csrfToken: regCsrf } = (await csrfInit.json()) as { csrfToken: string };
    const custEmail = `buyer-${runId}@example.test`;
    const custWa = `+9198${String(Date.now()).slice(-8)}`;
    const regRes = await fetch(`${baseUrl}/api/v1/public/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: regCookie, 'X-CSRF-Token': regCsrf },
      body: JSON.stringify({
        name: 'Buyer One',
        companyOrSchoolName: 'Alpha School',
        email: custEmail,
        whatsappNumber: custWa,
        password,
      }),
    });
    assert.equal(regRes.status, 201);
    const custCookie = regRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    const regBody = (await regRes.json()) as { csrfToken: string };

    // Customer cannot access Super Admin SaaS routes
    const deniedSa = await fetch(`${baseUrl}/api/v1/super-admin/overview`, { headers: { Cookie: custCookie } });
    assert.equal(deniedSa.status, 403);

    // Public plans list returns seeded plans
    const plansRes = await fetch(`${baseUrl}/api/v1/public/plans`);
    assert.equal(plansRes.status, 200);
    const plansBody = (await plansRes.json()) as { plans: Array<{ id: string }> };
    assert.ok(plansBody.plans.length >= 1);

    // Customer creates Direct UPI order
    const ordRes = await fetch(`${baseUrl}/api/v1/public/orders`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        Cookie: custCookie,
        'X-CSRF-Token': regBody.csrfToken,
        'Idempotency-Key': `ord-${runId}`,
      },
      body: JSON.stringify({ planId: plansBody.plans[0]!.id }),
    });
    assert.equal(ordRes.status, 201);
    const ordBody = (await ordRes.json()) as { data: { id: string } };

    // Customer submits UTR
    const utrRes = await fetch(`${baseUrl}/api/v1/customer/orders/${ordBody.data.id}/submit-utr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: custCookie, 'X-CSRF-Token': regBody.csrfToken },
      body: JSON.stringify({ method: 'upi', utrOrReference: `UTR${runId}` }),
    });
    assert.equal(utrRes.status, 201);

    // Super Admin signs in via dedicated Super Admin login endpoint
    const saCsrfRes = await fetch(`${baseUrl}/api/v1/auth/csrf`);
    const saInitCookie = saCsrfRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    const { csrfToken: saInitToken } = (await saCsrfRes.json()) as { csrfToken: string };
    const saLoginRes = await fetch(`${baseUrl}/api/v1/auth/super-admin-login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: saInitCookie, 'X-CSRF-Token': saInitToken },
      body: JSON.stringify({ email: superEmail, password }),
    });
    assert.equal(saLoginRes.status, 200);
    const saCookie = saLoginRes.headers.get('set-cookie')?.split(';')[0] ?? '';
    const { csrfToken: saCsrf } = (await saLoginRes.json()) as { csrfToken: string };

    // Super Admin confirms UTR payment
    const confirmRes = await fetch(`${baseUrl}/api/v1/super-admin/orders/${ordBody.data.id}/confirm-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({ utrOrReference: `UTR${runId}`, method: 'upi', reason: 'Bank credit matched' }),
    });
    assert.equal(confirmRes.status, 200);

    // Customer replies with Installation ID on WhatsApp (simulated inbound webhook)
    const installId = `AKAI-INST-1111-2222-3333`;
    const simRes = await fetch(`${baseUrl}/api/v1/super-admin/whatsapp/simulate-inbound`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({ fromNumber: custWa, text: installId }),
    });
    assert.equal(simRes.status, 200);
    const simBody = (await simRes.json()) as { data: { outcome: string; licenseId?: string } };
    assert.equal(simBody.data.outcome, 'license_issued');

    // Customer sees issued license in Customer Portal and client software can activate it
    const custOverview = await fetch(`${baseUrl}/api/v1/customer/overview`, { headers: { Cookie: custCookie } });
    assert.equal(custOverview.status, 200);
    const ovBody = (await custOverview.json()) as { licenses: Array<{ licenseKey: string; installationId: string }> };
    assert.equal(ovBody.licenses.length, 1);
    const actRes = await fetch(`${baseUrl}/api/v1/licenses/activate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ licenseKey: ovBody.licenses[0]!.licenseKey, installationId: installId }),
    });
    assert.equal(actRes.status, 200);
    assert.equal(((await actRes.json()) as { active: boolean }).active, true);

    // Deactivation + customer transfer request + Super Admin approval deactivates old activation and issues replacement key
    const deactRes = await fetch(`${baseUrl}/api/v1/licenses/deactivate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ licenseKey: ovBody.licenses[0]!.licenseKey }),
    });
    assert.equal(deactRes.status, 200);
    const { deactivationCode } = (await deactRes.json()) as { deactivationCode: string };

    const newInstallId = 'AKAI-INST-4444-5555-6666';
    const trReqRes = await fetch(`${baseUrl}/api/v1/customer/licenses/transfer-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: custCookie, 'X-CSRF-Token': regBody.csrfToken },
      body: JSON.stringify({ deactivationCode, newInstallationId: newInstallId, policy: 'keep_expiry', reason: 'Server migration' }),
    });
    assert.equal(trReqRes.status, 201);
    const transferId = ((await trReqRes.json()) as { data: { id: string } }).data.id;

    const trAppRes = await fetch(`${baseUrl}/api/v1/super-admin/licenses/transfers/${transferId}/approve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({}),
    });
    assert.equal(trAppRes.status, 200);
    const trAppBody = (await trAppRes.json()) as { newLicense: { installationId: string } };
    assert.equal(trAppBody.newLicense.installationId, newInstallId);

    // Renewal order + payment confirmation automatically issues a renewed license
    const custOv2 = await (await fetch(`${baseUrl}/api/v1/customer/overview`, { headers: { Cookie: custCookie } })).json() as {
      subscriptions: Array<{ id: string }>;
    };
    const subId = custOv2.subscriptions[0]!.id;
    const renewOrdRes = await fetch(`${baseUrl}/api/v1/customer/subscriptions/${subId}/renew`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Origin: origin,
        Cookie: custCookie,
        'X-CSRF-Token': regBody.csrfToken,
        'Idempotency-Key': `renew-${runId}`,
      },
      body: JSON.stringify({ orderType: 'renewal' }),
    });
    assert.equal(renewOrdRes.status, 201);
    const renewOrderId = ((await renewOrdRes.json()) as { data: { id: string } }).data.id;

    const renewConfirmRes = await fetch(`${baseUrl}/api/v1/super-admin/orders/${renewOrderId}/confirm-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({ utrOrReference: `RENEWUTR${runId}`, method: 'upi', reason: 'Renewal verified' }),
    });
    assert.equal(renewConfirmRes.status, 200);
    const renewConfirmBody = (await renewConfirmRes.json()) as { issuedLicense: { issueType: string; installationId: string } | null };
    assert.equal(renewConfirmBody.issuedLicense?.issueType, 'renewal');
    assert.equal(renewConfirmBody.issuedLicense?.installationId, newInstallId);

    // Cron endpoint rejects unauthenticated calls (or returns 503 if CRON_SECRET is unset) and succeeds with valid Bearer token
    const cronDenied = await fetch(`${baseUrl}/api/v1/internal/cron/run`, { method: 'POST' });
    assert.equal(cronDenied.status, env.CRON_SECRET ? 401 : 503);
    if (env.CRON_SECRET) {
      const cronOk = await fetch(`${baseUrl}/api/v1/internal/cron/run`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${env.CRON_SECRET}` },
      });
      assert.equal(cronOk.status, 200);
      assert.equal(((await cronOk.json()) as { ok: boolean }).ok, true);
    }
  });
});
