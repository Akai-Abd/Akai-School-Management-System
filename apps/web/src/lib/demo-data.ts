import { apiGet, writeApi } from './api';
import type { InvoiceSummary, SchoolClass, SchoolSettings, Student, WorkspaceKey, WorkspaceRecord } from '../types';

export const DEMO_STUDENTS = [
  { admissionNumber: 'DEMO-001', firstName: 'Aarav', lastName: 'Sharma', gender: 'male', dateOfBirth: '2016-04-12' },
  { admissionNumber: 'DEMO-002', firstName: 'Ananya', lastName: 'Verma', gender: 'female', dateOfBirth: '2016-08-23' },
  { admissionNumber: 'DEMO-003', firstName: 'Kabir', lastName: 'Patel', gender: 'male', dateOfBirth: '2015-11-05' },
  { admissionNumber: 'DEMO-004', firstName: 'Diya', lastName: 'Nair', gender: 'female', dateOfBirth: '2016-02-19' },
  { admissionNumber: 'DEMO-005', firstName: 'Rohan', lastName: 'Mehta', gender: 'male', dateOfBirth: '2015-07-30' },
] as const;

function offsetIsoDate(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);
}

export const DEMO_WORKSPACES: Record<WorkspaceKey, Array<{ title: string; fields: Record<string, string | number | boolean> }>> = {
  staff: [
    { title: 'Meera Iyer', fields: { role: 'Class Teacher · Class 1', email: 'meera.iyer@akai.example', phone: '+91 98100 11223', status: 'Active' } },
    { title: 'Vikram Rao', fields: { role: 'Accounts & Fee Desk', email: 'vikram.rao@akai.example', phone: '+91 98100 44556', status: 'Active' } },
  ],
  timetable: [
    { title: 'Mathematics', fields: { day: 'Monday', start: '09:00', end: '09:45', class: 'Class 1 · A', subject: 'Mathematics', teacher: 'Meera Iyer' } },
    { title: 'English Reading', fields: { day: 'Tuesday', start: '10:00', end: '10:45', class: 'Class 1 · B', subject: 'English', teacher: 'Sonal Kapoor' } },
  ],
  examinations: [
    { title: 'Term 1 Assessment', fields: { term: 'Term 1', class: 'Class 1', date: offsetIsoDate(21), status: 'Scheduled' } },
    { title: 'Mid-Year Practicals', fields: { term: 'Mid-Year', class: 'Class 2', date: offsetIsoDate(45), status: 'Planning' } },
  ],
  homework: [
    { title: 'Number Patterns Worksheet', fields: { class: 'Class 1 · A', subject: 'Mathematics', dueDate: offsetIsoDate(3), status: 'Assigned', instructions: 'Complete exercises 1 to 5 in the workbook.' } },
    { title: 'Reading Comprehension', fields: { class: 'Class 1 · B', subject: 'English', dueDate: offsetIsoDate(5), status: 'Draft', instructions: 'Read chapter 2 and write 3 summary sentences.' } },
  ],
  accounting: [
    { title: 'Office Stationery Purchase', fields: { entryType: 'Expense note', category: 'Supplies', date: offsetIsoDate(-2), amount: 2450, reference: 'BILL-104' } },
    { title: 'Book Fair Stall Fee', fields: { entryType: 'Income note', category: 'Events', date: offsetIsoDate(-1), amount: 5000, reference: 'NOTE-209' } },
  ],
  library: [
    { title: 'Wren & Martin Grammar', fields: { author: 'P.C. Wren', isbn: '978-9352530144', copies: 18, status: 'Available' } },
    { title: 'NCERT Mathematics Class 1', fields: { author: 'NCERT', isbn: '978-8174504760', copies: 3, status: 'Limited' } },
  ],
  transport: [
    { title: 'Route 1 · North Sector', fields: { vehicle: 'DL-01-SC-4421', driver: 'Suresh Kumar', capacity: 32, stops: 'Sector 14, Main Market, School Gate' } },
    { title: 'Route 2 · Lakeview', fields: { vehicle: 'DL-01-SC-4489', driver: 'Ramesh Yadav', capacity: 28, stops: 'Lakeview Park, Station Road, School Gate' } },
  ],
  hostel: [
    { title: 'Junior Wing · Room 101', fields: { warden: 'Kavita Menon', beds: 12, occupied: 8, status: 'Open' } },
    { title: 'Senior Wing · Room 204', fields: { warden: 'Arjun Singh', beds: 10, occupied: 10, status: 'Full' } },
  ],
  messages: [
    { title: 'Parent-Teacher Meeting Notice', fields: { audience: 'Parents', publishDate: offsetIsoDate(7), status: 'Ready for review', body: 'Term 1 progress review meetings will be held on Saturday from 9:30 AM to 12:30 PM.' } },
    { title: 'Annual Sports Day Prep', fields: { audience: 'Staff', publishDate: offsetIsoDate(10), status: 'Draft', body: 'House captains and PE staff should submit track event lists by Friday.' } },
  ],
  website: [
    { title: 'School Welcome Banner', fields: { tagline: 'Thoughtful schooling built on strong fundamentals.', contact: 'admissions@akai.example', address: '14 Knowledge Park, New Delhi', status: 'Approved' } },
    { title: 'Admissions 2026-27', fields: { tagline: 'Enquiries open for Classes 1 and 2.', contact: '+91 11 2600 8800', address: 'Main Office · 9 AM – 3 PM', status: 'Draft' } },
  ],
};

