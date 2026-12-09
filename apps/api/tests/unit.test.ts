import assert from 'node:assert/strict';
import test from 'node:test';
import { currencyAmountSchema } from '@akai/contracts';
import { parseTrustProxy } from '../src/lib/http.js';
import { schoolLocalDate } from '../src/lib/date.js';
import { escapeCsvCell, parseCsv } from '../../web/src/lib/csv.js';
import { TAB_PATHS, pathToPublicPage, pathToTab, publicPageToPath, tabToPath } from '../../web/src/lib/routes.js';
import { DEMO_STUDENTS, DEMO_WORKSPACES } from '../../web/src/lib/demo-data.js';
import { initialSetupSchema } from '../src/lib/initial-setup.js';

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

test('initialSetupSchema normalizes slug/email and enforces 14-char password', () => {
  const valid = initialSetupSchema.safeParse({
    schoolName: ' Akai Public School ',
    schoolSlug: ' Akai-Main ',
    adminName: ' Ada Lovelace ',
    adminEmail: 'ADMIN@EXAMPLE.TEST',
    adminPassword: 'CorrectHorseBatteryStaple14!',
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
      adminPassword: 'CorrectHorseBatteryStaple14!',
    }).success,
    false,
  );
  assert.equal(
    initialSetupSchema.safeParse({
      schoolName: 'Akai',
      schoolSlug: 'akai',
      adminName: 'Ada',
      adminEmail: 'admin@example.test',
      adminPassword: 'too-short',
    }).success,
    false,
  );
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
  assert.equal(pathToPublicPage('/guide/'), 'guide');
  assert.equal(pathToPublicPage('/FAQ'), 'faq');
  assert.equal(pathToPublicPage('/students'), 'login');
  assert.equal(publicPageToPath('guide'), '/guide');
  assert.equal(publicPageToPath('faq'), '/faq');
  assert.equal(publicPageToPath('login'), '/');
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
