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

    // Active customer can provision/open their School Dashboard and return to Billing Portal
    const launchRes = await fetch(`${baseUrl}/api/v1/customer/school/launch`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: custCookie, 'X-CSRF-Token': regBody.csrfToken },
      body: JSON.stringify({}),
    });
    assert.equal(launchRes.status, 200);
    const launchBody = (await launchRes.json()) as { activeSchoolId: string; csrfToken: string };
    assert.ok(launchBody.activeSchoolId);
    const dashAfterLaunch = await fetch(`${baseUrl}/api/v1/school/dashboard`, { headers: { Cookie: custCookie } });
    assert.equal(dashAfterLaunch.status, 200);
    const exitRes = await fetch(`${baseUrl}/api/v1/customer/school/exit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: custCookie, 'X-CSRF-Token': launchBody.csrfToken },
      body: JSON.stringify({}),
    });
    assert.equal(exitRes.status, 200);
    const exitBody = (await exitRes.json()) as { activeSchoolId: string | null; csrfToken: string };
    assert.equal(exitBody.activeSchoolId, null);
    regBody.csrfToken = exitBody.csrfToken;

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

    // Duplicate pending order reuse + delete order + customer details + delete customer
    const dupOrd1 = await fetch(`${baseUrl}/api/v1/customer/subscriptions/${subId}/renew`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: custCookie, 'X-CSRF-Token': regBody.csrfToken, 'Idempotency-Key': `dup1-${runId}` },
      body: JSON.stringify({ orderType: 'renewal' }),
    });
    assert.equal(dupOrd1.status, 201);
    const dup1Body = (await dupOrd1.json()) as { data: { id: string } };

    const dupOrd2 = await fetch(`${baseUrl}/api/v1/customer/subscriptions/${subId}/renew`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: custCookie, 'X-CSRF-Token': regBody.csrfToken, 'Idempotency-Key': `dup2-${runId}` },
      body: JSON.stringify({ orderType: 'renewal' }),
    });
    assert.equal(dupOrd2.status, 200);
    assert.equal(((await dupOrd2.json()) as { data: { id: string } }).data.id, dup1Body.data.id);

    // Paid order cannot be deleted, pending order can be deleted
    const delPaid = await fetch(`${baseUrl}/api/v1/super-admin/orders/${ordBody.data.id}`, {
      method: 'DELETE',
      headers: { Origin: origin, Cookie: saCookie, 'X-CSRF-Token': saCsrf },
    });
    assert.equal(delPaid.status, 409);

    const delPending = await fetch(`${baseUrl}/api/v1/super-admin/orders/${dup1Body.data.id}`, {
      method: 'DELETE',
      headers: { Origin: origin, Cookie: saCookie, 'X-CSRF-Token': saCsrf },
    });
    assert.equal(delPending.status, 200);

    // Register a second school user with billingAddress, submit UTR + Installation ID together, approve in 1 step, then delete customer
    const csrf2Init = await fetch(`${baseUrl}/api/v1/auth/csrf`);
    const reg2InitCookie = csrf2Init.headers.get('set-cookie')?.split(';')[0] ?? '';
    const { csrfToken: reg2InitCsrf } = (await csrf2Init.json()) as { csrfToken: string };
    const cust2Email = `school2-${runId}@example.test`;
    const reg2Res = await fetch(`${baseUrl}/api/v1/public/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: reg2InitCookie, 'X-CSRF-Token': reg2InitCsrf },
      body: JSON.stringify({
        name: 'School Admin Two',
        companyOrSchoolName: 'Beta High School',
        email: cust2Email,
        whatsappNumber: `+9197${String(Date.now()).slice(-8)}`,
        billingAddress: 'Pune, MH',
        password,
      }),
    });
    assert.equal(reg2Res.status, 201);
    const reg2Cookie = reg2Res.headers.get('set-cookie')?.split(';')[0] ?? '';
    const reg2Body = (await reg2Res.json()) as { csrfToken: string; customer: { id: string } };

    const ord2Res = await fetch(`${baseUrl}/api/v1/public/orders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: reg2Cookie, 'X-CSRF-Token': reg2Body.csrfToken, 'Idempotency-Key': `ord2-${runId}` },
      body: JSON.stringify({ planId: plansBody.plans[0]!.id }),
    });
    assert.equal(ord2Res.status, 201);
    const ord2Id = ((await ord2Res.json()) as { data: { id: string } }).data.id;

    const utr2Res = await fetch(`${baseUrl}/api/v1/customer/orders/${ord2Id}/submit-utr`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: reg2Cookie, 'X-CSRF-Token': reg2Body.csrfToken },
      body: JSON.stringify({ method: 'upi', utrOrReference: `UTR2-${runId}`, installationId: 'AKAI-INST-7777-8888-9999' }),
    });
    assert.equal(utr2Res.status, 201);

    const detailRes = await fetch(`${baseUrl}/api/v1/super-admin/customers/${reg2Body.customer.id}`, {
      headers: { Cookie: saCookie },
    });
    assert.equal(detailRes.status, 200);
    const detailBody = (await detailRes.json()) as { data: { billingAddress: string; subscriptions: Array<{ pendingInstallId: string }> } };
    assert.equal(detailBody.data.billingAddress, 'Pune, MH');
    assert.equal(detailBody.data.subscriptions[0]?.pendingInstallId, 'AKAI-INST-7777-8888-9999');

    const approve2Res = await fetch(`${baseUrl}/api/v1/super-admin/orders/${ord2Id}/confirm-payment`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({ utrOrReference: `UTR2-${runId}`, method: 'upi', reason: '1-step approval' }),
    });
    assert.equal(approve2Res.status, 200);
    const approve2Body = (await approve2Res.json()) as { issuedLicense: { installationId: string } | null };
    assert.equal(approve2Body.issuedLicense?.installationId, 'AKAI-INST-7777-8888-9999');

    const delCustRes = await fetch(`${baseUrl}/api/v1/super-admin/customers/${reg2Body.customer.id}`, {
      method: 'DELETE',
      headers: { Origin: origin, Cookie: saCookie, 'X-CSRF-Token': saCsrf },
    });
    assert.equal(delCustRes.status, 200);
    const delCustBody = (await delCustRes.json()) as { data: { id: string; userDeleted: boolean } };
    assert.equal(delCustBody.data.id, reg2Body.customer.id);
    assert.equal(delCustBody.data.userDeleted, true);
    assert.equal(await prisma.user.findUnique({ where: { email: `buyer2-${runId}@example.test` } }), null);
    assert.equal(await prisma.platformAuditLog.count({ where: { entityId: reg2Body.customer.id } }), 0);

    const detailAfterDel = await fetch(`${baseUrl}/api/v1/super-admin/customers/${reg2Body.customer.id}`, {
      headers: { Cookie: saCookie },
    });
    assert.equal(detailAfterDel.status, 404);

    const sessionAfterDel = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { Cookie: reg2Cookie },
    });
    assert.equal(sessionAfterDel.status, 401);

    // Super Admin can delete individual, bulk-selected, and all audit log entries
    const reportsRes = await fetch(`${baseUrl}/api/v1/super-admin/reports`, { headers: { Cookie: saCookie } });
    assert.equal(reportsRes.status, 200);
    const reportsBody = (await reportsRes.json()) as { auditLogs: Array<{ id: string }> };
    assert.ok(reportsBody.auditLogs.length >= 3);

    const delOneLog = await fetch(`${baseUrl}/api/v1/super-admin/reports/audit-logs/${reportsBody.auditLogs[0]!.id}`, {
      method: 'DELETE',
      headers: { Origin: origin, Cookie: saCookie, 'X-CSRF-Token': saCsrf },
    });
    assert.equal(delOneLog.status, 200);

    const emptyBulkDel = await fetch(`${baseUrl}/api/v1/super-admin/reports/audit-logs/bulk-delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({ ids: [] }),
    });
    assert.equal(emptyBulkDel.status, 400);

    const bulkDelLogs = await fetch(`${baseUrl}/api/v1/super-admin/reports/audit-logs/bulk-delete`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({ ids: [reportsBody.auditLogs[1]!.id] }),
    });
    assert.equal(bulkDelLogs.status, 200);
    assert.equal(((await bulkDelLogs.json()) as { data: { deletedCount: number } }).data.deletedCount, 1);

    const clearLogs = await fetch(`${baseUrl}/api/v1/super-admin/reports/audit-logs`, {
      method: 'DELETE',
      headers: { Origin: origin, Cookie: saCookie, 'X-CSRF-Token': saCsrf },
    });
    assert.equal(clearLogs.status, 200);
    assert.ok(((await clearLogs.json()) as { data: { deletedCount: number } }).data.deletedCount >= 1);

    const reportsAfterClear = await (await fetch(`${baseUrl}/api/v1/super-admin/reports`, { headers: { Cookie: saCookie } })).json() as { auditLogs: Array<{ id: string }> };
    assert.equal(reportsAfterClear.auditLogs.length, 0);

    // Super Admin manual license issue reuses an awaiting_installation_id subscription instead of creating a duplicate
    const awaitingCust = await prisma.customer.create({
      data: {
        whatsappNumber: `+9197${String(Date.now()).slice(-8)}`,
        companyOrSchoolName: 'Awaiting Sub School',
        user: { create: { name: 'Await User', email: `await-${runId}@example.test`, passwordHash: superHash, platformRole: 'customer' } },
      },
    });
    const awaitingSub = await prisma.saaSSubscription.create({
      data: { customerId: awaitingCust.id, planId: plansBody.plans[0]!.id, productId: (await prisma.subscriptionPlan.findUniqueOrThrow({ where: { id: plansBody.plans[0]!.id } })).productId, status: 'awaiting_installation_id' },
    });
    const issueReuseRes = await fetch(`${baseUrl}/api/v1/super-admin/licenses/issue`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: origin, Cookie: saCookie, 'X-CSRF-Token': saCsrf },
      body: JSON.stringify({ customerId: awaitingCust.id, planId: plansBody.plans[0]!.id, installationId: 'AKAI-INST-8888-9999-0000', issueType: 'initial' }),
    });
    assert.equal(issueReuseRes.status, 201);
    const issueReuseBody = (await issueReuseRes.json()) as { data: { subscriptionId: string } };
    assert.equal(issueReuseBody.data.subscriptionId, awaitingSub.id);
    assert.equal(await prisma.saaSSubscription.count({ where: { customerId: awaitingCust.id } }), 1);
  });
});
