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
});
