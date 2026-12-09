import { useState } from 'react';
import { apiGet, writeApi } from '../lib/api';
import { downloadCsv, parseCsv } from '../lib/csv';
import type { SchoolClass, Student } from '../types';

const MAX_IMPORT_BYTES = 2 * 1024 * 1024;
const MAX_IMPORT_ROWS = 2000;

export function ImportExportPage() {
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  async function exportStudents() {
    setMessage('');
    try {
      const allStudents: Student[] = [];
      let page = 1;
      let total = 0;
      do {
        const result = await apiGet<{ data: Student[]; total: number }>(`/api/v1/students?page=${page}&pageSize=100`);
        total = result.total || 0;
        allStudents.push(...(result.data || []));
        if (!result.data?.length) break;
        page += 1;
      } while (allStudents.length < total && page <= 10_000);

      const rows = [
        ['Admission number', 'First name', 'Last name', 'Class', 'Section', 'Status'],
        ...allStudents.map((s) => [
          s.admissionNumber,
          s.firstName,
          s.lastName,
          s.section?.class.name || '',
          s.section?.name || '',
          s.status || 'active',
        ]),
      ];
      downloadCsv('students.csv', rows);
      setMessage(`${allStudents.length} student records exported.`);
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not export students.');
    }
  }

  async function importStudents(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    setBusy(true);
    setMessage('Reading CSV…');
    try {
      if (file.size > MAX_IMPORT_BYTES) {
        throw new Error('CSV file exceeds the 2 MB import limit. Split it into smaller batches.');
      }
      const parsedRows = parseCsv(await file.text());
      if (parsedRows.length < 2) throw new Error('CSV must include a header row and at least one student row.');
      if (parsedRows.length - 1 > MAX_IMPORT_ROWS) {
        throw new Error(`CSV exceeds the ${MAX_IMPORT_ROWS}-row limit per upload.`);
      }
      const headers = parsedRows[0]!.map((x) => x.trim().toLowerCase());
      const required = ['admissionnumber', 'firstname', 'lastname', 'classid', 'sectionid'];
      const missing = required.filter((key) => !headers.includes(key));
      if (missing.length) {
        throw new Error(`CSV is missing columns: ${missing.join(', ')}. Use the template to check the required headings.`);
      }
      const index = (key: string) => headers.indexOf(key);
      let added = 0;
      const errors: string[] = [];
      for (const [rowIndex, values] of parsedRows.slice(1).entries()) {
        const body = {
          admissionNumber: (values[index('admissionnumber')] || '').trim(),
          firstName: (values[index('firstname')] || '').trim(),
          lastName: (values[index('lastname')] || '').trim(),
          classId: (values[index('classid')] || '').trim(),
          sectionId: (values[index('sectionid')] || '').trim(),
          gender: (values[index('gender')] || 'unspecified').trim() || 'unspecified',
          ...(values[index('dateofbirth')]?.trim() ? { dateOfBirth: values[index('dateofbirth')]!.trim() } : {}),
        };
        try {
          await writeApi('/api/v1/students', body);
          added += 1;
        } catch (err) {
          errors.push(`Row ${rowIndex + 2}: ${err instanceof Error ? err.message : 'not imported'}`);
        }
      }
      setMessage(
        `${added} student${added === 1 ? '' : 's'} imported.${
          errors.length ? ` ${errors.length} row${errors.length === 1 ? '' : 's'} need attention: ${errors.slice(0, 3).join(' ')}` : ''
        }`,
      );
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not import this file.');
    } finally {
      setBusy(false);
      event.target.value = '';
    }
  }

  async function downloadTemplate() {
    try {
      const result = await apiGet<{ data: SchoolClass[] }>('/api/v1/academics/classes');
      const headers = ['admissionNumber', 'firstName', 'lastName', 'classId', 'sectionId', 'gender', 'dateOfBirth'];
      const rows = (result.data || []).flatMap((schoolClass) =>
        schoolClass.sections.map((section) => ['', '', '', schoolClass.id, section.id, '', '']),
      );
      if (!rows.length) {
        setMessage('Create a class and section first. The template will include the IDs needed to import students.');
      } else {
        downloadCsv('students-import-template.csv', [headers, ...rows]);
        setMessage(`Template downloaded with ${rows.length} class section row${rows.length === 1 ? '' : 's'}. Fill in the student details before importing.`);
      }
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Could not create the import template.');
    }
  }

  return (
    <div className="import-grid">
      {message && <div className="alert alert-info import-message">{message}</div>}
      <section className="panel import-card">
        <div className="import-icon lavender"><i className="bi bi-file-earmark-spreadsheet" /></div>
        <h2>Export students</h2>
        <p>Download all active student records as a CSV file for your school's own use.</p>
        <button className="btn btn-primary" onClick={() => void exportStudents()}>
          <i className="bi bi-download me-2" />Download student CSV
        </button>
      </section>
      <section className="panel import-card">
        <div className="import-icon mint"><i className="bi bi-upload" /></div>
        <h2>Import students</h2>
        <p>Upload a CSV with student fields and class/section IDs. Rows are validated by the student API.</p>
        <button type="button" className="btn btn-light" onClick={() => void downloadTemplate()}>Download CSV template</button>
        <label className="btn btn-primary file-button">
          {busy ? 'Importing…' : 'Choose CSV file'}
          <input type="file" accept=".csv,text/csv" disabled={busy} onChange={(event) => void importStudents(event)} />
        </label>
      </section>
      <section className="panel import-card">
        <div className="import-icon peach"><i className="bi bi-shield-check" /></div>
        <h2>Import behavior</h2>
        <p>Each row is submitted through the normal student validation and permission checks. Failed rows are reported; successful rows stay saved.</p>
      </section>
    </div>
  );
}