export async function seedDemoStudents(existingClasses?: SchoolClass[]) {
  let classes = existingClasses?.length ? existingClasses : (await apiGet<{ data: SchoolClass[] }>('/api/v1/academics/classes')).data || [];
  if (!classes.length) {
    const class1 = await writeApi<{ data: SchoolClass }>('/api/v1/academics/classes', { name: 'Class 1', sections: ['A', 'B'] });
    const class2 = await writeApi<{ data: SchoolClass }>('/api/v1/academics/classes', { name: 'Class 2', sections: ['A', 'B'] });
    classes = [class1.data, class2.data];
  }
  const sections = classes.flatMap((schoolClass) => schoolClass.sections.map((section) => ({ classId: schoolClass.id, sectionId: section.id })));
  if (!sections.length) throw new Error('Add at least one section under Academics first.');

  const existing = (await apiGet<{ data: Student[] }>('/api/v1/students?pageSize=100')).data || [];
  const seenAdmissions = new Set(existing.map((s) => s.admissionNumber));
  const students: Student[] = [...existing];
  let createdCount = 0;

  for (const [index, demo] of DEMO_STUDENTS.entries()) {
    if (seenAdmissions.has(demo.admissionNumber)) continue;
    const target = sections[index % sections.length]!;
    const res = await writeApi<{ data: Student }>('/api/v1/students', { ...demo, classId: target.classId, sectionId: target.sectionId });
    students.push(res.data);
    createdCount += 1;
  }
  return { classes, students, createdCount };
}

export async function seedWorkspaceDemo(moduleKey: WorkspaceKey): Promise<number> {
  const existing = await apiGet<{ data: WorkspaceRecord[] }>(`/api/v1/workspaces/${moduleKey}`);
  if (existing.data?.length) return 0;
  let created = 0;
  for (const item of DEMO_WORKSPACES[moduleKey]) {
    await writeApi(`/api/v1/workspaces/${moduleKey}`, item);
    created += 1;
  }
  return created;
}

export async function seedAllDemoData() {
  const { classes, students, createdCount: studentsCreated } = await seedDemoStudents();

  // Mark today's attendance for the first section that has active students.
  let attendanceMarked = 0;
  const settings = await apiGet<{ data: SchoolSettings }>('/api/v1/school/settings').catch(() => null);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: settings?.data?.timezone || 'Asia/Kolkata' }).format(new Date());
  const firstSectionId = classes[0]?.sections[0]?.id;
  if (firstSectionId) {
    const roster = (await apiGet<{ data: Array<{ id: string }> }>(`/api/v1/academics/sections/${firstSectionId}/roster?date=${today}`)).data || [];
    if (roster.length) {
      const statuses = ['present', 'present', 'late', 'present', 'absent'] as const;
      await writeApi('/api/v1/attendance/bulk', {
        sectionId: firstSectionId,
        date: today,
        entries: roster.map((student, index) => ({ studentId: student.id, status: statuses[index % statuses.length]! })),
      });
      attendanceMarked = roster.length;
    }
  }

  // Seed invoices & offline payments if none exist yet.
  let invoicesCreated = 0;
  let paymentsRecorded = 0;
  const invoicesRes = await apiGet<{ summary?: InvoiceSummary }>('/api/v1/fees/invoices?pageSize=1').catch(() => null);
  if (invoicesRes?.summary?.totalInvoices === 0 && students.length) {
    const s0 = students[0]!.id;
    const s1 = students[1]?.id ?? s0;
    const s2 = students[2]?.id ?? s0;
    await writeApi('/api/v1/fees/invoices', { studentId: s0, description: 'Term 1 Tuition Fee', amount: 12000, dueDate: offsetIsoDate(15) }, crypto.randomUUID());
    await writeApi('/api/v1/fees/invoices', { studentId: s1, description: 'Term 1 Tuition Fee', amount: 12000, dueDate: offsetIsoDate(15) }, crypto.randomUUID());
    await writeApi('/api/v1/fees/invoices', { studentId: s2, description: 'Library & Lab Fee', amount: 3500, dueDate: offsetIsoDate(7) }, crypto.randomUUID());
    invoicesCreated = 3;

    await writeApi('/api/v1/fees/payments', { studentId: s0, amount: 12000, method: 'upi', reference: 'UPI-DEMO-1001' }, crypto.randomUUID());
    if (s1 !== s0) {
      await writeApi('/api/v1/fees/payments', { studentId: s1, amount: 6000, method: 'cash', reference: 'CASH-DEMO-1002' }, crypto.randomUUID());
      paymentsRecorded = 2;
    } else {
      paymentsRecorded = 1;
    }
  }

  // Seed all 10 module workspaces where currently empty.
  let workspaceRecordsCreated = 0;
  for (const key of Object.keys(DEMO_WORKSPACES) as WorkspaceKey[]) {
    workspaceRecordsCreated += await seedWorkspaceDemo(key);
  }

  return { studentsCreated, attendanceMarked, invoicesCreated, paymentsRecorded, workspaceRecordsCreated };
}
