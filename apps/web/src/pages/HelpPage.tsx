import { useState } from 'react';
import { seedAllDemoData } from '../lib/demo-data';

const GUIDE_CARDS = [
  {
    icon: 'bi-gear',
    title: '1. School profile',
    body: 'Set your school name, timezone (used for daily attendance dates), and 3-letter currency code.',
    target: 'Settings',
    cta: 'Open Settings',
  },
  {
    icon: 'bi-mortarboard',
    title: '2. Classes & sections',
    body: 'Create classes and sections first so students can be assigned during admission or CSV import.',
    target: 'Academics',
    cta: 'Open Academics',
  },
  {
    icon: 'bi-people',
    title: '3. Students & bulk CSV',
    body: 'Admit students individually under Students, or upload the CSV template from Import & export using its classId and sectionId columns.',
    target: 'Students',
    cta: 'Open Students',
  },
  {
    icon: 'bi-calendar2-check',
    title: '4. Daily attendance',
    body: 'Select a section and date to mark present, absent, late, half-day, on leave, or excused registers.',
    target: 'Attendance',
    cta: 'Open Attendance',
  },
  {
    icon: 'bi-receipt',
    title: '5. Invoices & offline fees',
    body: 'Issue invoices and record offline receipts (cash, cheque, DD, bank transfer, UPI, POS). Payments allocate by due date and keep surplus as credit.',
    target: 'Fees',
    cta: 'Open Fees',
  },
  {
    icon: 'bi-bar-chart',
    title: '6. Reports & exports',
    body: 'Download the school summary CSV in Reports or export full student records in Import & export.',
    target: 'Reports',
    cta: 'Open Reports',
  },
] as const;

const FAQ_NOTES = [
  {
    icon: 'bi-arrow-left-right',
    label: 'CSV import:',
    text: 'Download the template under Import & export first so classId and sectionId match your classes in Academics; duplicate admission numbers are rejected.',
  },
  {
    icon: 'bi-shield-lock',
    label: 'Passwords & sessions:',
    text: 'Passwords require at least 14 characters. Forgot password? emails a 30-minute single-use link when SMTP is configured. Sessions expire after 30 minutes of inactivity or 12 hours.',
  },
  {
    icon: 'bi-grid',
    label: 'Workspace registers:',
    text: 'Staff, Timetable, Examinations, Homework, Accounting, Library, Transport, Hostel, Messages, and Website support Add, Filter, and Edit records. Fee payments are staff-entered offline records only.',
  },
] as const;

export function HelpPage({ onNavigate }: { onNavigate: (section: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [messageTone, setMessageTone] = useState<'info' | 'danger'>('info');

  async function loadAllDemo() {
    setBusy(true);
    setMessage('');
    try {
      const result = await seedAllDemoData();
      setMessageTone('info');
      setMessage(
        `Demo data ready: ${result.studentsCreated} new students, ${result.attendanceMarked} attendance marks, ${result.invoicesCreated} invoices, ${result.workspaceRecordsCreated} workspace records.`,
      );
    } catch (e) {
      setMessageTone('danger');
      setMessage(e instanceof Error ? e.message : 'Could not load demo data.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="import-grid">
        {GUIDE_CARDS.map((card) => (
          <section key={card.title} className="panel import-card">
            <span className="import-icon lavender"><i className={`bi ${card.icon}`} /></span>
            <h2>{card.title}</h2>
            <p>{card.body}</p>
            <button className="btn btn-light" type="button" onClick={() => onNavigate(card.target)}>
              {card.cta} <i className="bi bi-arrow-right ms-1" />
            </button>
          </section>
        ))}
      </div>

      <section className="panel workspace-panel">
        <div className="panel-heading workspace-heading">
          <div>
            <h2>Quick reference</h2>
            <p>How imports, accounts, and workspace modules behave</p>
          </div>
          <div className="action-pair">
            <button className="btn btn-light" type="button" disabled={busy} onClick={() => void loadAllDemo()}>
              {busy ? 'Loading…' : 'Load full demo data'}
            </button>
            <button className="btn btn-primary" type="button" onClick={() => onNavigate('Import & export')}>
              Open Import &amp; export
            </button>
          </div>
        </div>
        {message && <div className={`alert alert-${messageTone} mx-3`}>{message}</div>}
        {FAQ_NOTES.map((note) => (
          <div key={note.label} className="workspace-note">
            <i className={`bi ${note.icon}`} />
            <span><b>{note.label}</b> {note.text}</span>
          </div>
        ))}
      </section>
    </>
  );
}
